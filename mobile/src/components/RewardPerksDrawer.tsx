import React, { useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon, AppIconName } from "./AppIcon";

export interface PerkItem {
  readonly id: string;
  readonly title: string;
  readonly costDht: number;
  readonly category: string;
  readonly description: string;
  readonly icon: string;
  readonly codePrefix: string;
}

export const PERK_CATALOG: readonly PerkItem[] = [
  {
    id: "gym-pass",
    title: "Gym Pass Discount",
    costDht: 50,
    category: "Fitness Utility",
    description: "1-Day VIP Pass at Partner Gyms & Fitness Centers",
    icon: "🏋️",
    codePrefix: "GYM-VIP"
  },
  {
    id: "supplement-voucher",
    title: "Supplement Voucher",
    costDht: 25,
    category: "Nutrition",
    description: "$15 Off Whey, Creatine & Electrolyte Packs",
    icon: "🥤",
    codePrefix: "SUPP-VCH"
  },
  {
    id: "l2-wallet-export",
    title: "External L2 Wallet Export",
    costDht: 100,
    category: "Web3 Bridge",
    description: "Bridge $DHT to Arbitrum Sepolia On-Chain Vault",
    icon: "🌐",
    codePrefix: "ARB-L2"
  }
];

function getPerkIconName(perkId: string): AppIconName {
  if (perkId === "gym-pass") return "activity";
  if (perkId === "supplement-voucher") return "gift";
  return "globe";
}

export interface RewardPerksDrawerProps {
  readonly visible: boolean;
  readonly tokenBalanceDht: string;
  readonly onClose: () => void;
  readonly onRedeemPerk: (costDht: number, perkTitle: string) => boolean;
}

export const RewardPerksDrawer: React.FC<RewardPerksDrawerProps> = ({
  visible,
  tokenBalanceDht,
  onClose,
  onRedeemPerk
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [redeemedCode, setRedeemedCode] = useState<string | null>(null);

  const numericBalance = Number.parseFloat(tokenBalanceDht);

  const handleRedeem = (perk: PerkItem) => {
    if (numericBalance < perk.costDht) {
      setFeedbackMessage(
        `Insufficient $DHT. You need ${perk.costDht} DHT (Current: ${tokenBalanceDht} DHT).`
      );
      setRedeemedCode(null);
      return;
    }

    const success = onRedeemPerk(perk.costDht, perk.title);
    if (success) {
      const randomSuffix = Math.random()
        .toString(36)
        .substring(2, 8)
        .toUpperCase();
      const code = `${perk.codePrefix}-${randomSuffix}`;
      setRedeemedCode(code);
      setFeedbackMessage(`Successfully redeemed ${perk.title}!`);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.drawerCard}>
          {/* Header */}
          <View style={styles.drawerHeader}>
            <View style={styles.drawerTitleCol}>
              <Text style={styles.drawerTitle}>Reward Perks Vault</Text>
              <Text style={styles.drawerSubtitle}>
                Redeem verified on-chain $DHT for real-world utilities
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close Perks Drawer"
              style={styles.closeButton}
              onPress={onClose}
            >
              <AppIcon name="x" size={16} color={theme.colors.textSecondary} />
            </Pressable>
          </View>

          {/* Balance Bar */}
          <View style={styles.balanceBar}>
            <Text style={styles.balanceLabel}>Available Balance</Text>
            <View style={styles.balancePill}>
              <AppIcon name="award" size={13} color={theme.colors.accent} />
              <Text style={styles.balanceValue}>{tokenBalanceDht} DHT</Text>
            </View>
          </View>

          {/* Feedback Message */}
          {feedbackMessage ? (
            <View style={redeemedCode ? styles.successBox : styles.alertBox}>
              <Text
                style={redeemedCode ? styles.successText : styles.alertText}
              >
                {feedbackMessage}
              </Text>
              {redeemedCode ? (
                <Text style={styles.voucherCode}>Code: {redeemedCode}</Text>
              ) : null}
            </View>
          ) : null}

          {/* Perks Catalog */}
          <ScrollView
            style={styles.perksList}
            contentContainerStyle={styles.perksListContent}
          >
            {PERK_CATALOG.map((perk) => {
              const canAfford = numericBalance >= perk.costDht;
              return (
                <View key={perk.id} style={styles.perkCard}>
                  <View style={styles.perkHeader}>
                    <View style={styles.perkIconBadge}>
                      <AppIcon
                        name={getPerkIconName(perk.id)}
                        size={17}
                        color={theme.colors.accent}
                      />
                    </View>
                    <View style={styles.perkInfo}>
                      <Text style={styles.perkCategory}>{perk.category}</Text>
                      <Text style={styles.perkTitle}>{perk.title}</Text>
                    </View>
                    <View style={styles.costBadge}>
                      <Text style={styles.costText}>{perk.costDht} DHT</Text>
                    </View>
                  </View>

                  <Text style={styles.perkDescription}>{perk.description}</Text>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Redeem ${perk.title}`}
                    style={({ pressed }) => [
                      styles.redeemButton,
                      canAfford
                        ? styles.redeemButtonAffordable
                        : styles.redeemButtonDisabled,
                      pressed && canAfford ? styles.buttonPressed : null
                    ]}
                    onPress={() => handleRedeem(perk)}
                  >
                    <Text
                      style={[
                        styles.redeemButtonText,
                        canAfford
                          ? styles.redeemTextAffordable
                          : styles.redeemTextDisabled
                      ]}
                    >
                      {canAfford
                        ? `Redeem for ${perk.costDht} DHT`
                        : `Need ${(perk.costDht - numericBalance).toFixed(1)} More DHT`}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows, typography } = theme;
  return StyleSheet.create({
    modalOverlay: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: "flex-end",
      alignItems: "center"
    },
    drawerCard: {
      width: "100%",
      maxWidth: 420,
      maxHeight: "85%",
      backgroundColor: colors.surface,
      borderTopLeftRadius: radii.xl,
      borderTopRightRadius: radii.xl,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 20,
      ...shadows.modal
    },
    drawerHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      marginBottom: 16,
      gap: 10
    },
    drawerTitleCol: {
      flex: 1
    },
    drawerTitle: {
      fontSize: 19,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.3
    },
    drawerSubtitle: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 2
    },
    closeButton: {
      backgroundColor: colors.surfaceMuted,
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center"
    },
    balanceBar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 14,
      paddingVertical: 11,
      borderRadius: radii.md,
      marginBottom: 14
    },
    balanceLabel: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.textSecondary
    },
    balancePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    balanceValue: {
      ...typography.tabularNums,
      fontSize: 13,
      fontWeight: "700",
      color: colors.accent
    },
    successBox: {
      backgroundColor: colors.successSoft,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 12
    },
    successText: {
      color: colors.success,
      fontSize: 12,
      fontWeight: "700"
    },
    voucherCode: {
      color: colors.textPrimary,
      fontSize: 13,
      fontWeight: "800",
      fontFamily: "monospace",
      marginTop: 4
    },
    alertBox: {
      backgroundColor: colors.warningSoft,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 12
    },
    alertText: {
      color: colors.warning,
      fontSize: 12,
      fontWeight: "600"
    },
    perksList: {
      maxHeight: 380
    },
    perksListContent: {
      paddingBottom: 20,
      gap: 12
    },
    perkCard: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.lg,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border
    },
    perkHeader: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 8
    },
    perkIconBadge: {
      width: 36,
      height: 36,
      borderRadius: radii.md,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 10
    },
    perkInfo: {
      flex: 1
    },
    perkCategory: {
      fontSize: 10,
      color: colors.textMuted,
      textTransform: "uppercase",
      fontWeight: "700",
      letterSpacing: 0.4
    },
    perkTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.textPrimary
    },
    costBadge: {
      backgroundColor: colors.surface,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.border
    },
    costText: {
      ...typography.tabularNums,
      color: colors.accent,
      fontSize: 11,
      fontWeight: "700"
    },
    perkDescription: {
      fontSize: 12,
      color: colors.textSecondary,
      marginBottom: 12,
      lineHeight: 17
    },
    redeemButton: {
      minHeight: 42,
      paddingVertical: 10,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center"
    },
    redeemButtonAffordable: {
      backgroundColor: colors.accent
    },
    redeemButtonDisabled: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border
    },
    buttonPressed: {
      opacity: 0.8
    },
    redeemButtonText: {
      fontSize: 13,
      fontWeight: "700"
    },
    redeemTextAffordable: {
      color: colors.accentText
    },
    redeemTextDisabled: {
      color: colors.textMuted
    }
  });
}
