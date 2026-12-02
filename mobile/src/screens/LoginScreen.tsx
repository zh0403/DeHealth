import { Address } from "@dehealth/shared";
import React, { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AppIcon } from "../components/AppIcon";
import { WalletConnectQrModal } from "../components/WalletConnectQrModal";
import { ThemeTokens, useTheme } from "../theme";

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error.trim();
  }
  if (
    typeof error === "object" &&
    error !== null &&
    !Array.isArray(error) &&
    "message" in error &&
    typeof (error as { readonly message?: unknown }).message === "string"
  ) {
    const msg = (error as { readonly message: string }).message.trim();
    if (msg.length > 0) {
      return msg;
    }
  }
  return "Authentication failed. Please try again.";
}

export interface LoginScreenProps {
  readonly onSignInWithGoogle: () => Promise<void> | void;
  readonly onSignInWithWalletConnect: (
    onDisplayUri?: (uri: string) => void
  ) => Promise<void> | void;
  readonly isSupabaseConfigured?: boolean;
  readonly isWalletConnectConfigured?: boolean;
  readonly existingWalletAddress?: Address | null;
  readonly walletConnectUri?: string | null;
  readonly onCancelWalletConnect?: () => void;
  readonly onError?: (error: unknown) => void;
}

type PendingAuthMethod = "google" | "walletconnect" | null;

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onSignInWithGoogle,
  onSignInWithWalletConnect,
  isSupabaseConfigured = false,
  isWalletConnectConfigured = false,
  walletConnectUri = null,
  onCancelWalletConnect,
  onError
}) => {
  const { mode, theme, toggleTheme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [pendingMethod, setPendingMethod] = useState<PendingAuthMethod>(null);
  const isSubmittingRef = useRef<boolean>(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [activePairingUri, setActivePairingUri] = useState<string | null>(null);

  const runAuthSubmission = async (
    method: Exclude<PendingAuthMethod, null>,
    action: () => Promise<void> | void
  ): Promise<void> => {
    if (isSubmittingRef.current || isSubmitting) {
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setPendingMethod(method);
    setInlineError(null);

    try {
      await Promise.resolve(action());
    } catch (err: unknown) {
      setInlineError(toErrorMessage(err));
      onError?.(err);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      setPendingMethod(null);
      setActivePairingUri(null);
    }
  };

  const handleGoogleSignIn = (): void => {
    void runAuthSubmission("google", onSignInWithGoogle);
  };

  const handleWalletConnectSignIn = (): void => {
    void runAuthSubmission("walletconnect", () =>
      onSignInWithWalletConnect((uri: string) => {
        setActivePairingUri(uri);
      })
    );
  };

  const handleCloseWalletConnectModal = (): void => {
    setActivePairingUri(null);
    onCancelWalletConnect?.();
  };

  const effectivePairingUri = walletConnectUri ?? activePairingUri;

  return (
    <ScrollView
      testID="login-screen"
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
    >
      {/* Top Bar: Privacy Pill + Theme Toggle */}
      <View style={styles.topUtilityRow}>
        <View style={styles.sovereigntyPill}>
          <AppIcon name="lock" size={12} color={theme.colors.success} />
          <Text style={styles.sovereigntyPillText}>
            100% On-Device Biometric Vault
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            mode === "light" ? "Switch to Dark Mode" : "Switch to Light Mode"
          }
          testID="theme-toggle-btn"
          style={({ pressed }) => [
            styles.themeToggleBtn,
            pressed ? styles.buttonPressed : null
          ]}
          onPress={toggleTheme}
        >
          <AppIcon
            name={mode === "light" ? "moon" : "sun"}
            size={16}
            color={theme.colors.textSecondary}
          />
        </Pressable>
      </View>

      {/* Editorial Brand Hero */}
      <View style={styles.heroSection}>
        <View style={styles.brandIconBadge}>
          <AppIcon name="activity" size={26} color={theme.colors.accent} />
        </View>
        <Text style={styles.title}>DeHealth Protocol</Text>
        <Text style={styles.subtitle}>
          Private, verifiable daily fitness & nutrition habits — encrypted on
          your device, rewarded on Arbitrum Sepolia.
        </Text>
      </View>

      {/* Inline Auth Error Banner */}
      {inlineError ? (
        <View testID="login-error-banner" style={styles.errorBanner}>
          <AppIcon
            name="alert-circle"
            size={16}
            color={theme.colors.danger}
          />
          <Text style={styles.errorText}>{inlineError}</Text>
        </View>
      ) : null}

      {/* Primary Option: Google OAuth (Embedded Non-Custodial Vault) */}
      <View style={[styles.authCard, styles.primaryCard]}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardIconWrapPrimary}>
            <AppIcon name="shield" size={16} color={theme.colors.accent} />
          </View>
          <View style={styles.cardHeaderMeta}>
            <Text style={styles.cardTitle}>Sign in with Google</Text>
            <Text style={styles.cardEyebrow}>
              Embedded Non-Custodial Vault
            </Text>
          </View>
        </View>
        <Text style={styles.cardDescription}>
          {isSupabaseConfigured
            ? "Sign in with Google to provision your on-device Arbitrum Sepolia wallet with encrypted cross-device backup."
            : "Continue with an on-device embedded Arbitrum Sepolia wallet (offline mode active)."}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign in with Google"
          accessibilityState={{ disabled: isSubmitting }}
          testID="login-google-button"
          disabled={isSubmitting}
          style={({ pressed }) => [
            styles.primaryButton,
            isSubmitting ? styles.buttonDisabled : null,
            pressed ? styles.buttonPressed : null
          ]}
          onPress={handleGoogleSignIn}
        >
          <Text style={styles.primaryButtonText}>
            {pendingMethod === "google"
              ? "Signing in with Google..."
              : "Sign in with Google"}
          </Text>
          <AppIcon
            name="arrow-right"
            size={16}
            color={theme.colors.accentText}
          />
        </Pressable>
      </View>

      {/* Secondary Option: WalletConnect v2 (External EIP-1193 Wallet) */}
      <View style={styles.authCard}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardIconWrapMuted}>
            <AppIcon
              name="smartphone"
              size={16}
              color={theme.colors.textSecondary}
            />
          </View>
          <View style={styles.cardHeaderMeta}>
            <Text style={styles.cardTitle}>Sign in with WalletConnect</Text>
            <Text style={styles.cardEyebrowMuted}>
              External Wallet • EIP-712
            </Text>
          </View>
        </View>
        <Text style={styles.cardDescription}>
          Connect Bitget Wallet, MetaMask, Trust Wallet, or a desktop wallet for
          direct non-custodial signing.
        </Text>
        <Text
          testID="login-walletconnect-status"
          style={[
            styles.statusSubtitle,
            isWalletConnectConfigured
              ? styles.statusConfigured
              : styles.statusUnconfigured
          ]}
        >
          {isWalletConnectConfigured
            ? "WalletConnect v2 Project ID configured and ready."
            : "WalletConnect v2 Project ID not configured (set EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID)."}
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign in with WalletConnect"
          accessibilityState={{ disabled: isSubmitting }}
          testID="login-walletconnect-button"
          disabled={isSubmitting}
          style={({ pressed }) => [
            styles.secondaryButton,
            isSubmitting ? styles.buttonDisabled : null,
            pressed ? styles.buttonPressed : null
          ]}
          onPress={handleWalletConnectSignIn}
        >
          <Text style={styles.secondaryButtonText}>
            {pendingMethod === "walletconnect"
              ? "Connecting WalletConnect..."
              : "Sign in with WalletConnect"}
          </Text>
        </Pressable>
      </View>

      {/* Compact Zero-Egress Footer */}
      <View style={styles.footerContainer}>
        <AppIcon name="shield" size={13} color={theme.colors.textMuted} />
        <Text style={styles.footerNote}>
          Zero-egress architecture: raw biometrics, meals, weights, and steps
          never leave your encrypted device storage.
        </Text>
      </View>

      <WalletConnectQrModal
        visible={effectivePairingUri !== null}
        uri={effectivePairingUri}
        onClose={handleCloseWalletConnectModal}
      />
    </ScrollView>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows } = theme;
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg
    },
    scrollContent: {
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 36
    },
    topUtilityRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 24
    },
    sovereigntyPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.successSoft,
      borderRadius: radii.pill,
      paddingHorizontal: 12,
      paddingVertical: 6
    },
    sovereigntyPillText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.success
    },
    themeToggleBtn: {
      width: 36,
      height: 36,
      borderRadius: radii.pill,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
      ...shadows.card
    },
    heroSection: {
      marginBottom: 24
    },
    brandIconBadge: {
      width: 48,
      height: 48,
      borderRadius: radii.lg,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 14
    },
    title: {
      fontSize: 30,
      lineHeight: 36,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.6,
      marginBottom: 8
    },
    subtitle: {
      fontSize: 14,
      color: colors.textSecondary,
      lineHeight: 21
    },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.dangerSoft,
      borderColor: colors.danger,
      borderWidth: 1,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 16
    },
    errorText: {
      color: colors.danger,
      fontSize: 13,
      fontWeight: "600",
      flex: 1
    },
    authCard: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radii.lg,
      padding: 18,
      marginBottom: 14,
      ...shadows.card
    },
    primaryCard: {
      borderColor: colors.border
    },
    cardHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 10
    },
    cardIconWrapPrimary: {
      width: 36,
      height: 36,
      borderRadius: radii.md,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center"
    },
    cardIconWrapMuted: {
      width: 36,
      height: 36,
      borderRadius: radii.md,
      backgroundColor: colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center"
    },
    cardHeaderMeta: {
      flex: 1
    },
    cardTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.textPrimary
    },
    cardEyebrow: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.accent,
      marginTop: 1
    },
    cardEyebrowMuted: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.textMuted,
      marginTop: 1
    },
    cardDescription: {
      fontSize: 13,
      color: colors.textSecondary,
      lineHeight: 19,
      marginBottom: 14
    },
    statusSubtitle: {
      fontSize: 11,
      fontWeight: "600",
      lineHeight: 16,
      marginBottom: 12
    },
    statusConfigured: {
      color: colors.success
    },
    statusUnconfigured: {
      color: colors.warning
    },
    primaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.accent,
      minHeight: 48,
      paddingVertical: 13,
      paddingHorizontal: 16,
      borderRadius: radii.md
    },
    primaryButtonText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.accentText
    },
    secondaryButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surface,
      borderWidth: 1.5,
      borderColor: colors.borderStrong,
      minHeight: 48,
      paddingVertical: 13,
      paddingHorizontal: 16,
      borderRadius: radii.md
    },
    secondaryButtonText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.textPrimary
    },
    footerContainer: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      paddingHorizontal: 6,
      marginTop: 8
    },
    footerNote: {
      flex: 1,
      fontSize: 12,
      color: colors.textMuted,
      lineHeight: 17
    },
    buttonDisabled: {
      opacity: 0.5
    },
    buttonPressed: {
      opacity: 0.78
    }
  });
}
