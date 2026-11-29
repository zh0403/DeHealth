import { Address } from "@dehealth/shared";
import React, { useEffect, useState } from "react";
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
          <Text style={styles.tag}>ZERO-KNOWLEDGE WALLET BACKUP</Text>
          <Text style={styles.title}>
            {isCreateMode
              ? "Create 6-Digit Recovery PIN"
              : "Enter 6-Digit Recovery PIN"}
          </Text>

          {googleDisplayLabel ? (
            <Text style={styles.accountBadge}>{googleDisplayLabel}</Text>
          ) : null}

          <Text style={styles.description}>
            {isCreateMode
              ? "This PIN encrypts your embedded wallet strictly on-device so you can unlock your cross-device wallet and encrypted health vault on any device."
              : "Enter your 6-digit Recovery PIN to decrypt your cross-device embedded wallet and restore your encrypted health vault."}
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
              placeholderTextColor="#64748B"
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
                placeholderTextColor="#64748B"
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
              <ActivityIndicator size="small" color="#022C22" />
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

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(2, 6, 23, 0.9)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20
  },
  modalContainer: {
    width: "100%",
    maxWidth: 400,
    backgroundColor: "#0F172A",
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#334155",
    padding: 20
  },
  tag: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1,
    color: "#38BDF8",
    marginBottom: 4
  },
  title: {
    fontSize: 19,
    fontWeight: "800",
    color: "#F8FAFC",
    marginBottom: 8
  },
  accountBadge: {
    fontSize: 12,
    fontWeight: "700",
    color: "#34D399",
    marginBottom: 8
  },
  description: {
    fontSize: 13,
    lineHeight: 19,
    color: "#94A3B8",
    marginBottom: 14
  },
  addressCard: {
    backgroundColor: "#0A101D",
    borderWidth: 1,
    borderColor: "#1E293B",
    borderRadius: 10,
    padding: 10,
    marginBottom: 14
  },
  addressLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: "#94A3B8",
    textTransform: "uppercase",
    marginBottom: 4
  },
  walletAddressText: {
    fontSize: 12,
    fontFamily: "monospace",
    color: "#38BDF8"
  },
  errorBox: {
    backgroundColor: "#2A1215",
    borderWidth: 1,
    borderColor: "#7F1D1D",
    borderRadius: 10,
    padding: 10,
    marginBottom: 12
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
    color: "#FCA5A5"
  },
  inputGroup: {
    marginBottom: 12
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#CBD5E1",
    marginBottom: 6
  },
  input: {
    backgroundColor: "#020617",
    borderWidth: 1,
    borderColor: "#334155",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 6,
    color: "#F8FAFC",
    textAlign: "center"
  },
  primaryBtn: {
    backgroundColor: "#10B981",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 4,
    marginBottom: 8
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: "800",
    color: "#022C22"
  },
  secondaryBtn: {
    backgroundColor: "#1E293B",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center",
    marginBottom: 8
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#CBD5E1"
  },
  backBtn: {
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "transparent",
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: "center"
  },
  backBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#94A3B8"
  },
  btnPressed: {
    opacity: 0.78
  },
  btnDisabled: {
    opacity: 0.55
  }
});
