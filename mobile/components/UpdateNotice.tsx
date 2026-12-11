import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { UpdateDecision } from '../../src/release/updatePolicy';
import { checkForUpdate } from '../services/updateCheck';

/**
 * A slim notice at the top of the app when a newer version exists. It never blocks the wallet,
 * and shows nothing when offline or when no update file is configured.
 */
export function UpdateNotice() {
  const [decision, setDecision] = useState<UpdateDecision>({ level: 'none', message: '' });
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let alive = true;
    checkForUpdate()
      .then((result) => {
        if (alive) setDecision(result);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (decision.level === 'none' || dismissed) return null;
  const required = decision.level === 'required';
  const { updateUrl } = decision;

  return (
    <View style={[styles.bar, required ? styles.required : styles.recommended]}>
      <Text style={styles.text}>{decision.message}</Text>
      <View style={styles.actions}>
        {updateUrl ? (
          <Pressable accessibilityRole="link" onPress={() => Linking.openURL(updateUrl).catch(() => undefined)}>
            <Text style={styles.action}>Update</Text>
          </Pressable>
        ) : null}
        {!required ? (
          <Pressable accessibilityRole="button" onPress={() => setDismissed(true)}>
            <Text style={styles.action}>Later</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 16, paddingVertical: 10 },
  recommended: { backgroundColor: '#12304f' },
  required: { backgroundColor: '#5a3a00' },
  text: { color: '#ffffff', fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', gap: 20, marginTop: 6 },
  action: { color: '#8ec5ff', fontSize: 14, fontWeight: '600' },
});
