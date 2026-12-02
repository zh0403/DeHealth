import { AdaptivePlanCycle, UserBiometrics } from "@dehealth/shared";
import React, { useMemo } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";

export interface WeeklySplitDaySummary {
  readonly dayNumber: number;
  readonly dayLabel: string;
  readonly date: string;
  readonly focusTitle: string;
  readonly exerciseCount: number;
  readonly exerciseSummary: string;
}

/**
 * Builds a concise 7-day workout split overview from the first week of a
 * generated 14-day `AdaptivePlanCycle`.
 */
export function buildWeeklyWorkoutSplit(
  plan: AdaptivePlanCycle
): readonly WeeklySplitDaySummary[] {
  return plan.dailyPlans.slice(0, 7).map((day) => {
    const seenCategories = new Set<string>();
    const exerciseNames: string[] = [];

    for (const exercise of day.exercises) {
      const category = exercise.category.trim();
      if (category.length > 0) {
        seenCategories.add(category);
      }
      const name = exercise.name.trim();
      if (name.length > 0) {
        exerciseNames.push(name);
      }
    }

    const focusTitle =
      seenCategories.size > 0
        ? Array.from(seenCategories).join(", ")
        : "Rest & Recovery";

    let exerciseSummary = "Active recovery & mobility";
    if (exerciseNames.length > 0 && exerciseNames.length <= 2) {
      exerciseSummary = exerciseNames.join(", ");
    } else if (exerciseNames.length > 2) {
      exerciseSummary = `${exerciseNames.slice(0, 2).join(", ")} (+${exerciseNames.length - 2} more)`;
    }

    return {
      dayNumber: day.dayNumber,
      dayLabel: `Day ${day.dayNumber}`,
      date: day.date,
      focusTitle,
      exerciseCount: day.exercises.length,
      exerciseSummary
    };
  });
}

export interface PlanPreviewModalProps {
  readonly visible: boolean;
  readonly biometrics: UserBiometrics | null;
  readonly plan: AdaptivePlanCycle | null;
  readonly isApproving?: boolean;
  readonly errorMessage?: string | null;
  readonly onApproveAndStart: (
    biometrics: UserBiometrics,
    plan: AdaptivePlanCycle
  ) => void | Promise<void>;
  readonly onAdjustGoals: () => void;
}

export const PlanPreviewModal: React.FC<PlanPreviewModalProps> = ({
  visible,
  biometrics,
  plan,
  isApproving = false,
  errorMessage = null,
  onApproveAndStart,
  onAdjustGoals
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  if (!visible || !biometrics || !plan) {
    return null;
  }

  const weeklySplit = buildWeeklyWorkoutSplit(plan);
  const totalMacroCal =
    Math.max(
      1,
      plan.targetDailyProteinGrams * 4 +
        plan.targetDailyCarbsGrams * 4 +
        plan.targetDailyFatGrams * 9
    );
  const proteinPct = Math.round(
    ((plan.targetDailyProteinGrams * 4) / totalMacroCal) * 100
  );
  const carbsPct = Math.round(
    ((plan.targetDailyCarbsGrams * 4) / totalMacroCal) * 100
  );
  const fatPct = Math.max(0, 100 - proteinPct - carbsPct);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onAdjustGoals}
    >
      <View style={styles.backdrop}>
        <View style={styles.modalContainer}>
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <Text style={styles.badgeText}>
              INITIAL 14-DAY BLUEPRINT PREVIEW
            </Text>
            <Text style={styles.title}>Your Adaptive Plan Preview</Text>

            <View style={styles.biometricsPill}>
              <Text style={styles.biometricsPillText}>
                Goal: {biometrics.goal} • {biometrics.age} yrs •{" "}
                {biometrics.weightKg} kg • {biometrics.weeklyWorkoutFrequency}{" "}
                d/wk
              </Text>
            </View>

            {/* Editorial Tabular Daily Calorie Hero */}
            <View style={styles.calorieCard}>
              <Text style={styles.sectionLabel}>Daily Calorie Target</Text>
              <Text style={styles.calorieValue}>
                {plan.targetDailyCalories} kcal/day
              </Text>

              <Text style={styles.sectionLabel}>
                Daily Macronutrient Targets
              </Text>
              {/* 3-Column Protein / Carbs / Fat Breakdown Bars */}
              <View style={styles.macrosRow}>
                <View style={styles.macroBox}>
                  <Text style={styles.macroLabel}>Protein</Text>
                  <Text style={styles.macroValue}>
                    {plan.targetDailyProteinGrams}g
                  </Text>
                  <View style={styles.macroBarTrack}>
                    <View
                      style={[
                        styles.macroBarFill,
                        {
                          width: `${Math.min(100, proteinPct)}%`,
                          backgroundColor: theme.colors.accent
                        }
                      ]}
                    />
                  </View>
                  <Text style={styles.macroPctText}>{proteinPct}%</Text>
                </View>

                <View style={styles.macroBox}>
                  <Text style={styles.macroLabel}>Carbs</Text>
                  <Text style={styles.macroValue}>
                    {plan.targetDailyCarbsGrams}g
                  </Text>
                  <View style={styles.macroBarTrack}>
                    <View
                      style={[
                        styles.macroBarFill,
                        {
                          width: `${Math.min(100, carbsPct)}%`,
                          backgroundColor: theme.colors.success
                        }
                      ]}
                    />
                  </View>
                  <Text style={styles.macroPctText}>{carbsPct}%</Text>
                </View>

                <View style={styles.macroBox}>
                  <Text style={styles.macroLabel}>Fat</Text>
                  <Text style={styles.macroValue}>
                    {plan.targetDailyFatGrams}g
                  </Text>
                  <View style={styles.macroBarTrack}>
                    <View
                      style={[
                        styles.macroBarFill,
                        {
                          width: `${Math.min(100, fatPct)}%`,
                          backgroundColor: theme.colors.streak
                        }
                      ]}
                    />
                  </View>
                  <Text style={styles.macroPctText}>{fatPct}%</Text>
                </View>
              </View>
            </View>

            {/* Weekly Workout Split (Days 1-7) */}
            <View style={styles.splitSection}>
              <Text style={styles.sectionLabel}>
                Weekly Workout Split (Days 1–7)
              </Text>
              {weeklySplit.map((day) => {
                const isRestDay = day.exerciseCount === 0;
                return (
                  <View
                    key={day.dayNumber}
                    style={[
                      styles.splitRow,
                      isRestDay ? styles.splitRowRest : null
                    ]}
                  >
                    <View style={styles.splitTopLine}>
                      <Text
                        style={[
                          styles.splitDayLabel,
                          isRestDay ? styles.splitDayLabelRest : null
                        ]}
                      >
                        {day.dayLabel}
                      </Text>
                      <Text
                        style={[
                          styles.splitFocusTitle,
                          isRestDay ? styles.splitFocusTitleRest : null
                        ]}
                      >
                        {day.focusTitle}
                      </Text>
                      <View
                        style={[
                          styles.splitCountPill,
                          isRestDay ? styles.splitCountPillRest : null
                        ]}
                      >
                        <Text
                          style={[
                            styles.splitCountBadge,
                            isRestDay ? styles.splitCountBadgeRest : null
                          ]}
                        >
                          {isRestDay
                            ? "Rest Day"
                            : `${day.exerciseCount} ${day.exerciseCount === 1 ? "exercise" : "exercises"}`}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.splitExercises}>
                      {day.exerciseSummary}
                    </Text>
                  </View>
                );
              })}
            </View>

            {errorMessage ? (
              <View style={styles.errorBanner}>
                <AppIcon
                  name="alert-circle"
                  size={15}
                  color={theme.colors.danger}
                />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            {/* Explicit Approval Actions */}
            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Approve & Start Plan"
                accessibilityState={{ disabled: isApproving }}
                testID="approve-start-plan-button"
                disabled={isApproving}
                style={({ pressed }) => [
                  styles.approveButton,
                  isApproving ? styles.buttonDisabled : null,
                  pressed ? styles.buttonPressed : null
                ]}
                onPress={() => {
                  void onApproveAndStart(biometrics, plan);
                }}
              >
                <Text style={styles.approveButtonText}>
                  {isApproving ? "Starting Plan..." : "Approve & Start Plan"}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Adjust Goals"
                accessibilityState={{ disabled: isApproving }}
                testID="adjust-goals-button"
                disabled={isApproving}
                style={({ pressed }) => [
                  styles.adjustButton,
                  isApproving ? styles.buttonDisabled : null,
                  pressed ? styles.buttonPressed : null
                ]}
                onPress={onAdjustGoals}
              >
                <Text style={styles.adjustButtonText}>Adjust Goals</Text>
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
      maxWidth: 420,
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
    badgeText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent,
      letterSpacing: 0.7,
      marginBottom: 4
    },
    title: {
      fontSize: 21,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.3,
      marginBottom: 10
    },
    biometricsPill: {
      backgroundColor: colors.accentSoft,
      borderRadius: radii.pill,
      paddingHorizontal: 12,
      paddingVertical: 6,
      marginBottom: 16,
      alignSelf: "flex-start"
    },
    biometricsPillText: {
      ...typography.tabularNums,
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent
    },
    calorieCard: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.lg,
      padding: 16,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: colors.border
    },
    sectionLabel: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.textMuted,
      letterSpacing: 0.5,
      textTransform: "uppercase",
      marginBottom: 6
    },
    calorieValue: {
      ...typography.tabularNums,
      fontSize: 28,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.5,
      marginBottom: 14
    },
    macrosRow: {
      flexDirection: "row",
      gap: 8
    },
    macroBox: {
      flex: 1,
      backgroundColor: colors.surface,
      borderRadius: radii.md,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.border
    },
    macroLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.textMuted,
      marginBottom: 2
    },
    macroValue: {
      ...typography.tabularNums,
      fontSize: 16,
      fontWeight: "800",
      color: colors.textPrimary,
      marginBottom: 6
    },
    macroBarTrack: {
      height: 5,
      borderRadius: radii.pill,
      backgroundColor: colors.surfaceMuted,
      overflow: "hidden",
      marginBottom: 4
    },
    macroBarFill: {
      height: "100%",
      borderRadius: radii.pill
    },
    macroPctText: {
      ...typography.tabularNums,
      fontSize: 10,
      fontWeight: "600",
      color: colors.textMuted
    },
    splitSection: {
      marginBottom: 16
    },
    splitRow: {
      backgroundColor: colors.surface,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 8,
      borderWidth: 1,
      borderColor: colors.border
    },
    splitRowRest: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.border
    },
    splitTopLine: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      marginBottom: 4
    },
    splitDayLabel: {
      ...typography.tabularNums,
      fontSize: 12,
      fontWeight: "800",
      color: colors.accent
    },
    splitDayLabelRest: {
      color: colors.textMuted
    },
    splitFocusTitle: {
      flex: 1,
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    splitFocusTitleRest: {
      color: colors.textSecondary,
      fontWeight: "600"
    },
    splitCountPill: {
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: radii.pill
    },
    splitCountPillRest: {
      backgroundColor: colors.surface
    },
    splitCountBadge: {
      ...typography.tabularNums,
      fontSize: 10,
      fontWeight: "700",
      color: colors.accent
    },
    splitCountBadgeRest: {
      color: colors.textMuted
    },
    splitExercises: {
      fontSize: 12,
      color: colors.textSecondary
    },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.dangerSoft,
      borderColor: colors.danger,
      borderWidth: 1,
      borderRadius: radii.md,
      padding: 10,
      marginBottom: 12
    },
    errorText: {
      color: colors.danger,
      fontSize: 12,
      fontWeight: "600",
      flex: 1
    },
    actionRow: {
      gap: 8
    },
    approveButton: {
      backgroundColor: colors.accent,
      minHeight: 48,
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
    adjustButton: {
      backgroundColor: colors.surface,
      minHeight: 44,
      paddingVertical: 11,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.borderStrong
    },
    adjustButtonText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    buttonDisabled: {
      opacity: 0.55
    },
    buttonPressed: {
      opacity: 0.78
    }
  });
}
