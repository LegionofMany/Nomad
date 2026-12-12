import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { describeBitcoinTestNetwork, bitcoinTestNetworkLabel } from '../../src/engine/bitcoinNetwork';
import { DEFAULT_ESPLORA_TESTNET_URL, DEFAULT_SEPOLIA_HISTORY_URL } from '../../src/engine';
import { C } from '../ui/NomadShell';

/** Shows host names only. Keys in the address (for example an RPC key) are never displayed. */
function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

export function networkRows(): { label: string; value: string; note: string }[] {
  const btcUrl = process.env.EXPO_PUBLIC_NOMAD_BTC_ESPLORA_URL || DEFAULT_ESPLORA_TESTNET_URL;
  const btcNetwork = bitcoinTestNetworkLabel(describeBitcoinTestNetwork(process.env.EXPO_PUBLIC_NOMAD_BTC_ESPLORA_URL));
  const sepoliaOn = !!process.env.EXPO_PUBLIC_SEPOLIA_RPC_URL;
  const historyHost = hostOf(process.env.EXPO_PUBLIC_NOMAD_SEPOLIA_HISTORY_URL || DEFAULT_SEPOLIA_HISTORY_URL);
  return [
    {
      label: 'Bitcoin',
      value: `Test network (${btcNetwork})`,
      note: `Read through ${hostOf(btcUrl)}. A faucet must send to this same test network or the coins will not appear.`,
    },
    {
      label: 'Ethereum Sepolia',
      value: sepoliaOn ? 'Connected' : 'Not set up in this build',
      note: sepoliaOn ? `Balances use a Sepolia node. History uses ${historyHost}.` : 'Only Bitcoin is available until a Sepolia node address is added to the build.',
    },
    {
      label: 'Real funds',
      value: 'Off',
      note: 'This build only works with test coins that have no value.',
    },
  ];
}

export function NetworkInfo() {
  return (
    <View style={s.box}>
      <Text style={s.heading}>Networks this build uses</Text>
      {networkRows().map((row) => (
        <View key={row.label} style={s.row}>
          <View style={s.top}>
            <Text style={s.label}>{row.label}</Text>
            <Text style={s.value}>{row.value}</Text>
          </View>
          <Text style={s.note}>{row.note}</Text>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  box: { marginTop: 16, borderTopWidth: 1, borderTopColor: C.borderSoft, paddingTop: 12 },
  heading: { color: '#fff', fontSize: 13, fontWeight: '900', marginBottom: 6 },
  row: { paddingVertical: 8 },
  top: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  label: { color: '#fff', fontSize: 12, fontWeight: '800' },
  value: { color: C.green, fontSize: 12, fontWeight: '800', flexShrink: 1, textAlign: 'right' },
  note: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 3 },
});
