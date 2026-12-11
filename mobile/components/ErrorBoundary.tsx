import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { recordDiagnosticError } from '../../src/diagnostics/errorLog';
import { shareDiagnostics } from '../services/diagnostics';

type State = { failed: boolean; shared: boolean | null };

/**
 * Catches a crash in any screen and shows a calm page instead of a blank or frozen app.
 * The wallet is not stored in this screen's state, so "Try again" is safe. Nothing is sent
 * anywhere unless the person chooses "Share diagnostics".
 */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { failed: false, shared: null };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true, shared: null };
  }

  componentDidCatch(error: unknown): void {
    recordDiagnosticError('screen-crash', error);
  }

  private retry = () => this.setState({ failed: false, shared: null });

  private share = async () => {
    this.setState({ shared: await shareDiagnostics() });
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ScrollView style={styles.page} contentContainerStyle={styles.content}>
        <View>
          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.body}>
            Nomad hit an unexpected problem. Your wallet and funds are not affected: your keys are never stored by the
            app, and nothing was sent or changed.
          </Text>
          <Text style={styles.body}>
            Tap Try again. If it keeps happening, share the diagnostics with the developer. The report contains no keys,
            passwords, Time Sets or addresses.
          </Text>
          <Pressable accessibilityRole="button" style={styles.primary} onPress={this.retry}>
            <Text style={styles.primaryText}>Try again</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.secondary} onPress={this.share}>
            <Text style={styles.secondaryText}>Share diagnostics with developer</Text>
          </Pressable>
          {this.state.shared === false ? (
            <Text style={styles.warn}>Sharing was not possible on this device.</Text>
          ) : null}
        </View>
      </ScrollView>
    );
  }
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#01060d' },
  content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  title: { color: '#ffffff', fontSize: 24, fontWeight: '700', marginBottom: 12 },
  body: { color: '#b8c4d0', fontSize: 15, lineHeight: 22, marginBottom: 12 },
  primary: { backgroundColor: '#2f8cff', borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  primaryText: { color: '#ffffff', fontSize: 16, fontWeight: '600' },
  secondary: { borderColor: '#2f8cff', borderWidth: 1, borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 12 },
  secondaryText: { color: '#2f8cff', fontSize: 16, fontWeight: '600' },
  warn: { color: '#ffb454', marginTop: 12 },
});
