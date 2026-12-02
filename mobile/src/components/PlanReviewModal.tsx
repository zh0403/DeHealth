import {
  AdaptivePlanCycle,
  AdaptivePlanCycleSchema,
  DailyPlan,
  DailyPlanSchema,
  ProposedPlanReview,
  ProposedPlanReviewSchema
} from "@dehealth/shared";
import React, { useMemo } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { createDefaultExercises } from "../services/adaptivePlanEngine";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";

export const BI_WEEKLY_DURATION_MS = 14 * 24 * 60 * 60 * 1000; // 14 days in ms

/**
 * Determines whether a 14-day bi-weekly check-in / plan review is due.
 * Returns true if >= 14 days have elapsed since `cycleStartDateMs` OR
 * since `lastWeighInTimestampMs` (when provided).
 */
export function isBiWeeklyReviewDue(
  cycleStartDateMs: number,
  lastWeighInTimestampMs: number | null = null,
  currentTimestampMs: number = Date.now()
): boolean {
  if (currentTimestampMs - cycleStartDateMs >= BI_WEEKLY_DURATION_MS) {
    return true;
  }
  if (
    lastWeighInTimestampMs !== null &&
    currentTimestampMs - lastWeighInTimestampMs >= BI_WEEKLY_DURATION_MS
  ) {
    return true;
  }
  return false;
}

/**
 * Applies an approved `ProposedPlanReview` to generate the next 14-day `AdaptivePlanCycle`
 * with updated daily calorie and macronutrient targets.
 */
export function applyApprovedPlanReview(
  currentCycle: AdaptivePlanCycle,
  review: ProposedPlanReview,
  nextStartDateMs: number = Date.now()
): {
  readonly approvedReview: ProposedPlanReview;
  readonly completedPreviousCycle: AdaptivePlanCycle;
  readonly nextCycle: AdaptivePlanCycle;
} {
  const validatedReview = ProposedPlanReviewSchema.parse({
    ...review,
    status: "approved"
  });

  const completedPreviousCycle = AdaptivePlanCycleSchema.parse({
    ...currentCycle,
    status: "reviewed"
  });

  const nextCycleNumber = currentCycle.cycleNumber + 1;
  const oneDayMs = 24 * 60 * 60 * 1000;
  const updatedBiometrics = {
    ...currentCycle.baselineBiometrics,
    weightKg: validatedReview.currentWeightKg,
    updatedAtMs: nextStartDateMs
  };

  const dailyPlans: DailyPlan[] = [];
  for (let day = 1; day <= 14; day += 1) {
    const dayDateMs = nextStartDateMs + (day - 1) * oneDayMs;
    const dateStr = new Date(dayDateMs).toISOString().split("T")[0]!;
    const exercises = createDefaultExercises(day, false);

    dailyPlans.push(
      DailyPlanSchema.parse({
        dayNumber: day,
        date: dateStr,
        targetCaloriesKcal: validatedReview.proposedDailyCalories,
        targetProteinGrams: validatedReview.proposedMacroSplit.proteinGrams,
        targetCarbsGrams: validatedReview.proposedMacroSplit.carbsGrams,
        targetFatGrams: validatedReview.proposedMacroSplit.fatGrams,
        loggedCaloriesKcal: 0,
        loggedProteinGrams: 0,
        loggedCarbsGrams: 0,
        loggedFatGrams: 0,
        exercises,
        isFatigueScaled: false,
        completed: false
      })
    );
  }

  const nextCycle = AdaptivePlanCycleSchema.parse({
    id: `cycle_${nextCycleNumber}_${nextStartDateMs}`,
    cycleNumber: nextCycleNumber,
    startDateMs: nextStartDateMs,
    endDateMs: nextStartDateMs + BI_WEEKLY_DURATION_MS,
    goal: currentCycle.goal,
    baselineBiometrics: updatedBiometrics,
    targetDailyCalories: validatedReview.proposedDailyCalories,
    targetDailyProteinGrams: validatedReview.proposedMacroSplit.proteinGrams,
    targetDailyCarbsGrams: validatedReview.proposedMacroSplit.carbsGrams,
    targetDailyFatGrams: validatedReview.proposedMacroSplit.fatGrams,
    dailyPlans,
    status: "active"
  });

  return {
    approvedReview: validatedReview,
    completedPreviousCycle,
    nextCycle
  };
}

/**
 * Marks a `ProposedPlanReview` as rejected ("Keep Current Plan") and starts a fresh
 * 14-day cycle preserving the current calorie and macronutrient targets.
 *
 * The finished cycle is closed as "completed" (not "reviewed", which is reserved
 * for an approved adaptation) and returned so the caller can archive it.
 * `preservedCycle` is the NEW active cycle; without it the review would remain
 * due indefinitely.
 */
export function keepCurrentPlanOnReview(
  currentCycle: AdaptivePlanCycle,
  review: ProposedPlanReview,
  nextStartDateMs: number = Date.now()
): {
  readonly rejectedReview: ProposedPlanReview;
  readonly completedPreviousCycle: AdaptivePlanCycle;
  readonly preservedCycle: AdaptivePlanCycle;
} {
  const rejectedReview = ProposedPlanReviewSchema.parse({
    ...review,
    status: "rejected"
  });

  // Hold targets constant by "approving" a review that proposes the current ones.
  const heldReview: ProposedPlanReview = {
    ...review,
    proposedDailyCalories: currentCycle.targetDailyCalories,
    calorieAdjustment: 0,
    proposedMacroSplit: {
      proteinGrams: currentCycle.targetDailyProteinGrams,
      carbsGrams: currentCycle.targetDailyCarbsGrams,
      fatGrams: currentCycle.targetDailyFatGrams
    }
  };
  const { nextCycle } = applyApprovedPlanReview(currentCycle, heldReview, nextStartDateMs);

  return {
    rejectedReview,
    completedPreviousCycle: AdaptivePlanCycleSchema.parse({
      ...currentCycle,
      status: "completed"
    }),
    preservedCycle: nextCycle
  };
}

export interface PlanReviewModalProps {
  readonly visible: boolean;
  readonly review: ProposedPlanReview | null;
  readonly onApproveNewPlan: (review: ProposedPlanReview) => void;
  readonly onKeepCurrentPlan: (review: ProposedPlanReview) => void;
  readonly onClose: () => void;
}

export const PlanReviewModal: React.FC<PlanReviewModalProps> = ({
  visible,
  review,
  onApproveNewPlan,
  onKeepCurrentPlan,
  onClose
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  if (!review) {
    return null;
  }

  const deltaSign = review.weightChangeKg > 0 ? "+" : "";
  const calSign = review.calorieAdjustment > 0 ? "+" : "";

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.modalContainer}>
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <View style={styles.headerRow}>
              <View style={styles.headerTextCol}>
                <Text style={styles.badgeText}>14-DAY PHYSIOLOGY AUDIT</Text>
                <Text style={styles.title}>Bi-Weekly Plan Review</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close Plan Review"
                style={styles.closeIconBtn}
                onPress={onClose}
              >
                <AppIcon name="x" size={16} color={theme.colors.textSecondary} />
              </Pressable>
            </View>

            {/* Telemetry & Weight Trend Summary */}
            <View style={styles.summaryRow}>
              <View style={styles.summaryStatBox}>
                <Text style={styles.summaryStatLabel}>Weight Delta</Text>
                <Text style={styles.summaryStatValue}>
                  {deltaSign}
                  {review.weightChangeKg.toFixed(2)} kg
                </Text>
                <Text style={styles.summaryStatSub}>
                  {review.startingWeightKg} → {review.currentWeightKg} kg
                </Text>
              </View>

              <View style={styles.summaryStatBox}>
                <Text style={styles.summaryStatLabel}>7d Rolling Avg</Text>
                <Text style={styles.summaryStatValue}>
                  {review.rollingAverageWeightKg.toFixed(1)} kg
                </Text>
                <Text style={styles.summaryStatSub}>Smoothed Trend</Text>
              </View>

              <View style={styles.summaryStatBox}>
                <Text style={styles.summaryStatLabel}>Adherence</Text>
                <Text style={styles.summaryStatValue}>
                  {Math.round(review.adherencePct)}%
                </Text>
                <Text style={styles.summaryStatSub}>14-Day Cycle</Text>
              </View>
            </View>

            {/* Side-by-Side Comparison: Current vs Proposed */}
            <Text style={styles.sectionLabel}>
              SIDE-BY-SIDE TARGET COMPARISON
            </Text>
            <View style={styles.comparisonGrid}>
              <View style={styles.comparisonColumn}>
                <Text style={styles.columnHeader}>Current Plan</Text>
                <Text style={styles.calorieBig}>
                  {review.currentDailyCalories} kcal
                </Text>
                <View style={styles.macroLine}>
                  <Text style={styles.macroName}>Protein</Text>
                  <Text style={styles.macroVal}>
                    {review.currentMacroSplit.proteinGrams}g
                  </Text>
                </View>
                <View style={styles.macroLine}>
                  <Text style={styles.macroName}>Carbs</Text>
                  <Text style={styles.macroVal}>
                    {review.currentMacroSplit.carbsGrams}g
                  </Text>
                </View>
                <View style={styles.macroLine}>
                  <Text style={styles.macroName}>Fat</Text>
                  <Text style={styles.macroVal}>
                    {review.currentMacroSplit.fatGrams}g
                  </Text>
                </View>
              </View>

              <View
                style={[styles.comparisonColumn, styles.comparisonColumnProposed]}
              >
                <Text style={styles.columnHeaderProposed}>
                  Proposed ({calSign}
                  {review.calorieAdjustment} kcal)
                </Text>
                <Text style={styles.calorieBigProposed}>
                  {review.proposedDailyCalories} kcal
                </Text>
                <View style={styles.macroLine}>
                  <Text style={styles.macroName}>Protein</Text>
                  <Text style={styles.macroValProposed}>
                    {review.proposedMacroSplit.proteinGrams}g
                  </Text>
                </View>
                <View style={styles.macroLine}>
                  <Text style={styles.macroName}>Carbs</Text>
                  <Text style={styles.macroValProposed}>
                    {review.proposedMacroSplit.carbsGrams}g
                  </Text>
                </View>
                <View style={styles.macroLine}>
                  <Text style={styles.macroName}>Fat</Text>
                  <Text style={styles.macroValProposed}>
                    {review.proposedMacroSplit.fatGrams}g
                  </Text>
                </View>
              </View>
            </View>

            {/* Deterministic Rationale Box */}
            <View style={styles.rationaleBox}>
              <View style={styles.rationaleTitleRow}>
                <AppIcon name="zap" size={13} color={theme.colors.accent} />
                <Text style={styles.rationaleTitle}>
                  Deterministic Engine Rationale
                </Text>
              </View>
              <Text style={styles.rationaleBody}>{review.rationale}</Text>
            </View>

            {/* User Approval Actions */}
            <View style={styles.actionRow}>
              <Pressable
                style={styles.approveButton}
                onPress={() => {
                  onApproveNewPlan(review);
                }}
              >
                <Text style={styles.approveButtonText}>
                  ✓ Approve New Plan
                </Text>
              </Pressable>

              <Pressable
                style={styles.keepButton}
                onPress={() => {
                  onKeepCurrentPlan(review);
                }}
              >
                <Text style={styles.keepButtonText}>Keep Current Plan</Text>
              </Pressable>
            </View>
          </ScrollView>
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
      padding: 16
    },
    modalContainer: {
      width: "100%",
      maxWidth: 400,
      maxHeight: "90%",
      backgroundColor: colors.surface,
      borderRadius: radii.xl,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
      ...shadows.modal
    },
    scrollContent: {
      padding: 20
    },
    headerRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      marginBottom: 14,
      gap: 10
    },
    headerTextCol: {
      flex: 1
    },
    badgeText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent,
      letterSpacing: 0.7,
      marginBottom: 2
    },
    title: {
      fontSize: 20,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.3
    },
    closeIconBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center"
    },
    summaryRow: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 16
    },
    summaryStatBox: {
      flex: 1,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 10,
      alignItems: "center"
    },
    summaryStatLabel: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.textMuted,
      marginBottom: 2
    },
    summaryStatValue: {
      ...typography.tabularNums,
      fontSize: 15,
      fontWeight: "800",
      color: colors.textPrimary
    },
    summaryStatSub: {
      ...typography.tabularNums,
      fontSize: 10,
      color: colors.textSecondary,
      marginTop: 2
    },
    sectionLabel: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.textMuted,
      letterSpacing: 0.5,
      marginBottom: 8
    },
    comparisonGrid: {
      flexDirection: "row",
      gap: 10,
      marginBottom: 14
    },
    comparisonColumn: {
      flex: 1,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border
    },
    comparisonColumnProposed: {
      borderColor: colors.accent,
      backgroundColor: colors.accentSoft
    },
    columnHeader: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.textSecondary,
      marginBottom: 4
    },
    columnHeaderProposed: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent,
      marginBottom: 4
    },
    calorieBig: {
      ...typography.tabularNums,
      fontSize: 18,
      fontWeight: "800",
      color: colors.textPrimary,
      marginBottom: 10
    },
    calorieBigProposed: {
      ...typography.tabularNums,
      fontSize: 18,
      fontWeight: "800",
      color: colors.accent,
      marginBottom: 10
    },
    macroLine: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 3
    },
    macroName: {
      fontSize: 12,
      color: colors.textSecondary
    },
    macroVal: {
      ...typography.tabularNums,
      fontSize: 12,
      fontWeight: "700",
      color: colors.textPrimary
    },
    macroValProposed: {
      ...typography.tabularNums,
      fontSize: 12,
      fontWeight: "800",
      color: colors.accent
    },
    rationaleBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 16,
      borderLeftWidth: 3,
      borderLeftColor: colors.accent
    },
    rationaleTitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      marginBottom: 4
    },
    rationaleTitle: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent
    },
    rationaleBody: {
      fontSize: 12,
      color: colors.textSecondary,
      lineHeight: 18
    },
    actionRow: {
      gap: 8
    },
    approveButton: {
      backgroundColor: colors.accent,
      minHeight: 46,
      paddingVertical: 13,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center"
    },
    approveButtonText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.accentText
    },
    keepButton: {
      backgroundColor: colors.surface,
      minHeight: 44,
      paddingVertical: 11,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.borderStrong
    },
    keepButtonText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    }
  });
}

