import React, { useState } from 'react';
import { Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import type { NomadTransactionHistoryItem } from '../nomad/adapters/walletAdapter';
import { DEFAULT_ESPLORA_TESTNET_URL, explorerTxUrl, sepoliaExplorerTxUrl } from '../../src/engine';
import { C } from '../ui/NomadShell';

const shortId = (v: string) => (v.length > 20 ? `${v.slice(0, 10)}…${v.slice(-8)}` : v);

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function titleFor(item: NomadTransactionHistoryItem): string {
  if (item.status === 'failed') return 'Failed';
  switch (item.direction) {
    case 'received': return item.status === 'pending' ? 'Receiving' : 'Received';
    case 'sent': return item.status === 'pending' ? 'Sending' : 'Sent';
    case 'fee': return 'Moved within wallet';
    default: return 'Transaction';
  }
}

function ActivityRow({ item }: { item: NomadTransactionHistoryItem }) {
  const [open, setOpen] = useState(false);
  const incoming = item.direction === 'received';
  const sign = item.direction === 'received' ? '+' : item.direction === 'fee' ? '−' : item.direction === 'sent' ? '−' : '';
  const color = item.status === 'failed' ? C.red : incoming ? C.green : '#fff';
  const isEvm = item.chainId === 'evm-sepolia';
  const link = item.txHash
    ? isEvm
      ? sepoliaExplorerTxUrl(item.txHash)
      : explorerTxUrl(process.env.EXPO_PUBLIC_NOMAD_BTC_ESPLORA_URL || DEFAULT_ESPLORA_TESTNET_URL, item.txHash)
    : null;

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${titleFor(item)} ${item.amount} ${item.assetSymbol}`} onPress={() => setOpen(!open)} style={s.row}>
      <View style={s.line}>
        <View style={[s.badge, { borderColor: color }]}>
          <Text style={[s.badgeText, { color }]}>{incoming ? '↓' : item.direction === 'fee' ? '↻' : '↑'}</Text>
        </View>
        <View style={s.mid}>
          <Text style={s.title}>{titleFor(item)}</Text>
          <Text style={s.sub}>
            {item.status === 'pending' ? 'Waiting for confirmation' : formatWhen(item.timestamp)}
          </Text>
        </View>
        <View style={s.right}>
          <Text style={[s.amount, { color }]}>{sign}{item.amount} {item.assetSymbol}</Text>
          {item.status === 'pending' ? <Text style={s.pending}>Pending</Text> : null}
        </View>
      </View>

      {open ? (
        <View style={s.detail}>
          {item.counterparty ? (
            <View style={s.kv}>
              <Text style={s.k}>{incoming ? 'From' : 'To'}</Text>
              <Text selectable style={s.v}>{item.counterparty}</Text>
            </View>
          ) : null}
          {item.feeAmount ? (
            <View style={s.kv}>
              <Text style={s.k}>Network fee</Text>
              <Text style={s.v}>{item.feeAmount} {item.assetSymbol}</Text>
            </View>
          ) : null}
          <View style={s.kv}>
            <Text style={s.k}>Status</Text>
            <Text style={s.v}>{item.status === 'confirmed' ? 'Confirmed' : item.status === 'pending' ? 'Pending. It can take a few minutes to an hour on a test network.' : 'Failed'}</Text>
          </View>
          {item.txHash ? (
            <View style={s.kv}>
              <Text style={s.k}>Transaction ID</Text>
              <Text selectable style={s.v}>{shortId(item.txHash)}</Text>
            </View>
          ) : null}
          <View style={s.buttons}>
            {link ? (
              <Pressable accessibilityRole="link" onPress={() => Linking.openURL(link).catch(() => undefined)} style={s.btn}>
                <Text style={s.btnText}>View on explorer</Text>
              </Pressable>
            ) : null}
            {item.txHash ? (
              <Pressable accessibilityRole="button" onPress={() => Share.share({ message: item.txHash as string }).catch(() => undefined)} style={s.btn}>
                <Text style={s.btnText}>Share ID</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

type Props = {
  items: NomadTransactionHistoryItem[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
  onRetry: () => void;
};

export function ActivityList({ items, loading, loaded, error, onRetry }: Props) {
  return (
    <View>
      {error ? (
        <View style={s.errorBox}>
          <Text style={s.errorText}>{items.length ? 'Could not refresh activity. Showing the last loaded list.' : 'Could not load activity.'} {error}</Text>
          <Pressable accessibilityRole="button" onPress={onRetry}><Text style={s.retry}>Try again</Text></Pressable>
        </View>
      ) : null}

      {items.length ? (
        items.map((item) => <ActivityRow key={item.id} item={item} />)
      ) : loading || !loaded ? (
        error ? null : (
          <View style={s.empty}><Text style={s.emptyTitle}>Loading activity…</Text></View>
        )
      ) : error ? null : (
        <View style={s.empty}>
          <Text style={s.emptyTitle}>No activity yet</Text>
          <Text style={s.emptySub}>Payments you send and receive will appear here. A new transfer can take a few minutes to show.</Text>
        </View>
      )}

      {items.length ? <Text style={s.foot}>Test networks only. These coins have no real value.</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  row: { borderBottomWidth: 1, borderBottomColor: C.borderSoft, paddingVertical: 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 18, fontWeight: '900' },
  mid: { flex: 1, minWidth: 0 },
  title: { color: '#fff', fontSize: 15, fontWeight: '700' },
  sub: { color: C.muted2, fontSize: 12, marginTop: 2 },
  right: { alignItems: 'flex-end', maxWidth: '45%' },
  amount: { fontSize: 14, fontWeight: '800' },
  pending: { color: C.orange, fontSize: 11, marginTop: 2, fontWeight: '700' },
  detail: { marginTop: 12, marginLeft: 52, gap: 8 },
  kv: { gap: 2 },
  k: { color: C.muted2, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6 },
  v: { color: '#fff', fontSize: 13, lineHeight: 18 },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 4, flexWrap: 'wrap' },
  btn: { borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  btnText: { color: C.blue, fontSize: 13, fontWeight: '800' },
  errorBox: { borderWidth: 1, borderColor: C.red, backgroundColor: 'rgba(255,75,75,.12)', borderRadius: 12, padding: 12, marginVertical: 10 },
  errorText: { color: '#ff9a9a', fontSize: 13, lineHeight: 19 },
  retry: { color: C.blue, fontSize: 14, fontWeight: '800', marginTop: 8 },
  empty: { alignItems: 'center', paddingVertical: 36, paddingHorizontal: 12 },
  emptyTitle: { color: '#fff', fontSize: 16, fontWeight: '800' },
  emptySub: { color: C.muted2, fontSize: 13, textAlign: 'center', lineHeight: 19, marginTop: 8 },
  foot: { color: C.muted2, fontSize: 11, textAlign: 'center', marginTop: 16 },
});
