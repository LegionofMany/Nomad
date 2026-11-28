import React from 'react';
import { Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';

import type { PocketStatus } from '../../src/engine';
import { connectEngine } from '../services/engineService';

const DAY_MS = 86_400_000;

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

/**
 * Trip limit (Travel Pocket guard). While it is open, Nomad refuses to send more than the limit you
 * set for each network, and it closes itself on the end date. It is a budgeting guard for mistakes and
 * overspending. It does not lock your funds, and anyone who can unlock your wallet can change it.
 */
export default function TripLimitScreen() {
  const navigation = useNavigation<any>();
  const [status, setStatus] = React.useState<PocketStatus | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const [name, setName] = React.useState('My trip');
  const [days, setDays] = React.useState('7');
  const [ethLimit, setEthLimit] = React.useState('');
  const [btcLimit, setBtcLimit] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [failed, setFailed] = React.useState(false);

  const refresh = React.useCallback(async () => {
    if (!connectEngine) {
      setLoaded(true);
      return;
    }
    try {
      setStatus(await connectEngine.getTravelPocket());
    } catch (error) {
      setFailed(true);
      setMessage(describeError(error));
    } finally {
      setLoaded(true);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  async function start() {
    if (!connectEngine || busy) return;
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 365) {
      setFailed(true);
      setMessage('Enter the number of days as a whole number from 1 to 365.');
      return;
    }
    setBusy(true);
    setFailed(false);
    setMessage('');
    try {
      const limits: Record<string, string> = {};
      if (ethLimit.trim()) limits['evm-sepolia'] = ethLimit.trim();
      if (btcLimit.trim()) limits['bitcoin-testnet'] = btcLimit.trim();
      const next = await connectEngine.startTravelPocket({
        name,
        endsAt: new Date(Date.now() + n * DAY_MS).toISOString(),
        limits,
      });
      setStatus(next);
      setMessage('Trip limit is on.');
    } catch (error) {
      setFailed(true);
      setMessage(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  async function end() {
    if (!connectEngine || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await connectEngine.endTravelPocket();
      setStatus(null);
      setMessage('Trip limit is off. Sends are no longer limited.');
    } catch (error) {
      setFailed(true);
      setMessage(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  const open = status && status.active;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" onPress={() => navigation.goBack()}>
          <Text style={styles.back}>‹ Back</Text>
        </Pressable>
        <Text style={styles.title}>Trip limit</Text>
        <Text style={styles.lead}>
          Set how much you can send on this trip. Nomad refuses anything over it, and the limit ends by itself on the end date.
        </Text>

        {!connectEngine ? (
          <Text style={styles.note}>The trip limit works in the phone app. The web preview only shows demo data.</Text>
        ) : !loaded ? (
          <Text style={styles.note}>Loading…</Text>
        ) : (
          <>
            {status ? (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>
                  {status.name} {open ? '' : '(ended)'}
                </Text>
                <Text style={styles.small}>
                  {open ? 'Ends' : 'Ended'} {new Date(status.endsAt).toLocaleString()}
                </Text>
                {status.networks.map((n) => (
                  <View key={n.chainId} style={styles.row}>
                    <Text style={styles.label}>{n.symbol}</Text>
                    <Text style={styles.value}>
                      {n.remaining} left of {n.limit} (spent {n.spent})
                    </Text>
                  </View>
                ))}
                {!open ? <Text style={styles.small}>This trip has ended, so sends are not limited. Close it or start a new one.</Text> : null}
                <Pressable accessibilityRole="button" style={[styles.button, styles.secondary]} onPress={() => void end()} disabled={busy}>
                  <Text style={styles.buttonText}>{busy ? 'Working…' : open ? 'End the trip limit' : 'Close'}</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.card}>
              <Text style={styles.cardTitle}>{status ? 'Start a new trip limit' : 'Start a trip limit'}</Text>
              <Text style={styles.label}>Name</Text>
              <TextInput style={styles.input} value={name} onChangeText={setName} maxLength={40} placeholderTextColor="#5f7a96" />
              <Text style={styles.label}>Days until the trip ends</Text>
              <TextInput style={styles.input} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={3} placeholderTextColor="#5f7a96" />
              <Text style={styles.label}>Limit in SepoliaETH (leave empty for no limit)</Text>
              <TextInput
                style={styles.input}
                value={ethLimit}
                onChangeText={setEthLimit}
                keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                placeholder="0.05"
                placeholderTextColor="#5f7a96"
              />
              <Text style={styles.label}>Limit in tBTC (leave empty for no limit)</Text>
              <TextInput
                style={styles.input}
                value={btcLimit}
                onChangeText={setBtcLimit}
                keyboardType={Platform.OS === 'ios' ? 'decimal-pad' : 'numeric'}
                placeholder="0.001"
                placeholderTextColor="#5f7a96"
              />
              <Pressable accessibilityRole="button" style={[styles.button, styles.primary]} onPress={() => void start()} disabled={busy}>
                <Text style={styles.buttonText}>{busy ? 'Working…' : 'Turn on'}</Text>
              </Pressable>
              <Text style={styles.small}>
                Starting a new one replaces the old one. This is a guard against overspending and mistakes. It does not lock your funds.
              </Text>
            </View>
          </>
        )}

        {message ? <Text style={[styles.message, failed && styles.messageError]}>{message}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#01060d' },
  content: { padding: 16, paddingBottom: 48 },
  back: { color: '#2f7dff', fontSize: 16, marginBottom: 12 },
  title: { color: '#ffffff', fontSize: 26, fontWeight: '700' },
  lead: { color: '#8aa4c0', fontSize: 14, marginTop: 6, marginBottom: 16 },
  note: { color: '#8aa4c0', fontSize: 14 },
  card: { backgroundColor: '#0b1624', borderRadius: 16, padding: 16, borderWidth: 1, borderColor: '#1d3550', marginBottom: 16 },
  cardTitle: { color: '#ffffff', fontSize: 18, fontWeight: '700', marginBottom: 6 },
  small: { color: '#8aa4c0', fontSize: 12, marginTop: 8 },
  row: { marginTop: 10 },
  label: { color: '#8aa4c0', fontSize: 12, marginTop: 12, marginBottom: 4 },
  value: { color: '#ffffff', fontSize: 15 },
  input: { backgroundColor: '#050d18', borderColor: '#1d3550', borderWidth: 1, borderRadius: 10, color: '#ffffff', paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  button: { marginTop: 16, paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
  primary: { backgroundColor: '#2f7dff' },
  secondary: { backgroundColor: '#16283d' },
  buttonText: { color: '#ffffff', fontWeight: '700' },
  message: { color: '#7be0a4', marginTop: 4, fontSize: 14 },
  messageError: { color: '#ff8a8a' },
});
