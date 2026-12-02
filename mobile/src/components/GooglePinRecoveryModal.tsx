import { Address } from "@dehealth/shared";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { isValidRecoveryPin } from "../services/cryptoService";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";

export type GooglePinRecoveryMode = "create" | "unlock";

export interface GooglePinRecoveryModalProps {
  readonly visible: boolean;
  readonly mode: GooglePinRecoveryMode;
  readonly googleDisplayLabel?: string | null;
  readonly walletAddress?: Address | null;
  readonly isSubmitting?: boolean;
  readonly errorMessage?: string | null;
  readonly onSubmitPin: (pin: string) => void | Promise<void>;
  readonly onSignOut: () => void | Promise<void>;
  readonly onSkipCreate?: () => void;
}

export const GooglePinRecoveryModal: React.FC<GooglePinRecoveryModalProps> = ({
  visible,
  mode,
  googleDisplayLabel,
  walletAddress,
  isSubmitting = false,
  errorMessage = null,
  onSubmitPin,
  onSignOut,
  onSkipCreate
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [pin, setPin] = useState<string>("");
  const [confirmPin, setConfirmPin] = useState<string>("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    setPin("");
    setConfirmPin("");
    setLocalError(null);
  }, [visible, mode]);

  const activeError = localError ?? errorMessage;
  const isCreateMode = mode === "create";

  const handlePinChange = (nextValue: string): void => {
    const digitsOnly = nextValue.replace(/\D/g, "").slice(0, 6);
    setPin(digitsOnly);
    if (localError) {
      setLocalError(null);
    }
  };

  const handleConfirmPinChange = (nextValue: string): void => {
    const digitsOnly = nextValue.replace(/\D/g, "").slice(0, 6);
    setConfirmPin(digitsOnly);
    if (localError) {
      setLocalError(null);
    }
  };

  const handleSubmit = (): void => {
    if (isSubmitting) {
      return;
    }
    const trimmedPin = pin.trim();
    if (!isValidRecoveryPin(trimmedPin) || !/^\d{6}$/.test(trimmedPin)) {
      setLocalError("Recovery PIN must be exactly 6 digits.");
      return;
    }
    if (isCreateMode && trimmedPin !== confirmPin.trim()) {
      setLocalError("Recovery PIN entries do not match.");
      return;
    }
    setLocalError(null);
    void onSubmitPin(trimmedPin);
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!isSubmitting && isCreateMode && onSkipCreate) {
          onSkipCreate();
        }
      }}
    >
      <View testID="google-pin-recovery-modal" style={styles.backdrop}>
        <View style={styles.modalContainer}>
          <View style={styles.headerRow}>
            <View style={styles.iconWrap}>
              <AppIcon name="lock" size={18} color={theme.colors.accent} />
            </View>
            <View style={styles.headerTextCol}>
              <Text style={styles.tag}>ZERO-KNOWLEDGE WALLET BACKUP</Text>
              <Text style={styles.title}>
                {isCreateMode
                  ? "Create 6-Digit Recovery PIN"
                  : "Enter 6-Digit Recovery PIN"}
              </Text>
            </View>
          </View>

          {googleDisplayLabel ? (
            <View style={styles.accountBadgePill}>
              <Text style={styles.accountBadge}>{googleDisplayLabel}</Text>
            </View>
          ) : null}

          <Text style={styles.description}>
            {isCreateMode
              ? "Your PIN encrypts your embedded wallet strictly on-device so you can restore your vault on any device."
              : "Enter your 6-digit Recovery PIN to decrypt your cross-device embedded wallet and restore your health vault."}
          </Text>

          {!isCreateMode && walletAddress ? (
            <View style={styles.addressCard}>
              <Text style={styles.addressLabel}>Target Embedded Wallet</Text>
              <Text style={styles.walletAddressText}>{walletAddress}</Text>
            </View>
          ) : null}

          {activeError ? (
            <View testID="google-pin-error" style={styles.errorBox}>
              <Text style={styles.errorText}>{activeError}</Text>
            </View>
          ) : null}

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>
              {isCreateMode ? "6-Digit Recovery PIN" : "Recovery PIN"}
            </Text>
            <TextInput
              testID="google-pin-input"
              style={styles.input}
              value={pin}
              onChangeText={handlePinChange}
              placeholder="••••••"
              placeholderTextColor={theme.colors.textMuted}
              maxLength={6}
              keyboardType="number-pad"
              secureTextEntry
              editable={!isSubmitting}
            />
          </View>

          {isCreateMode ? (
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Confirm 6-Digit PIN</Text>
              <TextInput
                testID="google-pin-confirm-input"
                style={styles.input}
                value={confirmPin}
                onChangeText={handleConfirmPinChange}
                placeholder="••••••"
                placeholderTextColor={theme.colors.textMuted}
                maxLength={6}
                keyboardType="number-pad"
                secureTextEntry
                editable={!isSubmitting}
              />
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              isCreateMode ? "Save Recovery PIN" : "Unlock Vault"
            }
            testID="google-pin-submit-button"
            disabled={isSubmitting}
            style={({ pressed }) => [
              styles.primaryBtn,
              isSubmitting ? styles.btnDisabled : null,
              pressed ? styles.btnPressed : null
            ]}
            onPress={handleSubmit}
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color={theme.colors.accentText} />
            ) : (
              <Text style={styles.primaryBtnText}>
                {isCreateMode ? "Save Recovery PIN" : "Unlock Vault"}
              </Text>
            )}
          </Pressable>

          {isCreateMode && onSkipCreate ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Skip for Now"
              testID="google-pin-skip-button"
              disabled={isSubmitting}
              style={({ pressed }) => [
                styles.secondaryBtn,
                isSubmitting ? styles.btnDisabled : null,
                pressed ? styles.btnPressed : null
              ]}
              onPress={onSkipCreate}
            >
              <Text style={styles.secondaryBtnText}>Skip for Now</Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Sign In"
            testID="google-pin-back-to-signin-button"
            disabled={isSubmitting}
            style={({ pressed }) => [
              styles.backBtn,
              isSubmitting ? styles.btnDisabled : null,
              pressed ? styles.btnPressed : null
            ]}
            onPress={() => {
              void onSignOut();
            }}
          >
            <Text style={styles.backBtnText}>Back to Sign In</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows, typography } = theme;
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: "center",
      alignItems: "center",
      padding: 20
    },
    modalContainer: {
      width: "100%",
      maxWidth: 400,
      backgroundColor: colors.surface,
      borderRadius: radii.xl,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      ...shadows.modal
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 12,
      marginBottom: 10
    },
    iconWrap: {
      width: 36,
      height: 36,
      borderRadius: radii.md,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center"
    },
    headerTextCol: {
      flex: 1
    },
    tag: {
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.7,
      color: colors.accent,
      marginBottom: 2
    },
    title: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.2
    },
    accountBadgePill: {
      alignSelf: "flex-start",
      backgroundColor: colors.successSoft,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radii.pill,
      marginBottom: 10
    },
    accountBadge: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.success
    },
    description: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.textSecondary,
      marginBottom: 14
    },
    addressCard: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 11,
      marginBottom: 14
    },
    addressLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.textMuted,
      textTransform: "uppercase",
      marginBottom: 3
    },
    walletAddressText: {
      fontSize: 12,
      fontFamily: "monospace",
      color: colors.textPrimary
    },
    errorBox: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      padding: 10,
      marginBottom: 12
    },
    errorText: {
      fontSize: 12,
      lineHeight: 17,
      fontWeight: "600",
      color: colors.danger
    },
    inputGroup: {
      marginBottom: 12
    },
    inputLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.textSecondary,
      marginBottom: 6
    },
    input: {
      ...typography.tabularNums,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1.5,
      borderColor: colors.borderStrong,
      borderRadius: radii.md,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 20,
      fontWeight: "800",
      letterSpacing: 8,
      color: colors.textPrimary,
      textAlign: "center"
    },
    primaryBtn: {
      backgroundColor: colors.accent,
      borderRadius: radii.md,
      minHeight: 46,
      paddingVertical: 12,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 4,
      marginBottom: 8
    },
    primaryBtnText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.accentText
    },
    secondaryBtn: {
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 8
    },
    secondaryBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    backBtn: {
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: "transparent",
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center"
    },
    backBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.textSecondary
    },
    btnPressed: {
      opacity: 0.78
    },
    btnDisabled: {
      opacity: 0.55
    }
  });
}
