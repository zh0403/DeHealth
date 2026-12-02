import React, { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { ThemeTokens, useTheme } from "../theme";
import { generateQrMatrix, QrMatrix } from "../utils/qrMatrix";
import { AppIcon } from "./AppIcon";
import { copyWalletAddressToClipboard } from "./ErrorNoticeModal";

export interface WalletConnectQrModalProps {
  readonly visible: boolean;
  readonly uri: string | null;
  readonly onClose: () => void;
  readonly title?: string;
  readonly subtitle?: string;
}

const DEFAULT_TITLE = "Connect Wallet via WalletConnect";
const DEFAULT_SUBTITLE =
  "Scan this QR code with MetaMask Mobile, Rainbow, or Trust Wallet, or copy the pairing URI below.";

export const WalletConnectQrModal: React.FC<WalletConnectQrModalProps> = ({
  visible,
  uri,
  onClose,
  title = DEFAULT_TITLE,
  subtitle = DEFAULT_SUBTITLE
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const normalizedUri = useMemo(() => {
    if (!uri) {
      return null;
    }
    const trimmed = uri.trim();
    return trimmed.length > 0 ? trimmed : null;
  }, [uri]);

  useEffect(() => {
    setCopyFeedback(null);
  }, [visible, normalizedUri]);

  const qrMatrix = useMemo<QrMatrix | null>(() => {
    if (!normalizedUri) {
      return null;
    }
    try {
      return generateQrMatrix(normalizedUri);
    } catch {
      return null;
    }
  }, [normalizedUri]);

  if (!visible || !normalizedUri) {
    return null;
  }

  const cellSize = qrMatrix ? Math.max(2, Math.floor(220 / qrMatrix.size)) : 4;

  const handleCopyUri = async (): Promise<void> => {
    const copied = await copyWalletAddressToClipboard(normalizedUri);
    setCopyFeedback(
      copied
        ? "Pairing URI copied!"
        : "Unable to copy automatically — select the URI above."
    );
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop} testID="wc-qr-modal">
        <View style={styles.modalContainer}>
          <Text style={styles.tag}>WALLETCONNECT V2</Text>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>

          {/* Always wrap QR matrix in pure #FFFFFF quiet zone in BOTH Light and Dark modes */}
          {qrMatrix ? (
            <View style={styles.qrWrapper}>
              <View style={styles.qrQuietZone} testID="wc-qr-matrix">
                {qrMatrix.modules.map((row, rIdx) => (
                  <View key={rIdx} style={styles.qrRow}>
                    {row.map((isDark, cIdx) => (
                      <View
                        key={cIdx}
                        style={[
                          styles.qrCell,
                          { width: cellSize, height: cellSize },
                          isDark ? styles.qrDark : styles.qrLight
                        ]}
                      />
                    ))}
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.uriCard}>
            <Text style={styles.uriLabel}>Pairing URI</Text>
            <Text
              testID="wc-pairing-uri-text"
              selectable
              style={styles.uriText}
              numberOfLines={3}
              ellipsizeMode="middle"
            >
              {normalizedUri}
            </Text>
          </View>

          <Pressable
            testID="wc-copy-uri-button"
            accessibilityRole="button"
            accessibilityLabel="Copy Pairing URI"
            style={({ pressed }) => [
              styles.copyBtn,
              pressed ? styles.btnPressed : null
            ]}
            onPress={() => {
              void handleCopyUri();
            }}
          >
            <AppIcon name="copy" size={14} color={theme.colors.accentText} />
            <Text style={styles.copyBtnText}>Copy Pairing URI</Text>
          </Pressable>

          {copyFeedback ? (
            <Text testID="wc-copy-feedback" style={styles.copyFeedbackText}>
              {copyFeedback}
            </Text>
          ) : null}

          <Pressable
            testID="wc-qr-close-button"
            accessibilityRole="button"
            accessibilityLabel="Cancel WalletConnect Pairing"
            style={({ pressed }) => [
              styles.closeBtn,
              pressed ? styles.btnPressed : null
            ]}
            onPress={onClose}
          >
            <Text style={styles.closeBtnText}>Cancel</Text>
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
    tag: {
      fontSize: 10,
      fontWeight: "700",
      letterSpacing: 0.8,
      color: colors.accent,
      marginBottom: 4
    },
    title: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.2,
      marginBottom: 6
    },
    subtitle: {
      fontSize: 12,
      lineHeight: 18,
      color: colors.textSecondary,
      marginBottom: 16
    },
    qrWrapper: {
      alignItems: "center",
      marginBottom: 16
    },
    qrQuietZone: {
      backgroundColor: "#FFFFFF",
      padding: 14,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: "#E5E7EB"
    },
    qrRow: {
      flexDirection: "row"
    },
    qrCell: {},
    qrDark: {
      backgroundColor: "#111827"
    },
    qrLight: {
      backgroundColor: "#FFFFFF"
    },
    uriCard: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 11,
      marginBottom: 12
    },
    uriLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.textMuted,
      textTransform: "uppercase",
      marginBottom: 3
    },
    uriText: {
      fontSize: 11,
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
      paddingVertical: 11,
      marginBottom: 8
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
      marginBottom: 8,
      textAlign: "center"
    },
    closeBtn: {
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center"
    },
    closeBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    btnPressed: {
      opacity: 0.78
    }
  });
}
