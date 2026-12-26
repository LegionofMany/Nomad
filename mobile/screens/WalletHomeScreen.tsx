/**
 * Wallet home for phones (the "Portfolio" route on Android and iOS).
 * Account header, network, balance, Send / Receive, assets and activity, bottom tabs.
 * The web preview keeps the original Portfolio screen.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';

import { useAppState } from '../state/appState';
import { useNomadWallet } from '../nomad/hooks/useNomadWallet';
import { AppTabBar } from '../components/AppTabBar';
import { ActivityList } from '../components/ActivityList';
import { detectIncoming, incomingMessage } from '../../src/engine/historyTools';
import type { NomadTransactionHistoryItem } from '../nomad/adapters/walletAdapter';
import { C, NomadGlyph } from '../ui/NomadShell';

type Tab = 'assets' | 'activity';

const shortAddress = (a: string) => (a.length > 18 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a);

type NetKey = 'btc' | 'eth' | 'xrp' | 'tron';
const NETS: Record<NetKey, { label: string; name: string; pill: string; symbol: string; coin: string }> = {
  btc: { label: 'Bitcoin', name: 'Bitcoin', pill: 'Bitcoin Testnet', symbol: 'BTC', coin: 'BTC' },
  eth: { label: 'Ethereum', name: 'Ethereum', pill: 'Ethereum test networks', symbol: 'SepoliaETH', coin: 'ETH' },
  xrp: { label: 'XRP', name: 'XRP', pill: 'XRP Testnet', symbol: 'tXRP', coin: 'XRP' },
  tron: { label: 'Tron', name: 'Tron', pill: 'Tron Nile Testnet', symbol: 'tTRX', coin: 'TRX' },
};
const NET_ORDER: NetKey[] = ['btc', 'eth', 'xrp', 'tron'];
const netOf = (a: { chainId?: unknown }): NetKey => {
  const id = String(a.chainId ?? '');
  if (id === 'xrp-testnet') return 'xrp';
  if (id === 'tron-nile') return 'tron';
  if (id.startsWith('evm-')) return 'eth';
  return 'btc';
};

export default function WalletHomeScreen() {
  const navigation = useNavigation<any>();
  const { lockWallet } = useAppState();
  const { totalBalance, assets, loading, error, refresh, getReceiveAddress, history, historyLoading, historyError, historyLoaded, slowPending, historyNotice, refreshHistory, sendTransaction, canSend } = useNomadWallet();

  // Tell the owner when a payment arrives while the app is open. The first look only records what is there.
  const seenIds = useRef<Set<string> | null>(null);
  const [incomingNote, setIncomingNote] = useState('');
  useEffect(() => {
    if (!historyLoaded) return;
    const { next, fresh } = detectIncoming(seenIds.current, history);
    seenIds.current = next;
    if (fresh.length) setIncomingNote(incomingMessage(fresh));
  }, [history, historyLoaded]);

  // Check for new activity every 45 seconds while the app is open and in front.
  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      void refresh();
      void refreshHistory();
    }, 45_000);
    return () => clearInterval(timer);
  }, [refresh, refreshHistory]);

  // Speed-up: re-send a waiting Bitcoin payment with a higher fee. The wallet shows its own approval first.
  const speedUp = async (item: NomadTransactionHistoryItem) => {
    if (!item.txHash || !item.counterparty) return;
    try {
      const result = await sendTransaction({
        fromAsset: 'BTC',
        toAddress: item.counterparty,
        amount: item.amount,
        chainId: 'bitcoin-testnet',
        intent: 'send',
        replacesTxid: item.txHash,
        feePriority: 'priority',
        requiresUserApproval: true,
        createdBy: 'nomad_overlay',
      });
      if (result.status === 'broadcasted') {
        Alert.alert('Speed-up sent', 'The payment was re-sent with a higher fee. It can take a moment to show here.');
        void refreshHistory();
      } else {
        Alert.alert('Could not speed up', result.failure?.message || 'The network did not accept the new payment. The original is unchanged.');
      }
    } catch (err) {
      Alert.alert('Could not speed up', err instanceof Error ? err.message : 'The original payment is unchanged.');
    }
  };

  // Coming back from Send or Receive: reload balance and activity so a new payment shows up.
  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      void refresh();
      void refreshHistory();
    });
    return unsubscribe;
  }, [navigation, refresh, refreshHistory]);
  const [address, setAddress] = useState('');
  const [showFull, setShowFull] = useState(false);
  const [tab, setTab] = useState<Tab>('assets');
  const [net, setNet] = useState<NetKey>('btc');
  const available = NET_ORDER.filter((k) => k === 'btc' || assets.some((a) => netOf(a) === k));

  // If the chosen network disappears (for example after a reload), go back to Bitcoin.
  useEffect(() => {
    if (!available.includes(net)) setNet('btc');
  }, [available, net]);

  // The address shown always belongs to the chosen network. It is cleared first so a stale one can never show.
  useEffect(() => {
    let cancelled = false;
    setAddress('');
    setShowFull(false);
    getReceiveAddress(NETS[net].symbol)
      .then((a) => { if (!cancelled) setAddress(a.replace(/^BTC:/i, '').trim()); })
      .catch(() => { if (!cancelled) setAddress(''); });
    return () => { cancelled = true; };
  }, [getReceiveAddress, net]);

  const shown = assets.filter((a) => netOf(a) === net);
  const main = shown.find((a) => a.symbol.toLowerCase() === NETS[net].symbol.toLowerCase()) ?? shown[0];
  const mainAmount = main ? `${main.balance} ${main.symbol}` : net === 'btc' ? totalBalance : `0 ${NETS[net].coin}`;

  const Action = ({ label, icon, route, off }: { label: string; icon: any; route?: string; off?: boolean }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={off}
      onPress={() => route && navigation.navigate(route, { chain: net })}
      style={[s.action, off && { opacity: 0.4 }]}
    >
      <View style={s.actionIcon}><NomadGlyph kind={icon} color="#fff" size={22} /></View>
      <Text style={s.actionLabel}>{off ? `${label} · soon` : label}</Text>
    </Pressable>
  );

  return (
    <View style={s.root}>
      <ScrollView
        contentContainerStyle={s.scroll}
        refreshControl={<RefreshControl refreshing={loading || historyLoading} onRefresh={() => { void refresh(); void refreshHistory(); }} tintColor={C.green} />}
      >
        <View style={s.header}>
          <View style={s.account}>
            <View style={s.avatar}><Text style={s.avatarText}>N</Text></View>
            <View>
              <Text style={s.accountName}>Account 1</Text>
              <View style={s.networkPill}><View style={s.dot} /><Text style={s.networkText}>{NETS[net].pill}</Text></View>
            </View>
          </View>
          <Pressable accessibilityRole="button" onPress={() => void lockWallet()} style={s.lockBtn}><Text style={s.lockText}>Lock</Text></Pressable>
        </View>

        <View style={s.netRow}>
          {available.map((k) => (
            <Pressable
              key={k}
              accessibilityRole="button"
              accessibilityLabel={`Show ${NETS[k].label} account`}
              accessibilityState={{ selected: net === k }}
              onPress={() => setNet(k)}
              style={[s.netChip, net === k && s.netChipOn]}
            >
              <Text style={[s.netChipText, net === k && s.netChipTextOn]}>{NETS[k].label}</Text>
            </Pressable>
          ))}
        </View>

        {address ? (
          <Pressable onPress={() => setShowFull(!showFull)} style={s.addressChip}>
            <Text selectable style={s.addressText}>{showFull ? address : shortAddress(address)}</Text>
            <Text style={s.addressHint}>{showFull ? 'tap to shorten' : 'tap to show full'}</Text>
          </Pressable>
        ) : null}
        {address ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Copy or share your ${NETS[net].name} address`}
            onPress={() => Share.share({ message: address }).catch(() => undefined)}
            style={s.shareAddress}
          >
            <Text style={s.shareAddressText}>Copy or share {NETS[net].name} address</Text>
          </Pressable>
        ) : null}

        {incomingNote ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss payment notice" onPress={() => { setIncomingNote(''); setTab('activity'); }} style={s.incoming}>
            <Text style={s.incomingText}>↓ {incomingNote}. Tap to see it.</Text>
          </Pressable>
        ) : null}

        <View style={s.balanceBox}>
          <Text style={s.balance}>{mainAmount}</Text>
          <Text style={s.balanceSub}>{main ? 'Test coins, no real value' : 'Fund this wallet from a testnet faucet'}</Text>
        </View>

        <View style={s.actions}>
          <Action label="Receive" icon="receive" route="ReceiveBitcoin" />
          <Action label="Send" icon="send" route="SendBitcoin" />
          <Action label="Swap" icon="swap" off />
        </View>

        {error ? <View style={s.errorBox}><Text style={s.errorText}>{error}</Text></View> : null}

        <View style={s.tabs}>
          {(['assets', 'activity'] as Tab[]).map((t) => (
            <Pressable key={t} onPress={() => setTab(t)} style={[s.tab, tab === t && s.tabOn]}>
              <Text style={[s.tabText, tab === t && s.tabTextOn]}>{t === 'assets' ? 'Assets' : 'Activity'}</Text>
            </Pressable>
          ))}
        </View>

        {tab === 'assets' ? (
          shown.length ? (
            shown.map((a, i) => (
              <View key={`${a.symbol}-${i}`} style={s.row}>
                <View style={s.coin}><Text style={s.coinText}>{a.symbol.slice(0, 1)}</Text></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.rowTitle}>{a.name ?? a.symbol}</Text>
                  <Text style={s.rowSub}>{a.network ?? 'Testnet'}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={s.rowTitle}>{a.balance} {a.symbol}</Text>
                </View>
              </View>
            ))
          ) : (
            <View style={s.empty}>
              <Text style={s.emptyTitle}>{loading ? 'Loading…' : 'No assets yet'}</Text>
              <Text style={s.emptySub}>Tap Receive to see your address, then use a Bitcoin testnet faucet to get free test coins.</Text>
            </View>
          )
        ) : (
          <ActivityList
            items={history}
            loading={historyLoading}
            loaded={historyLoaded}
            error={historyError}
            slowPending={slowPending}
            notice={historyNotice}
            onSpeedUp={canSend ? (item) => void speedUp(item) : undefined}
            onRetry={() => void refreshHistory()}
          />
        )}
      </ScrollView>

      <AppTabBar active="wallet" />
    </View>
  );
}

const s = StyleSheet.create({
  incoming: { borderWidth: 1, borderColor: C.green, backgroundColor: 'rgba(34,214,127,.12)', borderRadius: 12, padding: 12, marginTop: 12 },
  incomingText: { color: C.green, fontSize: 14, fontWeight: '800' },
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: 20, paddingBottom: 28 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  account: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.blue, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 20, fontWeight: '900' },
  accountName: { color: '#fff', fontSize: 17, fontWeight: '800' },
  networkPill: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.orange },
  networkText: { color: C.muted, fontSize: 12 },
  lockBtn: { borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  lockText: { color: C.blue, fontSize: 13, fontWeight: '800' },
  addressChip: { alignSelf: 'center', marginTop: 20, borderRadius: 14, backgroundColor: C.panel2, borderWidth: 1, borderColor: C.borderSoft, paddingHorizontal: 14, paddingVertical: 8, alignItems: 'center', maxWidth: '100%' },
  addressText: { color: C.muted, fontSize: 12 },
  addressHint: { color: C.muted2, fontSize: 10, marginTop: 2 },
  netRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 18 },
  netChip: { borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  netChipOn: { borderColor: C.green, backgroundColor: 'rgba(34,214,127,.12)' },
  netChipText: { color: C.muted, fontSize: 13, fontWeight: '800' },
  netChipTextOn: { color: C.green },
  shareAddress: { alignSelf: 'center', marginTop: 10, paddingHorizontal: 14, paddingVertical: 6 },
  shareAddressText: { color: C.blue, fontSize: 13, fontWeight: '800' },
  balanceBox: { alignItems: 'center', marginTop: 26, marginBottom: 26 },
  balance: { color: '#fff', fontSize: 36, fontWeight: '900', textAlign: 'center' },
  balanceSub: { color: C.muted2, fontSize: 13, marginTop: 6, textAlign: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: 22, marginBottom: 22 },
  action: { alignItems: 'center', width: 76 },
  actionIcon: { width: 54, height: 54, borderRadius: 27, backgroundColor: C.blue, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { color: '#fff', fontSize: 12, fontWeight: '700', marginTop: 8, textAlign: 'center' },
  errorBox: { borderWidth: 1, borderColor: C.red, backgroundColor: 'rgba(255,75,75,.12)', borderRadius: 12, padding: 12, marginBottom: 14 },
  errorText: { color: '#ff9a9a', fontSize: 13, lineHeight: 19 },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.borderSoft, marginBottom: 6 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabOn: { borderBottomColor: C.blue },
  tabText: { color: C.muted2, fontSize: 15, fontWeight: '700' },
  tabTextOn: { color: C.blue },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.borderSoft },
  coin: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.panel, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' },
  coinText: { color: C.blue, fontSize: 17, fontWeight: '900' },
  rowTitle: { color: '#fff', fontSize: 15, fontWeight: '700' },
  rowSub: { color: C.muted2, fontSize: 12, marginTop: 2 },
  empty: { alignItems: 'center', paddingVertical: 36, paddingHorizontal: 12 },
  emptyTitle: { color: '#fff', fontSize: 16, fontWeight: '800' },
  emptySub: { color: C.muted2, fontSize: 13, textAlign: 'center', lineHeight: 19, marginTop: 8 },
  tabBar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.borderSoft, backgroundColor: C.panel, paddingVertical: 8 },
  bar: { flex: 1, alignItems: 'center', paddingVertical: 4, gap: 3 },
  barText: { color: C.muted2, fontSize: 11, fontWeight: '700' },
});
