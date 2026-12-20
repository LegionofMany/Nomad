import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';

import { C } from '../ui/NomadShell';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Called once with the raw text of the first QR code read. */
  onScanned: (text: string) => void;
};

/** Full-screen camera that reads one QR code. The camera is only on while this is open. */
export function QrScannerModal({ visible, onClose, onScanned }: Props) {
  const [permission, requestPermission] = useCameraPermissions();
  const [asked, setAsked] = useState(false);
  const handled = useRef(false);

  useEffect(() => {
    if (visible) handled.current = false;
  }, [visible]);

  useEffect(() => {
    if (visible && permission && !permission.granted && permission.canAskAgain && !asked) {
      setAsked(true);
      void requestPermission();
    }
  }, [visible, permission, asked, requestPermission]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <View style={s.root}>
        {permission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (handled.current) return;
              handled.current = true;
              onScanned(String(data ?? ''));
            }}
          />
        ) : (
          <View style={s.center}>
            <Text style={s.title}>Camera access needed</Text>
            <Text style={s.body}>
              {permission && !permission.canAskAgain
                ? 'Camera access is turned off for Nomad. Turn it on in your phone settings, or paste the address instead.'
                : 'Allow the camera to scan a payment QR code, or paste the address instead.'}
            </Text>
          </View>
        )}
        <View style={s.frameWrap} pointerEvents="none"><View style={s.frame} /></View>
        <View style={s.bar}>
          <Text style={s.hint}>Point the camera at a payment QR code</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close scanner" onPress={onClose} style={s.close}>
            <Text style={s.closeText}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  title: { color: '#fff', fontSize: 20, fontWeight: '800', marginBottom: 10 },
  body: { color: '#c5d0df', fontSize: 15, lineHeight: 22, textAlign: 'center' },
  frameWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 240, height: 240, borderWidth: 3, borderColor: C.green, borderRadius: 24 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 24, paddingBottom: 40, backgroundColor: 'rgba(0,0,0,.65)', alignItems: 'center', gap: 14 },
  hint: { color: '#fff', fontSize: 14 },
  close: { borderWidth: 1, borderColor: '#fff', borderRadius: 999, paddingHorizontal: 28, paddingVertical: 12 },
  closeText: { color: '#fff', fontWeight: '800', fontSize: 15 },
});
