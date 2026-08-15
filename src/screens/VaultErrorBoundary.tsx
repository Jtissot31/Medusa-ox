import { Component, type ErrorInfo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { OxButton, OxText } from '../components/ui';
import { colors, radius, space } from '../constants/theme';

type Props = {
  children: ReactNode;
  /** Called on recover — must not wipe identity / vault. */
  onRecover?: () => void;
};

type State = {
  error: Error | null;
};

/**
 * Catches render/lifecycle exceptions inside the open vault so a soft crash
 * cannot remount VaultGateScreen into the locked / onboarding gate.
 */
export class VaultErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn('[VaultErrorBoundary]', error.message, info.componentStack);
    }
  }

  private recover = (): void => {
    this.setState({ error: null });
    this.props.onRecover?.();
  };

  render(): ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }
    return (
      <View style={styles.root} accessibilityRole="alert">
        <OxText variant="title">Erreur d’affichage</OxText>
        <OxText variant="caption" muted style={styles.detail}>
          Une erreur est survenue, mais votre identité et votre coffre sont
          intacts. Réessayez sans recharger la page.
        </OxText>
        <OxText variant="mono" style={styles.err}>
          {this.state.error.message.slice(0, 180)}
        </OxText>
        <OxButton label="Réessayer" onPress={this.recover} variant="cyber" />
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    padding: space.xl,
    justifyContent: 'center',
    gap: space.md,
  },
  detail: {
    marginBottom: space.sm,
  },
  err: {
    color: colors.danger,
    backgroundColor: colors.statusDangerDim,
    borderRadius: radius.md,
    padding: space.md,
    overflow: 'hidden',
  },
});
