import { Address } from "@dehealth/shared";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatShortAddress } from "../services/authService";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";
import { SpotlightTargetRegistry } from "./AppWalkthroughModal";
import { BrandMark } from "./BrandMark";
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
          <BrandMark size={26} testID="header-brand-mark" />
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
              hitSlop={THEME_TOGGLE_HIT_SLOP}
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
            hitSlop={WALLET_PILL_HIT_SLOP}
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
            hitSlop={DHT_CAPSULE_HIT_SLOP}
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
            hitSlop={FATIGUE_DISMISS_HIT_SLOP}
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

const THEME_TOGGLE_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 } as const;
const WALLET_PILL_HIT_SLOP = { top: 8, bottom: 8, left: 4, right: 4 } as const;
const DHT_CAPSULE_HIT_SLOP = { top: 9, bottom: 9, left: 4, right: 6 } as const;
const FATIGUE_DISMISS_HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 10 } as const;

function createStyles(theme: ThemeTokens) {
  const { colors, radii, spacing, typography } = theme;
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
      paddingHorizontal: spacing.lg,
      paddingTop: 10,
      paddingBottom: 6,
      gap: spacing.sm
    },
    brandGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      flexShrink: 1,
      minWidth: 0
    },
    brandTitle: {
      ...typography.h3,
      ...typography.weightExtraBold,
      color: colors.textPrimary,
      letterSpacing: -0.3,
      flexShrink: 1
    },
    metricsRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      paddingHorizontal: spacing.lg,
      paddingBottom: 10,
      gap: spacing.sm
    },
    metricsPillsGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm
    },
    streakChip: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.streakSoft,
      borderWidth: 1,
      borderColor: colors.streak,
      paddingHorizontal: 9,
      paddingVertical: 4,
      minHeight: 26,
      borderRadius: radii.pill,
      gap: 4
    },
    streakChipText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11,
      lineHeight: 14,
      color: colors.streak
    },
    dhtCapsule: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accent,
      paddingVertical: 4,
      paddingHorizontal: 9,
      minHeight: 26,
      borderRadius: radii.pill,
      gap: 3
    },
    dhtBalance: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11,
      lineHeight: 14,
      color: colors.accent
    },
    rightGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      flexShrink: 0
    },
    themeToggleBtn: {
      width: 32,
      height: 32,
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
      gap: 5,
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 9,
      paddingVertical: 5,
      minHeight: 30,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border
    },
    walletCopyPillCopied: {
      borderColor: colors.success,
      backgroundColor: colors.successSoft
    },
    walletCopyAddressText: {
      ...typography.monoMedium,
      fontSize: 11,
      lineHeight: 14,
      color: colors.textPrimary
    },
    walletCopyBadgeText: {
      ...typography.caption,
      ...typography.weightBold,
      fontSize: 10,
      lineHeight: 14,
      color: colors.textMuted
    },
    walletCopyBadgeCopiedText: {
      color: colors.success
    },
    pressedOpacity: {
      opacity: 0.78
    },
    fatigueBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.warningSoft,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingHorizontal: spacing.lg,
      paddingVertical: 6,
      gap: spacing.sm
    },
    fatigueBannerLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flex: 1
    },
    fatigueBannerText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      fontSize: 11,
      lineHeight: 15,
      color: colors.warning,
      flex: 1
    },
    fatigueDismissBtn: {
      width: 24,
      height: 24,
      alignItems: "center",
      justifyContent: "center"
    }
  });
}
