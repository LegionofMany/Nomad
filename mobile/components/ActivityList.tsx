import React, { useState } from 'react';
import { Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import type { NomadTransactionHistoryItem } from '../nomad/adapters/walletAdapter';
import { DEFAULT_ESPLORA_TESTNET_URL, explorerTxUrl, extraExplorerTxUrl, sepoliaExplorerTxUrl, tronExplorerTxUrl, xrpExplorerTxUrl } from '../../src/engine';
import { activityTitle, amountSign, historyToCsv } from '../../src/engine/historyTools';
import { C } from '../ui/NomadShell';

const shortId = (v: string) => (v.length > 20 ? `${v.slice(0, 10)}…${v.slice(-8)}` : v);

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const titleFor = activityTitle;

function ActivityRow({ item, onSpeedUp }: { item: NomadTransactionHistoryItem; onSpeedUp?: (item: NomadTransactionHistoryItem) => void }) {
  const canSpeedUp = Boolean(onSpeedUp) && item.direction === 'sent' && item.status === 'pending' && item.chainId === 'bitcoin-testnet' && Boolean(item.txHash) && Boolean(item.counterparty);
  const [open, setOpen] = useState(false);
  const incoming = item.direction === 'received';
  const sign = amountSign(item.direction);
  const color = item.status === 'failed' ? C.red : incoming ? C.green : '#fff';
  const isEvm = typeof item.chainId === 'string' && item.chainId.startsWith('evm-');
  const link = item.txHash
    ? item.chainId === 'tron-nile' ? tronExplorerTxUrl(item.txHash) : item.chainId === 'xrp-testnet' ? xrpExplorerTxUrl(item.txHash) : isEvm
      ? item.chainId === 'evm-sepolia' ? sepoliaExplorerTxUrl(item.txHash) : extraExplorerTxUrl(item.chainId as string, item.txHash)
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
            {canSpeedUp ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Speed up this payment" onPress={() => onSpeedUp?.(item)} style={s.btn}>
                <Text style={s.btnText}>Speed up</Text>
              </Pressable>
            ) : null}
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
  /** Number of transactions that have been pending for an hour or more. */
  slowPending?: number;
  /** Shown when part of the history could not be loaded but the rest is on screen. */
  notice?: string | null;
  /** Offered on waiting Bitcoin payments: re-send with a higher fee. */
  onSpeedUp?: (item: NomadTransactionHistoryItem) => void;
};

export function ActivityList({ items, loading, loaded, error, onRetry, slowPending = 0, notice, onSpeedUp }: Props) {
  return (
    <View>
      {notice ? (
        <View style={s.noticeBox}>
          <Text style={s.noticeText}>Some activity could not be loaded, so the list may be incomplete. {notice}</Text>
          <Pressable accessibilityRole="button" onPress={onRetry}><Text style={s.retry}>Try again</Text></Pressable>
        </View>
      ) : null}
      {slowPending > 0 ? (
        <View style={s.slowBox}>
          <Text style={s.slowText}>
            {slowPending === 1 ? '1 transaction has' : `${slowPending} transactions have`} been pending for over an hour.
            Test networks can be slow, and a very low fee can make a transaction wait or drop out. Pull down to check again.
          </Text>
        </View>
      ) : null}
      {error ? (
        <View style={s.errorBox}>
          <Text style={s.errorText}>{items.length ? 'Could not refresh activity. Showing the last loaded list.' : 'Could not load activity.'} {error}</Text>
          <Pressable accessibilityRole="button" onPress={onRetry}><Text style={s.retry}>Try again</Text></Pressable>
        </View>
      ) : null}

      {items.length ? (
        items.map((item) => <ActivityRow key={item.id} item={item} onSpeedUp={onSpeedUp} />)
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

      {items.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Export transaction history"
          onPress={() => Share.share({ title: 'Nomad transaction history', message: historyToCsv(items) }).catch(() => undefined)}
          style={s.exportBtn}
        >
          <Text style={s.btnText}>Export history (CSV)</Text>
        </Pressable>
      ) : null}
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
  noticeBox: { borderWidth: 1, borderColor: C.yellow, backgroundColor: 'rgba(255,200,0,.10)', borderRadius: 12, padding: 12, marginVertical: 10 },
  noticeText: { color: C.yellow, fontSize: 13, lineHeight: 19 },
  slowBox: { borderWidth: 1, borderColor: C.orange, backgroundColor: 'rgba(255,152,20,.12)', borderRadius: 12, padding: 12, marginVertical: 10 },
  slowText: { color: C.orange, fontSize: 13, lineHeight: 19 },
  exportBtn: { alignSelf: 'center', marginTop: 16, borderWidth: 1, borderColor: C.border, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 9 },
  foot: { color: C.muted2, fontSize: 11, textAlign: 'center', marginTop: 16 },
});
