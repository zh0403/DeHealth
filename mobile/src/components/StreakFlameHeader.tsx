import { Address } from "@dehealth/shared";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatShortAddress } from "../services/authService";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";
import { SpotlightTargetRegistry } from "./AppWalkthroughModal";
import { copyWalletAddressToClipboard } from "./ErrorNoticeModal";

export interface StreakFlameHeaderProps {
  readonly userAddress: Address;
  readonly streakCount: number;
  readonly tokenBalanceDht: string;
  readonly isFatigueScaled: boolean;
  readonly fitnessTier?: string;
  readonly onOpenPerksDrawer?: () => void;
  readonly onCopyWalletAddress?: (address: string) => Promise<void> | void;
  readonly spotlightRegistry?: SpotlightTargetRegistry | null;
}

export const StreakFlameHeader: React.FC<StreakFlameHeaderProps> = ({
  userAddress,
  streakCount,
  tokenBalanceDht,
  isFatigueScaled,
  fitnessTier: _fitnessTier,
  onOpenPerksDrawer,
  onCopyWalletAddress,
  spotlightRegistry = null
}) => {
  const { mode, theme, toggleTheme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [isAddressCopied, setIsAddressCopied] = useState<boolean>(false);
  const [isFatigueBannerDismissed, setIsFatigueBannerDismissed] =
    useState<boolean>(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    if (isFatigueScaled) {
      setIsFatigueBannerDismissed(false);
    }
  }, [isFatigueScaled]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyWalletAddress = async (): Promise<void> => {
    const copied = await copyWalletAddressToClipboard(userAddress);
    let customCopied = false;
    if (onCopyWalletAddress) {
      try {
        await Promise.resolve(onCopyWalletAddress(userAddress));
        customCopied = true;
      } catch {
        customCopied = false;
      }
    }

    if (!isMountedRef.current) {
      return;
    }

    if (copied || customCopied) {
      setIsAddressCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setIsAddressCopied(false);
        }
        copyTimerRef.current = null;
      }, 2500);
    } else {
      setIsAddressCopied(false);
    }
  };

  return (
    <View style={styles.headerWrapper}>
      {/* Row 1: Brand Identity + Theme Toggle & 1-Tap Copyable Wallet Pill */}
      <View testID="header-primary-row" style={styles.topRow}>
        <View style={styles.brandGroup}>
          <View style={styles.brandMark}>
            <AppIcon name="activity" size={14} color={theme.colors.accent} />
          </View>
          <Text style={styles.brandTitle} numberOfLines={1}>
            DeHealth
          </Text>
        </View>

        <View style={styles.rightGroup}>
          <View
            collapsable={false}
            ref={spotlightRegistry?.registerTarget("theme-toggle")}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                mode === "light" ? "Switch to Dark Mode" : "Switch to Light Mode"
              }
              testID="theme-toggle-btn"
              style={({ pressed }) => [
                styles.themeToggleBtn,
                pressed ? styles.pressedOpacity : null
              ]}
              onPress={toggleTheme}
            >
              <AppIcon
                name={mode === "light" ? "moon" : "sun"}
                size={14}
                color={theme.colors.textSecondary}
              />
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy Wallet Address"
            testID="header-wallet-copy-pill"
            style={({ pressed }) => [
              styles.walletCopyPill,
              isAddressCopied ? styles.walletCopyPillCopied : null,
              pressed ? styles.pressedOpacity : null
            ]}
            onPress={() => {
              void handleCopyWalletAddress();
            }}
          >
            {!isAddressCopied ? (
              <AppIcon name="copy" size={11} color={theme.colors.textMuted} />
            ) : null}
            <Text style={styles.walletCopyAddressText} numberOfLines={1}>
              {formatShortAddress(userAddress)}
            </Text>
            <Text
              style={[
                styles.walletCopyBadgeText,
                isAddressCopied ? styles.walletCopyBadgeCopiedText : null
              ]}
              numberOfLines={1}
            >
              {isAddressCopied ? "Copied ✓" : "Copy"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Row 2: Live Streak & $DHT Readout Strip (never collides on 360px screens) */}
      <View testID="header-metrics-row" style={styles.metricsRow}>
        <View
          collapsable={false}
          ref={spotlightRegistry?.registerTarget("header-metrics")}
          style={styles.metricsPillsGroup}
        >
          <View
            style={styles.streakChip}
            accessibilityLabel={`${streakCount} day active streak`}
          >
            <AppIcon name="zap" size={12} color={theme.colors.streak} />
            <Text style={styles.streakChipText}>{streakCount}d</Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Reward Perks Drawer"
            style={({ pressed }) => [
              styles.dhtCapsule,
              pressed ? styles.pressedOpacity : null
            ]}
            onPress={onOpenPerksDrawer}
          >
            <Text style={styles.dhtBalance} numberOfLines={1}>
              {tokenBalanceDht} DHT
            </Text>
            <AppIcon
              name="chevron-right"
              size={12}
              color={theme.colors.accent}
            />
          </Pressable>
        </View>
      </View>

      {/* Slim Contextual Adaptive Fatigue Banner (only when active) */}
      {isFatigueScaled && !isFatigueBannerDismissed ? (
        <View style={styles.fatigueBanner}>
          <View style={styles.fatigueBannerLeft}>
            <AppIcon name="shield" size={13} color={theme.colors.warning} />
            <Text style={styles.fatigueBannerText} numberOfLines={1}>
              Adaptive Fatigue Guard active — recovery scaling applied
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss Fatigue Guard Notice"
            style={({ pressed }) => [
              styles.fatigueDismissBtn,
              pressed ? styles.pressedOpacity : null
            ]}
            onPress={() => {
              setIsFatigueBannerDismissed(true);
            }}
          >
            <AppIcon name="x" size={13} color={theme.colors.warning} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, typography } = theme;
  return StyleSheet.create({
    headerWrapper: {
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border
    },
    topRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      paddingTop: 10,
      paddingBottom: 6,
      gap: 8
    },
    brandGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexShrink: 1,
      minWidth: 0
    },
    brandMark: {
      width: 24,
      height: 24,
      borderRadius: radii.sm,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center"
    },
    brandTitle: {
      fontSize: 15,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.3,
      flexShrink: 1
    },
    metricsRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      paddingHorizontal: 12,
      paddingBottom: 8,
      gap: 6
    },
    metricsPillsGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6
    },
    streakChip: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.streakSoft,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: radii.pill,
      gap: 3
    },
    streakChipText: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.streak
    },
    dhtCapsule: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.accentSoft,
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderRadius: radii.pill,
      gap: 2
    },
    dhtBalance: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent
    },
    rightGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexShrink: 0
    },
    themeToggleBtn: {
      width: 30,
      height: 30,
      borderRadius: radii.pill,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center"
    },
    walletCopyPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border
    },
    walletCopyPillCopied: {
      borderColor: colors.success,
      backgroundColor: colors.successSoft
    },
    walletCopyAddressText: {
      fontSize: 10,
      fontFamily: "monospace",
      fontWeight: "700",
      color: colors.textPrimary
    },
    walletCopyBadgeText: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.textMuted
    },
    walletCopyBadgeCopiedText: {
      color: colors.success
    },
    pressedOpacity: {
      opacity: 0.72
    },
    fatigueBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.warningSoft,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingHorizontal: 14,
      paddingVertical: 6,
      gap: 8
    },
    fatigueBannerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flex: 1
    },
    fatigueBannerText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.warning,
      flex: 1
    },
    fatigueDismissBtn: {
      padding: 4
    }
  });
}
