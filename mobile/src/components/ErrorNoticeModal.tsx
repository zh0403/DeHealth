import React, { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { copyTextToClipboard } from "../services/clipboardService";
import {
  DEFAULT_INSUFFICIENT_GAS_MESSAGE,
  DEFAULT_RPC_RATE_LIMIT_MESSAGE,
  InsufficientGasError,
  isRateLimitRpcError,
  RpcRateLimitError
} from "../services/l2ContractService";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";

export interface ErrorNoticePayload {
  readonly title: string;
  readonly message: string;
  readonly isInsufficientGas: boolean;
  readonly walletAddress: string | null;
}

export interface ErrorNoticeModalProps {
  readonly visible: boolean;
  readonly notice: ErrorNoticePayload | null;
  readonly onDismiss: () => void;
  readonly onRetryAction?: () => void;
  readonly retryActionLabel?: string;
  readonly onCopyWalletAddress?: (address: string) => Promise<void> | void;
}

const DEFAULT_ERROR_MESSAGE = "An unexpected error occurred. Please try again.";

function normalizeNonEmpty(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function toErrorNoticePayload(
  error: unknown,
  fallbackTitle: string = "Action Failed",
  walletAddress: string | null = null
): ErrorNoticePayload {
  const normalizedFallbackAddress = normalizeNonEmpty(walletAddress);
  const isNonArrayObject =
    typeof error === "object" && error !== null && !Array.isArray(error);

  const isInsufficientGas =
    error instanceof InsufficientGasError ||
    (isNonArrayObject &&
      "name" in error &&
      error.name === "InsufficientGasError");

  if (isInsufficientGas) {
    const rawMessage =
      isNonArrayObject &&
      "message" in error &&
      typeof error.message === "string"
        ? normalizeNonEmpty(error.message)
        : null;
    const signerAddress =
      isNonArrayObject &&
      "signerAddress" in error &&
      typeof error.signerAddress === "string"
        ? normalizeNonEmpty(error.signerAddress)
        : null;

    return {
      title: "Insufficient Arbitrum Sepolia Gas",
      message: rawMessage ?? DEFAULT_INSUFFICIENT_GAS_MESSAGE,
      isInsufficientGas: true,
      walletAddress: signerAddress ?? normalizedFallbackAddress
    };
  }

  if (isRateLimitRpcError(error)) {
    const isRpcRateLimitInstance =
      error instanceof RpcRateLimitError ||
      (isNonArrayObject &&
        "name" in error &&
        error.name === "RpcRateLimitError");
    const rawRateLimitMessage =
      isRpcRateLimitInstance &&
      isNonArrayObject &&
      "message" in error &&
      typeof error.message === "string"
        ? normalizeNonEmpty(error.message)
        : null;

    return {
      title: "Arbitrum Sepolia RPC Rate Limited (429)",
      message: rawRateLimitMessage ?? DEFAULT_RPC_RATE_LIMIT_MESSAGE,
      isInsufficientGas: false,
      walletAddress: normalizedFallbackAddress
    };
  }

  let message = DEFAULT_ERROR_MESSAGE;
  if (error instanceof Error) {
    message = normalizeNonEmpty(error.message) ?? DEFAULT_ERROR_MESSAGE;
  } else if (
    isNonArrayObject &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    message = normalizeNonEmpty(error.message) ?? DEFAULT_ERROR_MESSAGE;
  } else if (typeof error === "string") {
    message = normalizeNonEmpty(error) ?? DEFAULT_ERROR_MESSAGE;
  }

  return {
    title: fallbackTitle,
    message,
    isInsufficientGas: false,
    walletAddress: normalizedFallbackAddress
  };
}

export async function copyWalletAddressToClipboard(
  address: string
): Promise<boolean> {
  return copyTextToClipboard(address);
}

export const ErrorNoticeModal: React.FC<ErrorNoticeModalProps> = ({
  visible,
  notice,
  onDismiss,
  onRetryAction,
  retryActionLabel = "Retry Unlock",
  onCopyWalletAddress
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  useEffect(() => {
    setCopyFeedback(null);
  }, [visible, notice?.title, notice?.message, notice?.walletAddress]);

  if (!visible || !notice) {
    return null;
  }

  const handleCopyPress = async (): Promise<void> => {
    if (!notice.walletAddress) {
      return;
    }

    const clipboardCopied = await copyWalletAddressToClipboard(
      notice.walletAddress
    );
    let customCopied = false;
    if (onCopyWalletAddress) {
      try {
        await Promise.resolve(onCopyWalletAddress(notice.walletAddress));
        customCopied = true;
      } catch {
        customCopied = false;
      }
    }

    setCopyFeedback(
      clipboardCopied || customCopied
        ? "Wallet address copied to clipboard!"
        : "Wallet address selected. Copy via keyboard or long press."
    );
  };

  const showCopyGasShortcut = Boolean(
    notice.isInsufficientGas && notice.walletAddress
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.backdrop}>
        <View style={styles.modalContainer}>
          <View style={styles.headerRow}>
            <View style={styles.iconWrap}>
              <AppIcon
                name={notice.isInsufficientGas ? "alert-triangle" : "alert-circle"}
                size={18}
                color={
                  notice.isInsufficientGas
                    ? theme.colors.warning
                    : theme.colors.danger
                }
              />
            </View>
            <View style={styles.headerTextCol}>
              <Text style={styles.tag}>
                {notice.isInsufficientGas
                  ? "ARBITRUM SEPOLIA GAS REQUIRED"
                  : "ACTION ERROR"}
              </Text>
              <Text style={styles.title}>{notice.title}</Text>
            </View>
          </View>

          <View style={styles.errorBox}>
            <Text style={styles.messageText}>{notice.message}</Text>
          </View>

          {showCopyGasShortcut && notice.walletAddress ? (
            <View style={styles.gasShortcutSection}>
              <View style={styles.addressCard}>
                <Text style={styles.addressLabel}>Embedded Wallet Address</Text>
                <Text
                  selectable
                  accessibilityLabel="Insufficient Gas Wallet Address"
                  style={styles.walletAddressText}
                >
                  {notice.walletAddress}
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy Wallet Address"
                style={({ pressed }) => [
                  styles.copyBtn,
                  pressed ? styles.btnPressed : null
                ]}
                onPress={() => {
                  void handleCopyPress();
                }}
              >
                <AppIcon name="copy" size={14} color={theme.colors.accentText} />
                <Text style={styles.copyBtnText}>Copy Wallet Address</Text>
              </Pressable>

              {copyFeedback ? (
                <Text style={styles.copyFeedbackText}>{copyFeedback}</Text>
              ) : null}
            </View>
          ) : null}

          {onRetryAction ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={retryActionLabel}
              style={({ pressed }) => [
                styles.retryBtn,
                pressed ? styles.btnPressed : null
              ]}
              onPress={onRetryAction}
            >
              <Text style={styles.retryBtnText}>{retryActionLabel}</Text>
            </Pressable>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss Error Notice"
            style={({ pressed }) => [
              styles.dismissBtn,
              pressed ? styles.btnPressed : null
            ]}
            onPress={onDismiss}
          >
            <Text style={styles.dismissBtnText}>Dismiss</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows } = theme;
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
      marginBottom: 14
    },
    iconWrap: {
      width: 36,
      height: 36,
      borderRadius: radii.md,
      backgroundColor: colors.dangerSoft,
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
      color: colors.danger,
      marginBottom: 2
    },
    title: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.2
    },
    errorBox: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 14
    },
    messageText: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.danger,
      fontWeight: "600"
    },
    gasShortcutSection: {
      marginBottom: 14
    },
    addressCard: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 10
    },
    addressLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.textMuted,
      textTransform: "uppercase",
      marginBottom: 4
    },
    walletAddressText: {
      fontSize: 12,
      fontFamily: "monospace",
      color: colors.textPrimary
    },
    copyBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: colors.accent,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11
    },
    copyBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accentText
    },
    copyFeedbackText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.success,
      marginTop: 8,
      textAlign: "center"
    },
    dismissBtn: {
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center"
    },
    dismissBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    retryBtn: {
      backgroundColor: colors.accent,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 8
    },
    retryBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accentText
    },
    btnPressed: {
      opacity: 0.78
    }
  });
}
