import {
  ActivityLevel,
  AdaptivePlanCycle,
  DEFAULT_BASELINE_BIOMETRICS,
  FitnessGoal,
  GenderType,
  UserBiometrics,
  UserBiometricsSchema
} from "@dehealth/shared";
import React, { useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { AppIcon, AppIconName } from "../components/AppIcon";
import { PlanPreviewModal } from "../components/PlanPreviewModal";
import {
  calculateBmr,
  calculateMacroSplit,
  calculateTargetCalories,
  calculateTdee,
  generate14DayPlan
} from "../services/adaptivePlanEngine";
import {
  saveActivePlanCycle,
  saveUserBiometrics
} from "../storage/adaptiveStorage";
import { ThemeTokens, useTheme } from "../theme";

export type WizardStep = 1 | 2 | 3;

export interface OnboardingFormInputs {
  goal: FitnessGoal;
  gender: GenderType;
  ageStr: string;
  weightStr: string;
  heightStr: string;
  bodyFatStr?: string;
  weeklyWorkoutFrequency: number;
}

export interface ValidationResult {
  isValid: boolean;
  error: string | null;
  biometrics?: UserBiometrics;
}

const GENDER_OPTIONS: readonly GenderType[] = ["male", "female", "other"];
const FREQUENCY_OPTIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

interface GoalCardSpec {
  readonly id: FitnessGoal;
  readonly icon: AppIconName;
  readonly title: string;
  readonly tag: string;
  readonly description: string;
}

const GOAL_CARDS: readonly GoalCardSpec[] = [
  {
    id: "cut",
    icon: "zap",
    title: "Fat Loss / Cut",
    tag: "-500 kcal/day",
    description:
      "Structured caloric deficit with elevated protein to support fat loss while preserving lean muscle."
  },
  {
    id: "maintain",
    icon: "sliders",
    title: "Maintenance",
    tag: "Balanced TDEE",
    description:
      "Caloric equilibrium with balanced macronutrients to sustain current weight and athletic conditioning."
  },
  {
    id: "bulk",
    icon: "trending-up",
    title: "Muscle Gain / Bulk",
    tag: "+350 kcal/day",
    description:
      "Measured caloric surplus designed for strength progression, hypertrophy, and recovery."
  }
];

/**
 * Step navigation helpers for the 3-step wizard.
 */
export function getWizardNextStep(current: WizardStep): WizardStep {
  if (current >= 3) return 3;
  return (current + 1) as WizardStep;
}

export function getWizardPrevStep(current: WizardStep): WizardStep {
  if (current <= 1) return 1;
  return (current - 1) as WizardStep;
}

/**
 * Validates onboarding form inputs against physiology domain boundaries.
 */
export function validateOnboardingInputs(
  inputs: Partial<OnboardingFormInputs>
): ValidationResult {
  const ageStr = inputs.ageStr?.trim() ?? "";
  const weightStr = inputs.weightStr?.trim() ?? "";
  const heightStr = inputs.heightStr?.trim() ?? "";

  const age = Number(ageStr);
  const weightKg = Number(weightStr);
  const heightCm = Number(heightStr);

  if (
    ageStr === "" ||
    weightStr === "" ||
    heightStr === "" ||
    Number.isNaN(age) ||
    Number.isNaN(weightKg) ||
    Number.isNaN(heightCm)
  ) {
    return {
      isValid: false,
      error: "Please enter valid numbers for age, weight, and height."
    };
  }

  if (!Number.isInteger(age) || age < 13 || age > 120) {
    return {
      isValid: false,
      error: "Age must be between 13 and 120 years."
    };
  }

  if (weightKg < 30 || weightKg > 300) {
    return {
      isValid: false,
      error: "Weight must be between 30 and 300 kg."
    };
  }

  if (heightCm < 100 || heightCm > 250) {
    return {
      isValid: false,
      error: "Height must be between 100 and 250 cm."
    };
  }

  let bodyFatPct: number | undefined;
  if (inputs.bodyFatStr !== undefined && inputs.bodyFatStr.trim() !== "") {
    const parsedBf = Number(inputs.bodyFatStr.trim());
    if (Number.isNaN(parsedBf) || parsedBf < 2 || parsedBf > 75) {
      return {
        isValid: false,
        error: "Body fat % must be between 2% and 75%."
      };
    }
    bodyFatPct = parsedBf;
  }

  const weeklyWorkoutFrequency = inputs.weeklyWorkoutFrequency ?? 3;
  if (
    !Number.isInteger(weeklyWorkoutFrequency) ||
    weeklyWorkoutFrequency < 1 ||
    weeklyWorkoutFrequency > 7
  ) {
    return {
      isValid: false,
      error: "Workout frequency must be between 1 and 7 days per week."
    };
  }

  const activityLevel: ActivityLevel =
    weeklyWorkoutFrequency <= 2
      ? "light"
      : weeklyWorkoutFrequency <= 4
        ? "moderate"
        : weeklyWorkoutFrequency <= 6
          ? "heavy"
          : "very_active";

  const goal: FitnessGoal = inputs.goal ?? "maintain";
  const gender: GenderType = inputs.gender ?? "male";

  const candidate = {
    age,
    gender,
    weightKg,
    heightCm,
    bodyFatPct,
    weeklyWorkoutFrequency,
    goal,
    activityLevel,
    updatedAtMs: Date.now()
  };

  const parsed = UserBiometricsSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      isValid: false,
      error: parsed.error.issues[0]?.message ?? "Invalid biometrics data."
    };
  }

  return {
    isValid: true,
    error: null,
    biometrics: parsed.data
  };
}

export interface OnboardingWizardScreenProps {
  readonly onOnboardingComplete: (
    biometrics: UserBiometrics,
    plan: AdaptivePlanCycle
  ) => void | Promise<void>;
  readonly initialBiometrics?: UserBiometrics | null;
  readonly onError?: (error: unknown) => void;
  readonly onSignOut?: () => void | Promise<void>;
  /** Optional storage injection for testing and isolation */
  readonly storage?: {
    readonly saveUserBiometrics: (biometrics: UserBiometrics) => Promise<void>;
    readonly saveActivePlanCycle: (cycle: AdaptivePlanCycle) => Promise<void>;
  };
}

interface PendingPlanPreview {
  readonly biometrics: UserBiometrics;
  readonly plan: AdaptivePlanCycle;
}

export const OnboardingWizardScreen: React.FC<OnboardingWizardScreenProps> = ({
  onOnboardingComplete,
  initialBiometrics,
  onError,
  onSignOut,
  storage
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [currentStep, setCurrentStep] = useState<WizardStep>(1);
  const [goal, setGoal] = useState<FitnessGoal>(
    initialBiometrics?.goal ?? "maintain"
  );
  const [gender, setGender] = useState<GenderType>(
    initialBiometrics?.gender ?? "male"
  );
  const [ageStr, setAgeStr] = useState<string>(
    initialBiometrics ? String(initialBiometrics.age) : "28"
  );
  const [weightStr, setWeightStr] = useState<string>(
    initialBiometrics ? String(initialBiometrics.weightKg) : "70.0"
  );
  const [heightStr, setHeightStr] = useState<string>(
    initialBiometrics ? String(initialBiometrics.heightCm) : "175.0"
  );
  const [bodyFatStr, setBodyFatStr] = useState<string>(
    initialBiometrics?.bodyFatPct !== undefined
      ? String(initialBiometrics.bodyFatPct)
      : ""
  );
  const [weeklyWorkoutFrequency, setWeeklyWorkoutFrequency] = useState<number>(
    initialBiometrics?.weeklyWorkoutFrequency ?? 3
  );

  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const isSubmittingRef = useRef<boolean>(false);
  const [pendingPreview, setPendingPreview] =
    useState<PendingPlanPreview | null>(null);

  // Live physiology preview on Step 3
  const previewValues = useMemo(() => {
    const validation = validateOnboardingInputs({
      goal,
      gender,
      ageStr,
      weightStr,
      heightStr,
      bodyFatStr,
      weeklyWorkoutFrequency
    });
    const bio = validation.biometrics ?? DEFAULT_BASELINE_BIOMETRICS;
    const bmr = calculateBmr(bio);
    const tdee = calculateTdee(
      bmr,
      bio.weeklyWorkoutFrequency,
      bio.activityLevel
    );
    const calories = calculateTargetCalories(tdee, bio.goal);
    const macros = calculateMacroSplit(calories, bio.goal);
    return { bmr, tdee, calories, macros };
  }, [
    goal,
    gender,
    ageStr,
    weightStr,
    heightStr,
    bodyFatStr,
    weeklyWorkoutFrequency
  ]);

  /**
   * Validates inputs and builds an in-memory 14-day plan preview without
   * persisting to encrypted storage until the user explicitly approves.
   */
  const handleComplete = (): void => {
    if (isSubmittingRef.current || isSubmitting) {
      return;
    }

    const result = validateOnboardingInputs({
      goal,
      gender,
      ageStr,
      weightStr,
      heightStr,
      bodyFatStr,
      weeklyWorkoutFrequency
    });

    if (!result.isValid || !result.biometrics) {
      setValidationError(result.error ?? "Please check your inputs.");
      return;
    }

    setValidationError(null);
    try {
      const bio = result.biometrics;
      const plan = generate14DayPlan(bio, Date.now(), null);
      setPendingPreview({ biometrics: bio, plan });
    } catch (err: unknown) {
      setValidationError(
        err instanceof Error ? err.message : "Failed to generate adaptive plan"
      );
      onError?.(err);
    }
  };

  /**
   * Persists the approved biometrics and Cycle 1 plan and completes onboarding.
   */
  const handleApproveAndStart = async (
    bio: UserBiometrics,
    plan: AdaptivePlanCycle
  ): Promise<void> => {
    if (isSubmittingRef.current || isSubmitting) {
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setValidationError(null);
    try {
      const storageService = storage ?? {
        saveUserBiometrics,
        saveActivePlanCycle
      };
      await storageService.saveUserBiometrics(bio);
      await storageService.saveActivePlanCycle(plan);
      await onOnboardingComplete(bio, plan);
      setPendingPreview(null);
    } catch (err: unknown) {
      setValidationError(
        err instanceof Error ? err.message : "Failed to save adaptive plan"
      );
      onError?.(err);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  /**
   * Closes the plan preview modal and returns to Step 1 with all inputs intact.
   */
  const handleAdjustGoals = (): void => {
    if (isSubmittingRef.current || isSubmitting) {
      return;
    }
    setPendingPreview(null);
    setValidationError(null);
    setCurrentStep(1);
  };

  /**
   * Next step action handler with per-step validation.
   */
  const handleNext = (): void => {
    if (currentStep === 1) {
      const validation = validateOnboardingInputs({
        goal,
        gender,
        ageStr,
        weightStr,
        heightStr,
        bodyFatStr,
        weeklyWorkoutFrequency
      });
      if (!validation.isValid) {
        setValidationError(validation.error);
        return;
      }
      setValidationError(null);
      setCurrentStep(2);
      return;
    }

    if (currentStep === 2) {
      setValidationError(null);
      setCurrentStep(3);
      return;
    }

    if (currentStep === 3) {
      handleComplete();
    }
  };

  const handleBack = (): void => {
    setValidationError(null);
    setCurrentStep(getWizardPrevStep(currentStep));
  };

  return (
    <ScrollView
      testID="onboarding-wizard-screen"
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
    >
      {/* Editorial Top Bar */}
      <View style={styles.header}>
        <View style={styles.headerTextGroup}>
          <Text testID="wizard-step-indicator" style={styles.stepSubtitle}>
            Step {currentStep} of 3
          </Text>
          <Text testID="wizard-step-title" style={styles.title}>
            {currentStep === 1 && "Enter Your Biometrics"}
            {currentStep === 2 && "Select Your Fitness Goal"}
            {currentStep === 3 && "Training Schedule & Nutrition"}
          </Text>
        </View>
        {onSignOut ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Sign In"
            testID="onboarding-back-to-signin-button"
            disabled={isSubmitting}
            style={({ pressed }) => [
              styles.backToSignInBtn,
              isSubmitting ? styles.backToSignInBtnDisabled : null,
              pressed ? styles.buttonPressed : null
            ]}
            onPress={() => {
              void onSignOut();
            }}
          >
            <AppIcon
              name="arrow-left"
              size={13}
              color={theme.colors.textSecondary}
            />
            <Text style={styles.backToSignInBtnText}>Back to Sign In</Text>
          </Pressable>
        ) : null}
      </View>

      {/* Slim Horizontal 3-Step Progress Bar */}
      <View style={styles.progressBar}>
        <View
          style={[
            styles.progressSegment,
            currentStep >= 1 ? styles.progressSegmentActive : null
          ]}
        />
        <View
          style={[
            styles.progressSegment,
            currentStep >= 2 ? styles.progressSegmentActive : null
          ]}
        />
        <View
          style={[
            styles.progressSegment,
            currentStep >= 3 ? styles.progressSegmentActive : null
          ]}
        />
      </View>

      {/* Validation Error Banner */}
      {validationError ? (
        <View style={styles.errorBanner}>
          <AppIcon name="alert-circle" size={16} color={theme.colors.danger} />
          <Text testID="validation-error" style={styles.errorText}>
            {validationError}
          </Text>
        </View>
      ) : null}

      {/* Step 1: Biometrics Form */}
      {currentStep === 1 ? (
        <View testID="step-1-biometrics" style={styles.stepContainer}>
          <View style={styles.formCard}>
            <Text style={styles.sectionHeading}>Biological Parameters</Text>

            {/* Gender Selector */}
            <Text style={styles.inputLabel}>Biological Gender</Text>
            <View style={styles.pillRow}>
              {GENDER_OPTIONS.map((g) => (
                <Pressable
                  key={g}
                  testID={`gender-${g}`}
                  onPress={() => setGender(g)}
                  style={({ pressed }) => [
                    styles.pillButton,
                    gender === g ? styles.pillButtonActive : null,
                    pressed ? styles.buttonPressed : null
                  ]}
                >
                  <Text
                    style={[
                      styles.pillButtonText,
                      gender === g ? styles.pillButtonTextActive : null
                    ]}
                  >
                    {g === "male"
                      ? "Male"
                      : g === "female"
                        ? "Female"
                        : "Other"}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* Age Input */}
            <Text style={styles.inputLabel}>Age</Text>
            <View style={styles.inputFieldRow}>
              <TextInput
                testID="input-age"
                keyboardType="number-pad"
                value={ageStr}
                onChangeText={setAgeStr}
                placeholder="e.g. 28"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.textInputInline}
              />
              <View style={styles.unitPill}>
                <Text style={styles.unitPillText}>yrs</Text>
              </View>
            </View>

            {/* Weight Input */}
            <Text style={styles.inputLabel}>Weight</Text>
            <View style={styles.inputFieldRow}>
              <TextInput
                testID="input-weight"
                keyboardType="decimal-pad"
                value={weightStr}
                onChangeText={setWeightStr}
                placeholder="e.g. 70.0"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.textInputInline}
              />
              <View style={styles.unitPill}>
                <Text style={styles.unitPillText}>kg</Text>
              </View>
            </View>

            {/* Height Input */}
            <Text style={styles.inputLabel}>Height</Text>
            <View style={styles.inputFieldRow}>
              <TextInput
                testID="input-height"
                keyboardType="decimal-pad"
                value={heightStr}
                onChangeText={setHeightStr}
                placeholder="e.g. 175.0"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.textInputInline}
              />
              <View style={styles.unitPill}>
                <Text style={styles.unitPillText}>cm</Text>
              </View>
            </View>

            {/* Body Fat % (Optional) */}
            <Text style={styles.inputLabel}>Body Fat % (Optional)</Text>
            <View style={styles.inputFieldRow}>
              <TextInput
                testID="input-bodyfat"
                keyboardType="decimal-pad"
                value={bodyFatStr}
                onChangeText={setBodyFatStr}
                placeholder="e.g. 15.0"
                placeholderTextColor={theme.colors.textMuted}
                style={styles.textInputInline}
              />
              <View style={styles.unitPill}>
                <Text style={styles.unitPillText}>%</Text>
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {/* Step 2: Goal Selection */}
      {currentStep === 2 ? (
        <View testID="step-2-goals" style={styles.stepContainer}>
          <Text style={styles.sectionHeading}>What is your primary focus?</Text>

          {GOAL_CARDS.map((card) => {
            const isSelected = goal === card.id;
            return (
              <Pressable
                key={card.id}
                testID={`goal-${card.id}`}
                onPress={() => setGoal(card.id)}
                style={({ pressed }) => [
                  styles.optionCard,
                  isSelected ? styles.optionCardActive : null,
                  pressed ? styles.buttonPressed : null
                ]}
              >
                <View style={styles.optionHeader}>
                  <View
                    style={[
                      styles.optionIconWrap,
                      isSelected ? styles.optionIconWrapActive : null
                    ]}
                  >
                    <AppIcon
                      name={card.icon}
                      size={16}
                      color={
                        isSelected
                          ? theme.colors.accent
                          : theme.colors.textSecondary
                      }
                    />
                  </View>
                  <Text style={styles.optionTitle}>{card.title}</Text>
                  <View
                    style={[
                      styles.optionTag,
                      isSelected ? styles.optionTagActive : null
                    ]}
                  >
                    <Text
                      style={[
                        styles.optionTagText,
                        isSelected ? styles.optionTagTextActive : null
                      ]}
                    >
                      {card.tag}
                    </Text>
                  </View>
                </View>
                <Text style={styles.optionDescription}>{card.description}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {/* Step 3: Frequency & Summary */}
      {currentStep === 3 ? (
        <View testID="step-3-frequency" style={styles.stepContainer}>
          <View style={styles.formCard}>
            <Text style={styles.sectionHeading}>Weekly Workout Frequency</Text>
            <Text style={styles.inputDescription}>
              Choose how many days per week you plan to train.
            </Text>

            <View style={styles.frequencyRow}>
              {FREQUENCY_OPTIONS.map((num) => {
                const isSelected = weeklyWorkoutFrequency === num;
                return (
                  <Pressable
                    key={num}
                    testID={`frequency-option-${num}`}
                    onPress={() => setWeeklyWorkoutFrequency(num)}
                    style={({ pressed }) => [
                      styles.frequencyPill,
                      isSelected ? styles.frequencyPillActive : null,
                      pressed ? styles.buttonPressed : null
                    ]}
                  >
                    <Text
                      style={[
                        styles.frequencyPillText,
                        isSelected ? styles.frequencyPillTextActive : null
                      ]}
                    >
                      {num}d
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Live Physiology Preview Card */}
          <View testID="onboarding-summary-card" style={styles.summaryCard}>
            <Text style={styles.summaryHeading}>
              Physiology Blueprint Preview
            </Text>

            <View style={styles.summaryHeroCalorieRow}>
              <Text style={styles.summaryHeroCalorie}>
                {previewValues.calories}
              </Text>
              <Text style={styles.summaryHeroUnit}>kcal / day target</Text>
            </View>

            <View style={styles.summaryGrid}>
              <View style={styles.summaryGridItem}>
                <Text style={styles.summaryLabel}>BMR</Text>
                <Text style={styles.summaryValue}>{previewValues.bmr} kcal</Text>
              </View>
              <View style={styles.summaryGridItem}>
                <Text style={styles.summaryLabel}>TDEE</Text>
                <Text style={styles.summaryValue}>
                  {previewValues.tdee} kcal
                </Text>
              </View>
              <View style={styles.summaryGridItem}>
                <Text style={styles.summaryLabel}>Target</Text>
                <Text style={[styles.summaryValue, styles.highlightValue]}>
                  {previewValues.calories} kcal/d
                </Text>
              </View>
            </View>

            <View style={styles.macroSplitRow}>
              <View style={styles.macroItem}>
                <Text style={styles.macroLabel}>Protein</Text>
                <Text style={styles.macroValue}>
                  {previewValues.macros.proteinGrams}g
                </Text>
              </View>
              <View style={styles.macroItem}>
                <Text style={styles.macroLabel}>Carbs</Text>
                <Text style={styles.macroValue}>
                  {previewValues.macros.carbsGrams}g
                </Text>
              </View>
              <View style={styles.macroItem}>
                <Text style={styles.macroLabel}>Fat</Text>
                <Text style={styles.macroValue}>
                  {previewValues.macros.fatGrams}g
                </Text>
              </View>
            </View>

            <View style={styles.sovereigntyRow}>
              <AppIcon name="lock" size={13} color={theme.colors.success} />
              <Text style={styles.sovereigntyNote}>
                100% Data Sovereignty: biometrics and nutrition targets remain
                encrypted locally on this device.
              </Text>
            </View>
          </View>
        </View>
      ) : null}

      {/* Navigation Footer */}
      <View style={styles.footer}>
        {currentStep > 1 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            accessibilityState={{ disabled: isSubmitting }}
            testID="back-button"
            onPress={handleBack}
            disabled={isSubmitting}
            style={({ pressed }) => [
              styles.backButton,
              pressed ? styles.buttonPressed : null
            ]}
          >
            <Text style={styles.backButtonText}>Back</Text>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            currentStep === 3 ? "Complete & Generate Plan" : "Continue"
          }
          accessibilityState={{ disabled: isSubmitting }}
          testID="next-button"
          onPress={handleNext}
          disabled={isSubmitting}
          style={({ pressed }) => [
            styles.nextButton,
            currentStep === 1 ? styles.nextButtonFull : null,
            pressed ? styles.buttonPressed : null
          ]}
        >
          <Text style={styles.nextButtonText}>
            {isSubmitting
              ? "Saving Plan..."
              : currentStep === 3
                ? "Complete & Generate Plan"
                : "Continue"}
          </Text>
        </Pressable>
      </View>

      <PlanPreviewModal
        visible={pendingPreview !== null}
        biometrics={pendingPreview?.biometrics ?? null}
        plan={pendingPreview?.plan ?? null}
        isApproving={isSubmitting}
        errorMessage={validationError}
        onApproveAndStart={handleApproveAndStart}
        onAdjustGoals={handleAdjustGoals}
      />
    </ScrollView>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows, typography } = theme;
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg
    },
    scrollContent: {
      padding: 20,
      paddingBottom: 40
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      marginBottom: 14,
      gap: 10
    },
    headerTextGroup: {
      flex: 1
    },
    stepSubtitle: {
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.6,
      textTransform: "uppercase",
      color: colors.accent,
      marginBottom: 4
    },
    title: {
      fontSize: 22,
      lineHeight: 28,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.4
    },
    backToSignInBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      borderRadius: radii.pill,
      paddingVertical: 7,
      paddingHorizontal: 11
    },
    backToSignInBtnDisabled: {
      opacity: 0.5
    },
    backToSignInBtnText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.textSecondary
    },
    progressBar: {
      flexDirection: "row",
      gap: 6,
      marginBottom: 20
    },
    progressSegment: {
      flex: 1,
      height: 4,
      borderRadius: radii.pill,
      backgroundColor: colors.border
    },
    progressSegmentActive: {
      backgroundColor: colors.accent
    },
    errorBanner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.dangerSoft,
      borderWidth: 1,
      borderColor: colors.danger,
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
    stepContainer: {
      marginBottom: 20
    },
    formCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      marginBottom: 14,
      ...shadows.card
    },
    sectionHeading: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.textPrimary,
      marginBottom: 12
    },
    inputLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.textSecondary,
      marginBottom: 6,
      marginTop: 10
    },
    inputDescription: {
      fontSize: 13,
      color: colors.textSecondary,
      marginBottom: 14,
      lineHeight: 18
    },
    pillRow: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 4
    },
    pillButton: {
      flex: 1,
      minHeight: 42,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center"
    },
    pillButtonActive: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent
    },
    pillButtonText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.textSecondary
    },
    pillButtonTextActive: {
      color: colors.accent,
      fontWeight: "700"
    },
    inputFieldRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      paddingLeft: 14,
      paddingRight: 8,
      minHeight: 46
    },
    textInputInline: {
      ...typography.tabularNums,
      flex: 1,
      fontSize: 15,
      fontWeight: "600",
      color: colors.textPrimary,
      paddingVertical: 10
    },
    unitPill: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.sm,
      paddingHorizontal: 8,
      paddingVertical: 4
    },
    unitPillText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.textMuted
    },
    optionCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      borderWidth: 1.5,
      borderColor: colors.border,
      padding: 16,
      marginBottom: 12,
      ...shadows.card
    },
    optionCardActive: {
      borderColor: colors.accent,
      backgroundColor: colors.accentSoft
    },
    optionHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 8
    },
    optionIconWrap: {
      width: 32,
      height: 32,
      borderRadius: radii.sm,
      backgroundColor: colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center"
    },
    optionIconWrapActive: {
      backgroundColor: colors.surface
    },
    optionTitle: {
      flex: 1,
      fontSize: 15,
      fontWeight: "700",
      color: colors.textPrimary
    },
    optionTag: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.pill,
      paddingHorizontal: 8,
      paddingVertical: 3
    },
    optionTagActive: {
      backgroundColor: colors.surface
    },
    optionTagText: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.textSecondary
    },
    optionTagTextActive: {
      color: colors.accent
    },
    optionDescription: {
      fontSize: 13,
      color: colors.textSecondary,
      lineHeight: 19
    },
    frequencyRow: {
      flexDirection: "row",
      gap: 6
    },
    frequencyPill: {
      flex: 1,
      minHeight: 42,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center"
    },
    frequencyPillActive: {
      backgroundColor: colors.accent,
      borderColor: colors.accent
    },
    frequencyPillText: {
      ...typography.tabularNums,
      fontSize: 13,
      fontWeight: "700",
      color: colors.textSecondary
    },
    frequencyPillTextActive: {
      color: colors.accentText
    },
    summaryCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      ...shadows.card
    },
    summaryHeading: {
      fontSize: 12,
      fontWeight: "700",
      letterSpacing: 0.5,
      textTransform: "uppercase",
      color: colors.textMuted,
      marginBottom: 8
    },
    summaryHeroCalorieRow: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 6,
      marginBottom: 14
    },
    summaryHeroCalorie: {
      ...typography.tabularNums,
      fontSize: 30,
      fontWeight: "800",
      color: colors.accent,
      letterSpacing: -0.6
    },
    summaryHeroUnit: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.textSecondary
    },
    summaryGrid: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 10
    },
    summaryGridItem: {
      flex: 1,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 10
    },
    summaryLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.textMuted,
      marginBottom: 3
    },
    summaryValue: {
      ...typography.tabularNums,
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    highlightValue: {
      color: colors.accent
    },
    macroSplitRow: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 14
    },
    macroItem: {
      flex: 1,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 10,
      alignItems: "center"
    },
    macroLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.textMuted,
      marginBottom: 2
    },
    macroValue: {
      ...typography.tabularNums,
      fontSize: 15,
      fontWeight: "800",
      color: colors.success
    },
    sovereigntyRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 6,
      backgroundColor: colors.successSoft,
      borderRadius: radii.md,
      padding: 10
    },
    sovereigntyNote: {
      flex: 1,
      fontSize: 11,
      color: colors.success,
      lineHeight: 16,
      fontWeight: "600"
    },
    footer: {
      flexDirection: "row",
      gap: 10,
      marginTop: 4
    },
    backButton: {
      minHeight: 48,
      paddingHorizontal: 20,
      borderRadius: radii.md,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      alignItems: "center",
      justifyContent: "center"
    },
    backButtonText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.textPrimary
    },
    nextButton: {
      flex: 1,
      minHeight: 48,
      borderRadius: radii.md,
      backgroundColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 16
    },
    nextButtonFull: {
      flex: 1
    },
    nextButtonText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.accentText
    },
    buttonPressed: {
      opacity: 0.78
    }
  });
}
