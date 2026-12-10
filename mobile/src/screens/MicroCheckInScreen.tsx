import {
  Address,
  Bytes32,
  DailyPlan,
  DEFAULT_BASELINE_BIOMETRICS,
  FoodPresetItem,
  SignedWorkoutClaimPayload,
  STANDARD_FOOD_PRESETS,
  TelemetryData,
  UserProfile,
  WorkoutExerciseItem,
  WorkoutProof
} from "@dehealth/shared";
import { Signer } from "ethers";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import {
  applyRuntimeFatigueScaling,
  generate14DayPlan,
  scaleFoodPresetPortion
} from "../services/adaptivePlanEngine";
import {
  cancelActiveExternalWalletRpc,
  ExternalWalletRpcStatusEvent,
  isExternalEip1193Signer,
  subscribeExternalWalletRpcStatus
} from "../services/authService";
import {
  buildDailyCheckInCommitment,
  deriveDeterministicDailySalt,
  hashTelemetry,
  signWorkoutProof
} from "../services/cryptoService";
import { L2ServiceMode } from "../services/l2ContractService";
import {
  getTodayStepCount,
  isPedometerAvailable,
  StepCountSource,
  subscribeHardwareStepCount
} from "../services/sensorService";
export type { StepCountSource } from "../services/sensorService";
import {
  appendEphemeralFoodLog,
  clearEphemeralStepLogs,
  DailyEphemeralLogBuffer,
  EphemeralFoodLogEntry,
  formatLocalCalendarDateKey,
  getActivePlanCycle,
  getDailyTelemetryCommitment,
  makeDailyProofSignedKey,
  purgeDailyEphemeralLogBuffer,
  recordEphemeralExerciseTick,
  recordEphemeralStepLog,
  removeEphemeralFoodLog,
  rolloverStaleDailyEphemeralLogBuffer,
  saveDailyProofSigned,
  saveDailyTaskCompletion,
  saveDailyTelemetryCommitment,
  saveTelemetrySalt
} from "../storage/adaptiveStorage";
import {
  DEFAULT_DAILY_STEP_GOAL,
  DEFAULT_FATIGUE_SCALING_MULTIPLIER,
  DEFAULT_INACTIVITY_THRESHOLD_HOURS
} from "../storage/governanceStorage";
import { getVaultSecret } from "../storage/vaultKeyProvider";
import { AppIcon } from "../components/AppIcon";
import { BrandMark } from "../components/BrandMark";
import {
  computeSpotlightScrollOffset,
  SpotlightPrepareOptions,
  SpotlightTargetRegistry
} from "../components/AppWalkthroughModal";
import { createThemedRefreshControl } from "../components/ThemedRefreshControl";
import { ThemeTokens, useTheme } from "../theme";

export interface HabitCardDefinition {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly durationText: string;
  readonly telemetry: {
    readonly stepCount: number;
    readonly activeMinutes: number;
    readonly avgHeartRateBpm: number;
    readonly caloriesBurnedKcal: number;
  };
}

export const HABIT_CARDS: readonly HabitCardDefinition[] = [
  {
    id: "cardio-walk",
    title: "Cardio / Brisk Walk (10 mins)",
    category: "Endurance & Cardio",
    durationText: "10 mins • 1,250 steps • 124 avg bpm",
    telemetry: {
      stepCount: 1250,
      activeMinutes: 10,
      avgHeartRateBpm: 124.0,
      caloriesBurnedKcal: 68.5
    }
  },
  {
    id: "mindful-meal",
    title: "Clean / Mindful Meal",
    category: "Metabolic Nutrition",
    durationText: "1-Tap meal record • 15 mindful mins • 72 avg bpm",
    telemetry: {
      stepCount: 0,
      activeMinutes: 15,
      avgHeartRateBpm: 72.0,
      caloriesBurnedKcal: 15.0
    }
  },
  {
    id: "mobility-recovery",
    title: "Mobility & Recovery (10-min)",
    category: "Flexibility & Restoration",
    durationText: "10 mins • 180 steps • 78 avg bpm",
    telemetry: {
      stepCount: 180,
      activeMinutes: 10,
      avgHeartRateBpm: 78.0,
      caloriesBurnedKcal: 32.0
    }
  }
];

export type FoodMeasurementUnit = "g" | "ml" | "egg" | "serving" | "cup";

export interface FoodPresetUnitSpec {
  readonly unit: FoodMeasurementUnit;
  readonly singularLabel: string;
  readonly pluralLabel: string;
  readonly gramsPerUnit: number;
  readonly defaultQuantity: number;
  readonly quickQuantities: readonly number[];
}

export interface DetailedFoodPreset extends FoodPresetItem {
  readonly unitSpec: FoodPresetUnitSpec;
}

const FOOD_UNIT_SPEC_BY_ID: Readonly<Record<string, FoodPresetUnitSpec>> =
  Object.freeze({
    preset_chicken_breast: Object.freeze({
      unit: "g",
      singularLabel: "g",
      pluralLabel: "g",
      gramsPerUnit: 1,
      defaultQuantity: 150,
      quickQuantities: Object.freeze([100, 150, 200, 250])
    }),
    preset_brown_rice: Object.freeze({
      unit: "cup",
      singularLabel: "cup",
      pluralLabel: "cups",
      gramsPerUnit: 195,
      defaultQuantity: 1,
      quickQuantities: Object.freeze([0.5, 1, 1.5, 2])
    }),
    preset_whey_protein: Object.freeze({
      unit: "serving",
      singularLabel: "serving",
      pluralLabel: "servings",
      gramsPerUnit: 30,
      defaultQuantity: 1,
      quickQuantities: Object.freeze([1, 1.5, 2])
    }),
    preset_whole_egg: Object.freeze({
      unit: "egg",
      singularLabel: "egg",
      pluralLabel: "eggs",
      gramsPerUnit: 50,
      defaultQuantity: 2,
      quickQuantities: Object.freeze([1, 2, 3, 4])
    }),
    preset_rolled_oats: Object.freeze({
      unit: "cup",
      singularLabel: "cup",
      pluralLabel: "cups",
      gramsPerUnit: 80,
      defaultQuantity: 0.5,
      quickQuantities: Object.freeze([0.5, 1, 1.5])
    }),
    preset_greek_yogurt: Object.freeze({
      unit: "serving",
      singularLabel: "serving",
      pluralLabel: "servings",
      gramsPerUnit: 150,
      defaultQuantity: 1,
      quickQuantities: Object.freeze([0.5, 1, 1.5, 2])
    }),
    preset_white_rice: Object.freeze({
      unit: "cup",
      singularLabel: "cup",
      pluralLabel: "cups",
      gramsPerUnit: 158,
      defaultQuantity: 1,
      quickQuantities: Object.freeze([0.5, 1, 1.5, 2])
    }),
    preset_mixed_veggies: Object.freeze({
      unit: "g",
      singularLabel: "g",
      pluralLabel: "g",
      gramsPerUnit: 1,
      defaultQuantity: 150,
      quickQuantities: Object.freeze([50, 100, 150, 200])
    }),
    preset_milk_ml: Object.freeze({
      unit: "ml",
      singularLabel: "ml",
      pluralLabel: "ml",
      gramsPerUnit: 1,
      defaultQuantity: 250,
      quickQuantities: Object.freeze([100, 200, 250, 500])
    })
  });

const BASE_FOOD_PRESETS: readonly FoodPresetItem[] = [
  ...STANDARD_FOOD_PRESETS,
  Object.freeze({
    id: "preset_white_rice",
    name: "Steamed White Rice",
    servingSizeGrams: 100,
    caloriesKcal: 130,
    proteinGrams: 2.7,
    carbsGrams: 28,
    fatGrams: 0.3,
    category: "carbs"
  }),
  Object.freeze({
    id: "preset_mixed_veggies",
    name: "Mixed Steamed Veggies",
    servingSizeGrams: 100,
    caloriesKcal: 65,
    proteinGrams: 2.9,
    carbsGrams: 13,
    fatGrams: 0.4,
    category: "micronutrients"
  }),
  Object.freeze({
    id: "preset_milk_ml",
    name: "Low-Fat Milk",
    servingSizeGrams: 250,
    caloriesKcal: 125,
    proteinGrams: 8.5,
    carbsGrams: 12.5,
    fatGrams: 4.5,
    category: "dairy"
  })
];

export const DUAL_TRACK_FOOD_PRESETS: readonly DetailedFoodPreset[] = Object.freeze(
  BASE_FOOD_PRESETS.map((preset) =>
    Object.freeze({
      ...preset,
      unitSpec:
        FOOD_UNIT_SPEC_BY_ID[preset.id] ??
        Object.freeze({
          unit: "g" as const,
          singularLabel: "g",
          pluralLabel: "g",
          gramsPerUnit: 1,
          defaultQuantity: preset.servingSizeGrams > 0 ? preset.servingSizeGrams : 100,
          quickQuantities: Object.freeze([50, 100, 150, 200, 250])
        })
    })
  )
);

export type CheckInMode = "quick" | "detailed";

export interface LoggedMealRecord {
  readonly id: string;
  readonly presetId: string;
  readonly name: string;
  readonly grams: number;
  readonly quantityDisplay?: string;
  readonly caloriesKcal: number;
  readonly proteinGrams: number;
  readonly carbsGrams: number;
  readonly fatGrams: number;
}

/**
 * Identifies Quick Check full-meal entries vs individual Detailed Log food items
 * so logging single food items does not inflate the daily meal counter.
 */
export function isQuickMealEntryId(entryId: string): boolean {
  return entryId.startsWith("meal_quick_");
}

/**
 * Sanitizes manual step input by removing non-digit characters and stripping
 * redundant leading zeros (e.g. `"05000"` -> `"5000"`, `"000"` -> `"0"`, `""` -> `""`).
 */
export function sanitizeStepInput(raw: string): string {
  const digitsOnly = raw.replace(/[^0-9]/g, "");
  if (digitsOnly.length === 0) {
    return "";
  }
  return digitsOnly.replace(/^0+(?=\d)/, "");
}

/**
 * Recomputes a `DailyPlan`'s logged calories and macronutrients strictly from
 * the remaining logged food/meal entries (used when removing an erroneous entry).
 */
export function recalculateDailyPlanNutrition(
  plan: DailyPlan,
  entries: readonly Pick<
    LoggedMealRecord,
    "caloriesKcal" | "proteinGrams" | "carbsGrams" | "fatGrams"
  >[]
): DailyPlan {
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  for (const item of entries) {
    calories += item.caloriesKcal;
    protein += item.proteinGrams;
    carbs += item.carbsGrams;
    fat += item.fatGrams;
  }
  const nextCalories = Math.max(0, Math.round(calories));
  const nextProtein = Math.max(0, Number(protein.toFixed(1)));
  const nextCarbs = Math.max(0, Number(carbs.toFixed(1)));
  const nextFat = Math.max(0, Number(fat.toFixed(1)));
  const allExercisesDone =
    plan.exercises.length > 0 && plan.exercises.every((ex) => ex.completed);

  return {
    ...plan,
    loggedCaloriesKcal: nextCalories,
    loggedProteinGrams: nextProtein,
    loggedCarbsGrams: nextCarbs,
    loggedFatGrams: nextFat,
    completed: allExercisesDone && nextCalories > 0
  };
}

function mapEphemeralFoodLogsToMeals(
  foodLogs: readonly EphemeralFoodLogEntry[]
): LoggedMealRecord[] {
  return [...foodLogs].reverse().map((entry) => ({
    id: entry.id,
    presetId: entry.presetId,
    name: entry.name,
    grams: entry.grams,
    caloriesKcal: entry.caloriesKcal,
    proteinGrams: entry.proteinGrams,
    carbsGrams: entry.carbsGrams,
    fatGrams: entry.fatGrams
  }));
}

function mergeEphemeralBufferIntoPlan(
  plan: DailyPlan,
  buffer: DailyEphemeralLogBuffer
): DailyPlan {
  const tickByExerciseId = new Map<string, boolean>();
  for (const tick of buffer.exerciseTicks) {
    tickByExerciseId.set(tick.exerciseId, tick.completed);
  }

  const nextExercises: WorkoutExerciseItem[] = plan.exercises.map((ex) =>
    tickByExerciseId.has(ex.id)
      ? { ...ex, completed: tickByExerciseId.get(ex.id)! }
      : ex
  );

  let foodCalories = 0;
  let foodProtein = 0;
  let foodCarbs = 0;
  let foodFat = 0;
  for (const meal of buffer.foodLogs) {
    foodCalories += meal.caloriesKcal;
    foodProtein += meal.proteinGrams;
    foodCarbs += meal.carbsGrams;
    foodFat += meal.fatGrams;
  }

  const nextCalories = Math.max(
    plan.loggedCaloriesKcal,
    Math.round(foodCalories)
  );
  const nextProtein = Math.max(
    plan.loggedProteinGrams,
    Number(foodProtein.toFixed(1))
  );
  const nextCarbs = Math.max(
    plan.loggedCarbsGrams,
    Number(foodCarbs.toFixed(1))
  );
  const nextFat = Math.max(plan.loggedFatGrams, Number(foodFat.toFixed(1)));
  const allExercisesDone =
    nextExercises.length > 0 && nextExercises.every((ex) => ex.completed);

  return {
    ...plan,
    loggedCaloriesKcal: nextCalories,
    loggedProteinGrams: nextProtein,
    loggedCarbsGrams: nextCarbs,
    loggedFatGrams: nextFat,
    exercises: nextExercises,
    completed: plan.completed || (allExercisesDone && nextCalories > 0)
  };
}

const DEFAULT_PROFILE: UserProfile = {
  age: 28,
  gender: "non-binary",
  bodyFatPct: 18.5,
  muscleMassKg: 34.0
};

/**
 * Deterministically scales a food preset to `grams` and returns updated `DailyPlan`
 * with accumulated calories and macronutrients.
 */
export function addFoodPortionToDailyPlan(
  plan: DailyPlan,
  preset: FoodPresetItem,
  grams: number
): DailyPlan {
  if (!Number.isFinite(grams) || grams <= 0) {
    throw new Error("Portion weight in grams must be a positive finite number");
  }
  const scaled = scaleFoodPresetPortion(preset, grams);
  const nextCalories = Math.round(plan.loggedCaloriesKcal + scaled.caloriesKcal);
  const nextProtein = Number((plan.loggedProteinGrams + scaled.proteinGrams).toFixed(1));
  const nextCarbs = Number((plan.loggedCarbsGrams + scaled.carbsGrams).toFixed(1));
  const nextFat = Number((plan.loggedFatGrams + scaled.fatGrams).toFixed(1));

  return {
    ...plan,
    loggedCaloriesKcal: nextCalories,
    loggedProteinGrams: nextProtein,
    loggedCarbsGrams: nextCarbs,
    loggedFatGrams: nextFat
  };
}

/**
 * Returns the measurement unit specification for a food preset, falling back
 * to gram-based scaling if no preset-specific unit is configured.
 */
export function getFoodPresetUnitSpec(preset: FoodPresetItem): FoodPresetUnitSpec {
  const maybeDetailed = preset as Partial<DetailedFoodPreset>;
  if (maybeDetailed.unitSpec) {
    return maybeDetailed.unitSpec;
  }
  const mapped = FOOD_UNIT_SPEC_BY_ID[preset.id];
  if (mapped) {
    return mapped;
  }
  return {
    unit: "g",
    singularLabel: "g",
    pluralLabel: "g",
    gramsPerUnit: 1,
    defaultQuantity: preset.servingSizeGrams > 0 ? preset.servingSizeGrams : 100,
    quickQuantities: [50, 100, 150, 200, 250]
  };
}

/**
 * Formats a food portion quantity with its unit (e.g. "150g", "250ml",
 * "1 egg", "2 eggs", "1.5 servings", "1 cup").
 */
export function formatFoodQuantityLabel(
  quantity: number,
  spec: FoodPresetUnitSpec
): string {
  const safeQty = Number.isFinite(quantity) && quantity >= 0 ? quantity : 0;
  const formattedQty = Number.isInteger(safeQty)
    ? String(safeQty)
    : String(Number(safeQty.toFixed(2)));
  if (spec.unit === "g" || spec.unit === "ml") {
    return `${formattedQty}${spec.unit}`;
  }
  const unitLabel = safeQty === 1 ? spec.singularLabel : spec.pluralLabel;
  return `${formattedQty} ${unitLabel}`;
}

/**
 * Converts a food preset quantity in its configured measurement unit to
 * equivalent grams for canonical macro scaling.
 */
export function convertFoodUnitsToGrams(
  preset: FoodPresetItem,
  quantity: number
): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("Portion quantity must be a positive finite number");
  }
  const spec = getFoodPresetUnitSpec(preset);
  return Number((quantity * spec.gramsPerUnit).toFixed(2));
}

/**
 * Scales a food preset by a quantity in its measurement unit and returns the
 * equivalent grams, scaled macro breakdown, and formatted quantity label.
 */
export function scaleFoodPresetByUnits(
  preset: FoodPresetItem,
  quantity: number
): {
  readonly equivalentGrams: number;
  readonly scaled: FoodPresetItem;
  readonly quantityLabel: string;
} {
  const spec = getFoodPresetUnitSpec(preset);
  const equivalentGrams = convertFoodUnitsToGrams(preset, quantity);
  const scaled = scaleFoodPresetPortion(preset, equivalentGrams);
  const quantityLabel = formatFoodQuantityLabel(quantity, spec);
  return {
    equivalentGrams,
    scaled,
    quantityLabel
  };
}

/**
 * Deterministically scales a food preset by unit quantity and returns updated
 * `DailyPlan` with accumulated calories and macronutrients.
 */
export function addFoodUnitsToDailyPlan(
  plan: DailyPlan,
  preset: FoodPresetItem,
  quantity: number
): DailyPlan {
  const equivalentGrams = convertFoodUnitsToGrams(preset, quantity);
  return addFoodPortionToDailyPlan(plan, preset, equivalentGrams);
}

/**
 * Toggles the completion state of an exercise in `DailyPlan` by its ID.
 */
export function toggleExerciseInDailyPlan(
  plan: DailyPlan,
  exerciseId: string
): DailyPlan {
  const updatedExercises: WorkoutExerciseItem[] = plan.exercises.map((ex) =>
    ex.id === exerciseId ? { ...ex, completed: !ex.completed } : ex
  );
  const allExercisesDone =
    updatedExercises.length > 0 && updatedExercises.every((ex) => ex.completed);

  return {
    ...plan,
    exercises: updatedExercises,
    completed: allExercisesDone && plan.loggedCaloriesKcal > 0
  };
}

/**
 * Minimum completion gate: a Daily Proof may only be generated once the day has
 * at least one completed exercise, any logged nutrition intake, or a
 * hardware-verified step count meeting the configured dailyStepGoal (default
 * 5,000 steps). Manual step fallback entries are tracked for personal display
 * only and never unlock step-only Daily Proof signing.
 */
export function hasMinimumDailyProgress(
  plan: DailyPlan,
  stepCount: number = 0,
  dailyStepGoal: number = DEFAULT_DAILY_STEP_GOAL,
  stepSource: StepCountSource = "manual-fallback"
): boolean {
  const hasCompletedExercise = plan.exercises.some((ex) => ex.completed);
  const hasLoggedNutrition = plan.loggedCaloriesKcal > 0;
  const hasMetStepGoal =
    stepSource === "hardware" &&
    Number.isFinite(stepCount) &&
    Number.isFinite(dailyStepGoal) &&
    dailyStepGoal > 0 &&
    stepCount >= dailyStepGoal;
  return hasCompletedExercise || hasLoggedNutrition || hasMetStepGoal;
}

export const MINIMUM_PROGRESS_MESSAGE =
  "Complete at least 1 exercise or log a meal to unlock your Daily Proof.";

/**
 * Calculates workout checklist completion statistics.
 */
export function getWorkoutCompletionStats(
  exercises: readonly WorkoutExerciseItem[]
): {
  readonly completedCount: number;
  readonly totalCount: number;
  readonly completionPct: number;
  readonly allCompleted: boolean;
} {
  const totalCount = exercises.length;
  if (totalCount === 0) {
    return { completedCount: 0, totalCount: 0, completionPct: 100, allCompleted: true };
  }
  const completedCount = exercises.filter((ex) => ex.completed).length;
  const completionPct = Math.round((completedCount / totalCount) * 100);
  return {
    completedCount,
    totalCount,
    completionPct,
    allCompleted: completedCount === totalCount
  };
}

/**
 * Synthesizes a valid `TelemetryData` snapshot from today's dual-track `DailyPlan`
 * progress so it can be hashed locally via `hashTelemetry` (Keccak-256) without
 * any raw biometrics leaving the device.
 */
export function buildDailyPlanTelemetry(
  plan: DailyPlan,
  userProfile: UserProfile = DEFAULT_PROFILE,
  timestampMs: number = Date.now()
): TelemetryData {
  const parsedPlanDateMs = Date.parse(`${plan.date}T00:00:00.000Z`);
  const stableTimestampMs =
    Number.isFinite(parsedPlanDateMs) && parsedPlanDateMs > 0
      ? parsedPlanDateMs
      : timestampMs;

  const completedExercises = plan.exercises.filter((ex) => ex.completed);
  const totalDurationMinutes = completedExercises.reduce((acc, ex) => {
    if (ex.durationMinutes !== undefined) {
      return acc + ex.durationMinutes;
    }
    return acc + ex.sets * 3;
  }, 0);

  const activeMinutes = Math.min(1440, Math.max(10, totalDurationMinutes || 15));
  const estimatedSteps = Math.min(
    200_000,
    completedExercises.length * 1_400 + (plan.loggedCaloriesKcal > 0 ? 600 : 0)
  );
  const avgHeartRateBpm = completedExercises.length > 0 ? 128.5 : 76.0;
  const caloriesBurnedKcal = Math.min(
    25_000,
    Number((activeMinutes * 7.5 + completedExercises.length * 35).toFixed(2))
  );

  return {
    timestampMs: stableTimestampMs,
    stepCount: estimatedSteps,
    activeMinutes,
    avgHeartRateBpm,
    caloriesBurnedKcal,
    profileSnapshot: userProfile
  };
}

/**
 * Formats an EVM wallet address into a compact `0x1234…abcd` display pill.
 */
export function formatShortWalletAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length >= 10) {
    return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
  }
  return trimmed;
}

function summarizeDeepLinkTarget(targetUrl?: string | null): string | null {
  if (typeof targetUrl !== "string") {
    return null;
  }
  const trimmed = targetUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const queryIdx = trimmed.indexOf("?");
  return queryIdx >= 0 ? trimmed.slice(0, queryIdx) : trimmed;
}

function formatExternalWalletStepStatus(
  stage: "eip712" | "tx",
  event: ExternalWalletRpcStatusEvent
): string {
  const stepPrefix = stage === "eip712" ? "2/3" : "3/3";
  if (event.phase === "reconnecting-relay") {
    return `${stepPrefix} Reconnecting WalletConnect relay...`;
  }
  if (event.phase === "sending-to-relay") {
    return stage === "eip712"
      ? "2/3 Sending EIP-712 request to relay..."
      : "3/3 Sending transaction request to relay...";
  }
  if (event.phase === "relay-published") {
    return stage === "eip712"
      ? "2/3 Request delivered — approve in wallet..."
      : "3/3 Request delivered — approve transaction in wallet...";
  }
  const peerLabel =
    typeof event.peerName === "string" && event.peerName.trim().length > 0
      ? event.peerName.trim()
      : "wallet";
  const schemeHint = summarizeDeepLinkTarget(event.targetUrl);
  const targetDisplay = schemeHint ? `${peerLabel} (${schemeHint})` : peerLabel;
  if (event.relayConfirmed) {
    return stage === "eip712"
      ? `2/3 Request delivered — approve in ${targetDisplay}...`
      : `3/3 Request delivered — approve transaction in ${targetDisplay}...`;
  }
  return stage === "eip712"
    ? `2/3 Opening ${targetDisplay} — approve EIP-712 signature...`
    : `3/3 Opening ${targetDisplay} — approve transaction...`;
}

export interface DispatchSignedClaimOptions {
  readonly shareToCommunityFeed?: boolean;
}

export interface MicroCheckInScreenProps {
  readonly userAddress: Address;
  readonly verifyingContract: Address;
  readonly currentStreak: number;
  readonly currentNonce: bigint;
  readonly signer?: Signer | null;
  readonly isExternalWallet?: boolean;
  readonly onOpenExternalWalletApp?: () => void;
  readonly onCancelExternalSigning?: () => void;
  readonly collectTelemetry?: () => TelemetryData;
  readonly userProfile?: UserProfile;
  readonly dailyPlan?: DailyPlan;
  readonly cycleId?: string;
  readonly vaultSecretHex?: string;
  readonly isProofSigned?: boolean;
  /** Timestamp of the last verified proof; drives runtime fatigue scaling. */
  readonly lastLogTimestampMs?: number | null;
  readonly dailyStepGoal?: number;
  readonly inactivityThresholdHours?: number;
  readonly fatigueScalingMultiplier?: number;
  readonly initialStepCount?: number;
  readonly initialStepSource?: StepCountSource;
  readonly initialPedometerAvailable?: boolean;
  readonly initialCheckInMode?: CheckInMode;
  readonly initialEphemeralBuffer?: DailyEphemeralLogBuffer | null;
  readonly currentDateKey?: string;
  readonly onUpdateDailyPlan?: (updatedPlan: DailyPlan) => void;
  readonly onDispatchSignedClaim: (
    payload: SignedWorkoutClaimPayload,
    options?: DispatchSignedClaimOptions
  ) => Promise<void>;
  readonly onShareSignedProofToFeed?: (
    payload: SignedWorkoutClaimPayload
  ) => Promise<void>;
  readonly onRefresh?: () => Promise<void> | void;
  readonly onError?: (error: unknown) => void;
  readonly lastTxHash?: string | null;
  readonly lastExplorerUrl?: string | null;
  readonly lastClaimMode?: L2ServiceMode | null;
  readonly spotlightRegistry?: SpotlightTargetRegistry | null;
}

function getPersistedHardwareStepsBaseline(
  buffer: DailyEphemeralLogBuffer | null | undefined
): number {
  if (!buffer || buffer.stepLogs.length === 0) {
    return 0;
  }
  let maxHardwareSteps = 0;
  for (const entry of buffer.stepLogs) {
    if (
      entry.source === "hardware" &&
      Number.isFinite(entry.steps) &&
      entry.steps > maxHardwareSteps
    ) {
      maxHardwareSteps = Math.round(entry.steps);
    }
  }
  return maxHardwareSteps;
}

const HARDWARE_STEP_PERSIST_DEBOUNCE_MS = 1200;

export const MicroCheckInScreen: React.FC<MicroCheckInScreenProps> = ({
  userAddress,
  verifyingContract,
  currentStreak,
  currentNonce,
  signer,
  isExternalWallet = false,
  onOpenExternalWalletApp,
  onCancelExternalSigning,
  collectTelemetry,
  userProfile = DEFAULT_PROFILE,
  dailyPlan: externalDailyPlan,
  cycleId,
  vaultSecretHex,
  isProofSigned: externalIsProofSigned = false,
  lastLogTimestampMs = null,
  dailyStepGoal = DEFAULT_DAILY_STEP_GOAL,
  inactivityThresholdHours = DEFAULT_INACTIVITY_THRESHOLD_HOURS,
  fatigueScalingMultiplier = DEFAULT_FATIGUE_SCALING_MULTIPLIER,
  initialStepCount,
  initialStepSource,
  initialPedometerAvailable,
  initialCheckInMode = "quick",
  initialEphemeralBuffer,
  currentDateKey,
  onUpdateDailyPlan,
  onDispatchSignedClaim,
  onShareSignedProofToFeed,
  onRefresh,
  onError,
  lastTxHash,
  lastExplorerUrl,
  lastClaimMode = null,
  spotlightRegistry = null
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const scrollViewRef = useRef<ScrollView | null>(null);
  const scrollViewportHeightRef = useRef<number>(540);
  const quickActionsOffsetYRef = useRef<number>(0);
  const quickActionsHeightRef = useRef<number>(48);
  const proofGateOffsetYRef = useRef<number>(0);
  const proofCtaLocalYRef = useRef<number>(0);
  const proofCtaHeightRef = useRef<number>(48);

  useEffect(() => {
    if (!spotlightRegistry) {
      return;
    }
    spotlightRegistry.registerPreparer(
      "checkin-quick-actions",
      (_targetId, options?: SpotlightPrepareOptions) => {
        const targetY = computeSpotlightScrollOffset({
          targetOffsetY: quickActionsOffsetYRef.current,
          targetHeight: quickActionsHeightRef.current,
          scrollViewportHeight: scrollViewportHeightRef.current,
          preferredZone: options?.scrollZone ?? "upper",
          minTooltipClearancePx: options?.minTooltipClearancePx
        });
        scrollViewRef.current?.scrollTo?.({ y: targetY, animated: true });
      }
    );
    spotlightRegistry.registerPreparer(
      "checkin-proof-cta",
      (_targetId, options?: SpotlightPrepareOptions) => {
        const targetY = computeSpotlightScrollOffset({
          targetOffsetY:
            proofGateOffsetYRef.current + proofCtaLocalYRef.current,
          targetHeight: proofCtaHeightRef.current,
          scrollViewportHeight: scrollViewportHeightRef.current,
          preferredZone: options?.scrollZone ?? "lower",
          minTooltipClearancePx: options?.minTooltipClearancePx
        });
        scrollViewRef.current?.scrollTo?.({ y: targetY, animated: true });
      }
    );
    return () => {
      spotlightRegistry.registerPreparer("checkin-quick-actions", null);
      spotlightRegistry.registerPreparer("checkin-proof-cta", null);
    };
  }, [spotlightRegistry]);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const isMountedRef = useRef<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const isRefreshingRef = useRef<boolean>(false);
  const [pedometerRefreshNonce, setPedometerRefreshNonce] = useState<number>(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const effectiveDateKey =
    currentDateKey && currentDateKey.trim().length > 0
      ? currentDateKey.trim()
      : formatLocalCalendarDateKey();

  const sameDayInitialBuffer =
    initialEphemeralBuffer &&
    initialEphemeralBuffer.dateKey === effectiveDateKey
      ? initialEphemeralBuffer
      : null;

  const [checkInMode, setCheckInMode] = useState<CheckInMode>(initialCheckInMode);
  const [ephemeralStepLogsCount, setEphemeralStepLogsCount] = useState<number>(
    () => sameDayInitialBuffer?.stepLogs.length ?? 0
  );

  const defaultInitialPlan = useMemo<DailyPlan>(() => {
    const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
    return cycle.dailyPlans[0]!;
  }, []);

  const [localPlan, setLocalPlan] = useState<DailyPlan>(() => {
    const scaled = applyRuntimeFatigueScaling(
      externalDailyPlan ?? defaultInitialPlan,
      lastLogTimestampMs,
      Date.now(),
      {
        inactivityThresholdHours,
        fatigueScalingMultiplier
      }
    );
    return sameDayInitialBuffer
      ? mergeEphemeralBufferIntoPlan(scaled, sameDayInitialBuffer)
      : scaled;
  });

  const isFirstPlanSyncRef = useRef<boolean>(true);
  useEffect(() => {
    if (!externalDailyPlan) {
      isFirstPlanSyncRef.current = false;
      return;
    }
    const scaled = applyRuntimeFatigueScaling(
      externalDailyPlan,
      lastLogTimestampMs,
      Date.now(),
      {
        inactivityThresholdHours,
        fatigueScalingMultiplier
      }
    );
    const resolved = sameDayInitialBuffer
      ? mergeEphemeralBufferIntoPlan(scaled, sameDayInitialBuffer)
      : scaled;
    if (isFirstPlanSyncRef.current) {
      isFirstPlanSyncRef.current = false;
      if (scaled !== externalDailyPlan && onUpdateDailyPlan) {
        onUpdateDailyPlan(resolved);
      }
      return;
    }
    setLocalPlan(resolved);
    if (scaled !== externalDailyPlan && onUpdateDailyPlan) {
      onUpdateDailyPlan(resolved);
    }
  }, [
    externalDailyPlan,
    lastLogTimestampMs,
    inactivityThresholdHours,
    fatigueScalingMultiplier,
    initialEphemeralBuffer,
    effectiveDateKey
  ]);

  const initialBufferedStep =
    initialStepCount === undefined &&
    sameDayInitialBuffer &&
    sameDayInitialBuffer.stepLogs.length > 0
      ? sameDayInitialBuffer.stepLogs[sameDayInitialBuffer.stepLogs.length - 1]!
      : null;

  const [pedometerAvailable, setPedometerAvailable] = useState<boolean>(
    initialPedometerAvailable ?? initialStepSource === "hardware"
  );
  const [isLiveHardwareWatcher, setIsLiveHardwareWatcher] =
    useState<boolean>(false);
  const isLiveHardwareWatcherRef = useRef<boolean>(false);
  const [todaySteps, setTodaySteps] = useState<number>(() => {
    if (
      typeof initialStepCount === "number" &&
      Number.isFinite(initialStepCount) &&
      initialStepCount >= 0
    ) {
      return Math.round(initialStepCount);
    }
    return initialBufferedStep ? initialBufferedStep.steps : 0;
  });
  const [stepSource, setStepSource] = useState<StepCountSource>(
    () =>
      initialStepSource ??
      initialBufferedStep?.source ??
      (initialPedometerAvailable ? "hardware" : "manual-fallback")
  );
  const [manualStepsInput, setManualStepsInput] = useState<string>(() => {
    if (
      typeof initialStepCount === "number" &&
      Number.isFinite(initialStepCount) &&
      initialStepCount > 0
    ) {
      return String(Math.round(initialStepCount));
    }
    return initialBufferedStep && initialBufferedStep.steps > 0
      ? String(initialBufferedStep.steps)
      : "";
  });
  const [hasAppliedManualSteps, setHasAppliedManualSteps] = useState<boolean>(
    () =>
      Boolean(
        initialBufferedStep &&
          initialBufferedStep.source === "manual-fallback" &&
          initialBufferedStep.steps > 0
      )
  );
  const [stepInputError, setStepInputError] = useState<string | null>(null);
  const [isSyncingSteps, setIsSyncingSteps] = useState<boolean>(false);
  const [isUpdatingTask, setIsUpdatingTask] = useState<boolean>(false);
  const isUpdatingTaskRef = useRef<boolean>(false);

  const resolvedCycleId =
    cycleId && cycleId.trim().length > 0 ? cycleId.trim() : "default_cycle";
  const resolvedDayIndex = Math.max(0, localPlan.dayNumber - 1);
  const proofSignedKey = makeDailyProofSignedKey(resolvedCycleId, resolvedDayIndex);
  const [localProofSignedKeys, setLocalProofSignedKeys] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const isProofLocked = Boolean(
    externalIsProofSigned || localProofSignedKeys[proofSignedKey]
  );
  const activeProofDayKey = `${proofSignedKey}@${effectiveDateKey}`;

  const hardwareStepPurgeEpochRef = useRef<number>(0);
  const purgedProofDayKeyRef = useRef<string | null>(null);
  const isProofSignedForActiveDay =
    isProofLocked || purgedProofDayKeyRef.current === activeProofDayKey;
  const isProofSignedRef = useRef<boolean>(isProofSignedForActiveDay);
  isProofSignedRef.current = isProofSignedForActiveDay;

  const activeHardwareStepUnsubscribeRef = useRef<(() => void) | null>(null);
  const hardwareStepPersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const pendingHardwareStepPersistRef = useRef<{
    readonly steps: number;
    readonly dateKey: string;
    readonly cycleId: string;
    readonly dayNumber: number;
    readonly purgeEpoch: number;
  } | null>(null);
  const hardwareStepPersistMetaRef = useRef<{
    readonly dateKey: string;
    readonly cycleId: string;
    readonly dayNumber: number;
  }>({
    dateKey: effectiveDateKey,
    cycleId: resolvedCycleId,
    dayNumber: localPlan.dayNumber
  });
  hardwareStepPersistMetaRef.current = {
    dateKey: effectiveDateKey,
    cycleId: resolvedCycleId,
    dayNumber: localPlan.dayNumber
  };

  const unsubscribeActiveHardwareStepWatcher = (
    updateUiState: boolean
  ): void => {
    const unsub = activeHardwareStepUnsubscribeRef.current;
    activeHardwareStepUnsubscribeRef.current = null;
    isLiveHardwareWatcherRef.current = false;
    if (updateUiState && isMountedRef.current) {
      setIsLiveHardwareWatcher(false);
    }
    unsub?.();
  };

  const cancelPendingHardwareStepPersist = (): void => {
    if (hardwareStepPersistTimerRef.current !== null) {
      clearTimeout(hardwareStepPersistTimerRef.current);
      hardwareStepPersistTimerRef.current = null;
    }
    pendingHardwareStepPersistRef.current = null;
  };

  const flushPendingHardwareStepPersist = (): void => {
    if (hardwareStepPersistTimerRef.current !== null) {
      clearTimeout(hardwareStepPersistTimerRef.current);
      hardwareStepPersistTimerRef.current = null;
    }
    const pending = pendingHardwareStepPersistRef.current;
    pendingHardwareStepPersistRef.current = null;
    if (!pending || pending.steps < 0) {
      return;
    }
    if (pending.purgeEpoch !== hardwareStepPurgeEpochRef.current) {
      return;
    }
    if (
      isProofSignedRef.current &&
      pending.dateKey === hardwareStepPersistMetaRef.current.dateKey
    ) {
      return;
    }
    const writeEpoch = hardwareStepPurgeEpochRef.current;
    const nowMs = Date.now();
    void (async (): Promise<void> => {
      try {
        await recordEphemeralStepLog({
          dateKey: pending.dateKey,
          cycleId: pending.cycleId,
          dayNumber: pending.dayNumber,
          entry: {
            id: `hw_step_${nowMs}`,
            steps: pending.steps,
            source: "hardware",
            recordedAtMs: nowMs
          }
        });
      } catch {
        return;
      }
      if (hardwareStepPurgeEpochRef.current !== writeEpoch) {
        try {
          if (hardwareStepPersistMetaRef.current.dateKey === pending.dateKey) {
            await purgeDailyEphemeralLogBuffer();
          } else {
            await rolloverStaleDailyEphemeralLogBuffer(
              hardwareStepPersistMetaRef.current.dateKey
            );
          }
        } catch {
          // Non-fatal in preview environments
        }
      }
    })();
  };

  const scheduleHardwareStepPersist = (
    totalSteps: number,
    metaSnapshot?: {
      readonly dateKey: string;
      readonly cycleId: string;
      readonly dayNumber: number;
    }
  ): void => {
    const targetMeta = metaSnapshot ?? hardwareStepPersistMetaRef.current;
    if (
      isProofSignedRef.current &&
      targetMeta.dateKey === hardwareStepPersistMetaRef.current.dateKey
    ) {
      return;
    }
    pendingHardwareStepPersistRef.current = {
      steps: totalSteps,
      dateKey: targetMeta.dateKey,
      cycleId: targetMeta.cycleId,
      dayNumber: targetMeta.dayNumber,
      purgeEpoch: hardwareStepPurgeEpochRef.current
    };
    if (hardwareStepPersistTimerRef.current !== null) {
      return;
    }
    hardwareStepPersistTimerRef.current = setTimeout(() => {
      hardwareStepPersistTimerRef.current = null;
      flushPendingHardwareStepPersist();
    }, HARDWARE_STEP_PERSIST_DEBOUNCE_MS);
  };

  useEffect(() => {
    if (
      initialPedometerAvailable !== undefined ||
      initialStepCount !== undefined ||
      isProofLocked
    ) {
      if (isProofLocked) {
        isProofSignedRef.current = true;
        cancelPendingHardwareStepPersist();
        unsubscribeActiveHardwareStepWatcher(false);
      }
      return;
    }
    let mounted = true;
    let activeUnsubscribe: (() => void) | null = null;
    const effectDateKey = effectiveDateKey;
    const effectPurgeEpoch = hardwareStepPurgeEpochRef.current;

    const syncSteps = async (): Promise<void> => {
      setIsSyncingSteps(true);
      try {
        const available = await isPedometerAvailable();
        const reading = await getTodayStepCount(0);
        if (
          !mounted ||
          isProofSignedRef.current ||
          hardwareStepPurgeEpochRef.current !== effectPurgeEpoch
        ) {
          return;
        }

        let persistedHardwareBaseline =
          getPersistedHardwareStepsBaseline(sameDayInitialBuffer);
        if (
          (reading.source === "hardware" || available) &&
          initialEphemeralBuffer === undefined
        ) {
          const rollover = await rolloverStaleDailyEphemeralLogBuffer(
            effectDateKey
          ).catch(() => null);
          if (
            !mounted ||
            isProofSignedRef.current ||
            hardwareStepPurgeEpochRef.current !== effectPurgeEpoch
          ) {
            return;
          }
          if (rollover && !rollover.purged && rollover.activeBuffer) {
            persistedHardwareBaseline = Math.max(
              persistedHardwareBaseline,
              getPersistedHardwareStepsBaseline(rollover.activeBuffer)
            );
          }
        }

        if (reading.source === "hardware") {
          const resolvedSteps = Math.max(
            reading.steps,
            persistedHardwareBaseline
          );
          setPedometerAvailable(true);
          isLiveHardwareWatcherRef.current = false;
          setIsLiveHardwareWatcher(false);
          setTodaySteps(resolvedSteps);
          setStepSource("hardware");
          setManualStepsInput(resolvedSteps > 0 ? String(resolvedSteps) : "");
          return;
        }

        if (available) {
          const liveHandle = await subscribeHardwareStepCount({
            baselineHardwareSteps: persistedHardwareBaseline,
            onStepUpdate: (totalSteps) => {
              if (
                !mounted ||
                isProofSignedRef.current ||
                hardwareStepPurgeEpochRef.current !== effectPurgeEpoch
              ) {
                return;
              }
              const snapshotMeta = {
                dateKey: effectDateKey,
                cycleId: hardwareStepPersistMetaRef.current.cycleId,
                dayNumber: hardwareStepPersistMetaRef.current.dayNumber
              };
              setPedometerAvailable(true);
              isLiveHardwareWatcherRef.current = true;
              setIsLiveHardwareWatcher(true);
              setStepSource("hardware");
              setTodaySteps(totalSteps);
              setManualStepsInput(totalSteps > 0 ? String(totalSteps) : "");
              setEphemeralStepLogsCount((prev) => prev + 1);
              scheduleHardwareStepPersist(totalSteps, snapshotMeta);
            }
          });
          if (
            !mounted ||
            isProofSignedRef.current ||
            hardwareStepPurgeEpochRef.current !== effectPurgeEpoch
          ) {
            liveHandle.unsubscribe();
            return;
          }
          let unsubscribed = false;
          const teardownWatcher = (): void => {
            if (unsubscribed) {
              return;
            }
            unsubscribed = true;
            if (activeHardwareStepUnsubscribeRef.current === teardownWatcher) {
              activeHardwareStepUnsubscribeRef.current = null;
            }
            isLiveHardwareWatcherRef.current = false;
            liveHandle.unsubscribe();
          };
          activeUnsubscribe = teardownWatcher;
          activeHardwareStepUnsubscribeRef.current = teardownWatcher;

          if (liveHandle.source === "hardware") {
            setPedometerAvailable(true);
            isLiveHardwareWatcherRef.current = true;
            setIsLiveHardwareWatcher(true);
            setStepSource("hardware");
            setTodaySteps((prev) => Math.max(prev, liveHandle.initialSteps));
            setManualStepsInput((prev) =>
              liveHandle.initialSteps > 0
                ? String(liveHandle.initialSteps)
                : prev === "0"
                  ? ""
                  : prev
            );
            return;
          }
        }

        setPedometerAvailable(false);
        isLiveHardwareWatcherRef.current = false;
        setIsLiveHardwareWatcher(false);
        setTodaySteps((prev) => (prev === 0 ? reading.steps : prev));
        setManualStepsInput((prev) => (prev === "0" ? "" : prev));
      } catch (err: unknown) {
        if (!mounted) return;
        setPedometerAvailable(false);
        isLiveHardwareWatcherRef.current = false;
        setIsLiveHardwareWatcher(false);
        setStepSource("manual-fallback");
        onErrorRef.current?.(err);
      } finally {
        if (mounted) {
          setIsSyncingSteps(false);
        }
      }
    };
    void syncSteps();
    return () => {
      mounted = false;
      isLiveHardwareWatcherRef.current = false;
      activeUnsubscribe?.();
      activeUnsubscribe = null;
      flushPendingHardwareStepPersist();
    };
  }, [
    initialPedometerAvailable,
    initialStepCount,
    effectiveDateKey,
    pedometerRefreshNonce,
    isProofLocked
  ]);

  useEffect(() => {
    if (initialEphemeralBuffer !== undefined) {
      return;
    }
    let mounted = true;
    const hydrateAndRollover = async (): Promise<void> => {
      try {
        const res = await rolloverStaleDailyEphemeralLogBuffer(effectiveDateKey);
        if (!mounted) {
          return;
        }
        if (res.purged) {
          setLoggedMeals([]);
          setEphemeralStepLogsCount(0);
          setHasAppliedManualSteps(false);
          if (initialStepCount === undefined) {
            setTodaySteps(0);
            setManualStepsInput("");
          }
          return;
        }
        if (res.activeBuffer) {
          const activeBuffer = res.activeBuffer;
          setLoggedMeals(mapEphemeralFoodLogsToMeals(activeBuffer.foodLogs));
          setEphemeralStepLogsCount(activeBuffer.stepLogs.length);
          if (initialStepCount === undefined && activeBuffer.stepLogs.length > 0) {
            const latestStep =
              activeBuffer.stepLogs[activeBuffer.stepLogs.length - 1]!;
            setTodaySteps(latestStep.steps);
            setStepSource(latestStep.source);
            setManualStepsInput(latestStep.steps > 0 ? String(latestStep.steps) : "");
            setHasAppliedManualSteps(latestStep.source === "manual-fallback");
          }
          setLocalPlan((prev) =>
            mergeEphemeralBufferIntoPlan(prev, activeBuffer)
          );
        }
      } catch {
        // Non-fatal if vault or storage backend is uninitialized
      }
    };
    void hydrateAndRollover();
    return () => {
      mounted = false;
    };
  }, [effectiveDateKey, initialEphemeralBuffer, initialStepCount]);

  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    DUAL_TRACK_FOOD_PRESETS[0]!.id
  );
  const [portionQuantityInput, setPortionQuantityInput] = useState<string>(
    String(DUAL_TRACK_FOOD_PRESETS[0]!.unitSpec.defaultQuantity)
  );
  const [portionInputError, setPortionInputError] = useState<string | null>(
    null
  );
  const [preQuickWorkoutSnapshot, setPreQuickWorkoutSnapshot] = useState<{
    readonly dateKey: string;
    readonly dayNumber: number;
    readonly completedIds: readonly string[];
  } | null>(null);
  const [loggedMeals, setLoggedMeals] = useState<readonly LoggedMealRecord[]>(
    () =>
      sameDayInitialBuffer
        ? mapEphemeralFoodLogsToMeals(sameDayInitialBuffer.foodLogs)
        : []
  );

  const usingExternalWallet = Boolean(
    isExternalWallet || isExternalEip1193Signer(signer)
  );
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const isSubmittingRef = useRef<boolean>(false);
  const signingAttemptIdRef = useRef<number>(0);
  const signingStageRef = useRef<"eip712" | "tx" | null>(null);

  useEffect(() => {
    if (!usingExternalWallet) {
      return;
    }
    return subscribeExternalWalletRpcStatus((event) => {
      const activeStage = signingStageRef.current;
      if (!isSubmittingRef.current || !activeStage) {
        return;
      }
      setStatusStep(formatExternalWalletStepStatus(activeStage, event));
    });
  }, [usingExternalWallet]);
  const [shareToCommunityFeed, setShareToCommunityFeed] =
    useState<boolean>(false);
  const [hasSharedCurrentProof, setHasSharedCurrentProof] =
    useState<boolean>(false);
  const [isSharingToFeed, setIsSharingToFeed] = useState<boolean>(false);
  const isSharingToFeedRef = useRef<boolean>(false);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [statusStep, setStatusStep] = useState<string>(
    "Track meals & tick off exercises to unlock your Daily Proof"
  );
  const [lastSignedPayload, setLastSignedPayload] =
    useState<SignedWorkoutClaimPayload | null>(null);
  const [completedHabit, setCompletedHabit] =
    useState<HabitCardDefinition | null>(null);
  const [isPayloadModalOpen, setIsPayloadModalOpen] = useState<boolean>(false);
  const [l2MintSimulation, setL2MintSimulation] = useState<{
    readonly txHash: string;
    readonly blockNumber: number;
    readonly status: string;
  } | null>(null);

  const selectedPreset = useMemo<DetailedFoodPreset>(() => {
    return (
      DUAL_TRACK_FOOD_PRESETS.find((item) => item.id === selectedPresetId) ??
      DUAL_TRACK_FOOD_PRESETS[0]!
    );
  }, [selectedPresetId]);

  const parsedQuantity = useMemo<number>(() => {
    const val = Number(portionQuantityInput.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  }, [portionQuantityInput]);

  const equivalentGrams = useMemo<number>(() => {
    return parsedQuantity > 0
      ? convertFoodUnitsToGrams(selectedPreset, parsedQuantity)
      : 0;
  }, [selectedPreset, parsedQuantity]);

  const quantityLabel = useMemo<string>(() => {
    return formatFoodQuantityLabel(parsedQuantity, selectedPreset.unitSpec);
  }, [parsedQuantity, selectedPreset]);

  const scaledPreview = useMemo<FoodPresetItem>(() => {
    return scaleFoodPresetPortion(selectedPreset, equivalentGrams);
  }, [selectedPreset, equivalentGrams]);

  const quickMealItems = useMemo<readonly LoggedMealRecord[]>(
    () => loggedMeals.filter((item) => isQuickMealEntryId(item.id)),
    [loggedMeals]
  );

  const detailedFoodItems = useMemo<readonly LoggedMealRecord[]>(
    () => loggedMeals.filter((item) => !isQuickMealEntryId(item.id)),
    [loggedMeals]
  );

  const totalNutritionLogs = quickMealItems.length + detailedFoodItems.length;
  const isLiveConfirmedClaim =
    lastClaimMode === "live" && Boolean(lastTxHash);

  const workoutStats = useMemo(
    () => getWorkoutCompletionStats(localPlan.exercises),
    [localPlan.exercises]
  );

  const canSignProof = useMemo<boolean>(
    () =>
      hasMinimumDailyProgress(localPlan, todaySteps, dailyStepGoal, stepSource),
    [localPlan, todaySteps, dailyStepGoal, stepSource]
  );

  const stepGoalProgressPct = useMemo<number>(() => {
    if (dailyStepGoal <= 0) return 0;
    return Math.min(100, Math.round((todaySteps / dailyStepGoal) * 100));
  }, [todaySteps, dailyStepGoal]);

  const fatigueReductionPct = Math.round((1 - fatigueScalingMultiplier) * 100);
  const quickMealPreviewKcal = Math.max(
    330,
    Math.round(localPlan.targetCaloriesKcal * 0.25)
  );

  const calorieProgressPct = useMemo<number>(() => {
    if (localPlan.targetCaloriesKcal <= 0) return 0;
    return Math.min(
      100,
      Math.round((localPlan.loggedCaloriesKcal / localPlan.targetCaloriesKcal) * 100)
    );
  }, [localPlan.loggedCaloriesKcal, localPlan.targetCaloriesKcal]);

  const proteinProgressPct = useMemo<number>(() => {
    if (localPlan.targetProteinGrams <= 0) return 0;
    return Math.min(
      100,
      Math.round((localPlan.loggedProteinGrams / localPlan.targetProteinGrams) * 100)
    );
  }, [localPlan.loggedProteinGrams, localPlan.targetProteinGrams]);

  const applyPlanUpdate = (nextPlan: DailyPlan): void => {
    setLocalPlan(nextPlan);
    if (onUpdateDailyPlan) {
      onUpdateDailyPlan(nextPlan);
    }
  };

  const recordFoodPortion = async (
    preset: FoodPresetItem,
    grams: number,
    idPrefix: string,
    buildStatus: (scaled: FoodPresetItem) => string,
    quantityDisplay?: string
  ): Promise<void> => {
    const updatedPlan = addFoodPortionToDailyPlan(localPlan, preset, grams);
    applyPlanUpdate(updatedPlan);

    const nowMs = Date.now();
    const scaled = scaleFoodPresetPortion(preset, grams);
    const newMeal: LoggedMealRecord = {
      id: `${idPrefix}_${nowMs}_${loggedMeals.length + 1}`,
      presetId: preset.id,
      name: preset.name,
      grams,
      ...(quantityDisplay ? { quantityDisplay } : {}),
      caloriesKcal: scaled.caloriesKcal,
      proteinGrams: scaled.proteinGrams,
      carbsGrams: scaled.carbsGrams,
      fatGrams: scaled.fatGrams
    };
    setLoggedMeals((prev) => [newMeal, ...prev]);
    setStatusStep(buildStatus(scaled));

    try {
      await appendEphemeralFoodLog({
        dateKey: effectiveDateKey,
        cycleId: resolvedCycleId,
        dayNumber: localPlan.dayNumber,
        entry: {
          id: newMeal.id,
          presetId: newMeal.presetId,
          name: newMeal.name,
          grams: newMeal.grams,
          caloriesKcal: newMeal.caloriesKcal,
          proteinGrams: newMeal.proteinGrams,
          carbsGrams: newMeal.carbsGrams,
          fatGrams: newMeal.fatGrams,
          loggedAtMs: nowMs
        }
      });
      await saveDailyTaskCompletion(localPlan.dayNumber, "nutrition_logged", true);
    } catch {
      // Non-fatal in preview environments
    }
  };

  const handleLogFoodPortion = async (): Promise<void> => {
    if (isUpdatingTaskRef.current || isUpdatingTask) {
      return;
    }
    if (parsedQuantity <= 0 || equivalentGrams <= 0) {
      const validationMessage = `Please enter a valid portion amount in ${selectedPreset.unitSpec.pluralLabel} (> 0).`;
      setPortionInputError(validationMessage);
      setStatusStep(validationMessage);
      return;
    }
    setPortionInputError(null);

    isUpdatingTaskRef.current = true;
    setIsUpdatingTask(true);
    try {
      await recordFoodPortion(
        selectedPreset,
        equivalentGrams,
        "food",
        (scaled) =>
          `Logged ${quantityLabel} ${selectedPreset.name} (+${Math.round(scaled.caloriesKcal)} kcal, +${scaled.proteinGrams}g P)`,
        quantityLabel
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to log food portion";
      setStatusStep(`Food item log failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      isUpdatingTaskRef.current = false;
      setIsUpdatingTask(false);
    }
  };

  const handleRemoveFoodEntry = async (entryId: string): Promise<void> => {
    if (isUpdatingTaskRef.current || isUpdatingTask) {
      return;
    }
    const removed = loggedMeals.find((item) => item.id === entryId);
    if (!removed) {
      return;
    }

    isUpdatingTaskRef.current = true;
    setIsUpdatingTask(true);
    try {
      const remainingEntries = loggedMeals.filter((item) => item.id !== entryId);
      const nextPlan = recalculateDailyPlanNutrition(localPlan, remainingEntries);
      applyPlanUpdate(nextPlan);
      setLoggedMeals(remainingEntries);
      setStatusStep(
        isQuickMealEntryId(removed.id)
          ? `Removed quick meal (-${Math.round(removed.caloriesKcal)} kcal, -${removed.proteinGrams}g P)`
          : `Removed ${removed.name} (-${Math.round(removed.caloriesKcal)} kcal, -${removed.proteinGrams}g P)`
      );

      try {
        await removeEphemeralFoodLog(entryId);
        if (remainingEntries.length === 0) {
          await saveDailyTaskCompletion(
            localPlan.dayNumber,
            "nutrition_logged",
            false
          );
        }
      } catch {
        // Non-fatal in preview environments
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to remove logged item";
      setStatusStep(`Remove item failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      isUpdatingTaskRef.current = false;
      setIsUpdatingTask(false);
    }
  };

  const handleUndoLastQuickMeal = async (): Promise<void> => {
    const latestQuickMeal = quickMealItems[0];
    if (!latestQuickMeal) {
      return;
    }
    await handleRemoveFoodEntry(latestQuickMeal.id);
  };

  const handleToggleExercise = async (exerciseId: string): Promise<void> => {
    if (isUpdatingTaskRef.current || isUpdatingTask) {
      return;
    }
    isUpdatingTaskRef.current = true;
    setIsUpdatingTask(true);
    try {
      const updatedPlan = toggleExerciseInDailyPlan(localPlan, exerciseId);
      applyPlanUpdate(updatedPlan);

      const toggled = updatedPlan.exercises.find((ex) => ex.id === exerciseId);
      if (toggled) {
        const nextStats = getWorkoutCompletionStats(updatedPlan.exercises);
        setStatusStep(
          toggled.completed
            ? `Checked off ${toggled.name} (${nextStats.completedCount}/${nextStats.totalCount})`
            : `Unchecked ${toggled.name}`
        );
        try {
          await recordEphemeralExerciseTick({
            dateKey: effectiveDateKey,
            cycleId: resolvedCycleId,
            dayNumber: localPlan.dayNumber,
            tick: {
              exerciseId: toggled.id,
              name: toggled.name,
              completed: toggled.completed,
              updatedAtMs: Date.now()
            }
          });
          await saveDailyTaskCompletion(
            localPlan.dayNumber,
            `exercise_${exerciseId}`,
            toggled.completed
          );
        } catch {
          // Non-fatal in preview environments
        }
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to update exercise";
      setStatusStep(`Exercise update failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      isUpdatingTaskRef.current = false;
      setIsUpdatingTask(false);
    }
  };

  const handleQuickWorkoutDone = async (): Promise<void> => {
    if (isUpdatingTaskRef.current || isUpdatingTask) {
      return;
    }
    isUpdatingTaskRef.current = true;
    setIsUpdatingTask(true);
    try {
      const incomplete = localPlan.exercises.filter((ex) => !ex.completed);
      if (incomplete.length > 0) {
        setPreQuickWorkoutSnapshot({
          dateKey: effectiveDateKey,
          dayNumber: localPlan.dayNumber,
          completedIds: localPlan.exercises
            .filter((ex) => ex.completed)
            .map((ex) => ex.id)
        });
      }
      const nextExercises: WorkoutExerciseItem[] = localPlan.exercises.map(
        (ex) => ({
          ...ex,
          completed: true
        })
      );
      const allExercisesDone =
        nextExercises.length > 0 && nextExercises.every((ex) => ex.completed);
      const nextPlan: DailyPlan = {
        ...localPlan,
        exercises: nextExercises,
        completed: allExercisesDone && localPlan.loggedCaloriesKcal > 0
      };
      applyPlanUpdate(nextPlan);
      setStatusStep(
        `Express workout marked done (${nextExercises.length}/${nextExercises.length} exercises) — Daily Proof unlocked!`
      );

      const targetTicks = incomplete.length > 0 ? incomplete : nextExercises;
      const nowMs = Date.now();
      try {
        for (const ex of targetTicks) {
          await recordEphemeralExerciseTick({
            dateKey: effectiveDateKey,
            cycleId: resolvedCycleId,
            dayNumber: localPlan.dayNumber,
            tick: {
              exerciseId: ex.id,
              name: ex.name,
              completed: true,
              updatedAtMs: nowMs
            }
          });
          await saveDailyTaskCompletion(
            localPlan.dayNumber,
            `exercise_${ex.id}`,
            true
          );
        }
      } catch {
        // Non-fatal in preview environments
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to complete quick workout";
      setStatusStep(`Quick workout update failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      isUpdatingTaskRef.current = false;
      setIsUpdatingTask(false);
    }
  };

  const handleUndoQuickWorkout = async (): Promise<void> => {
    if (isUpdatingTaskRef.current || isUpdatingTask || isProofLocked) {
      return;
    }
    isUpdatingTaskRef.current = true;
    setIsUpdatingTask(true);
    try {
      const matchingSnapshot =
        preQuickWorkoutSnapshot &&
        preQuickWorkoutSnapshot.dateKey === effectiveDateKey &&
        preQuickWorkoutSnapshot.dayNumber === localPlan.dayNumber
          ? preQuickWorkoutSnapshot
          : null;
      const restoreCompletedIds = new Set<string>(
        matchingSnapshot ? matchingSnapshot.completedIds : []
      );
      const changedExercises = localPlan.exercises.filter(
        (ex) => ex.completed !== restoreCompletedIds.has(ex.id)
      );
      const nextExercises: WorkoutExerciseItem[] = localPlan.exercises.map(
        (ex) => ({
          ...ex,
          completed: restoreCompletedIds.has(ex.id)
        })
      );
      const allExercisesDone =
        nextExercises.length > 0 && nextExercises.every((ex) => ex.completed);
      const nextPlan: DailyPlan = {
        ...localPlan,
        exercises: nextExercises,
        completed: allExercisesDone && localPlan.loggedCaloriesKcal > 0
      };
      applyPlanUpdate(nextPlan);
      setPreQuickWorkoutSnapshot(null);
      const nextStats = getWorkoutCompletionStats(nextExercises);
      setStatusStep(
        `Reverted express workout (${nextStats.completedCount}/${nextStats.totalCount} exercises).`
      );

      const nowMs = Date.now();
      try {
        for (const ex of changedExercises) {
          const nextCompleted = restoreCompletedIds.has(ex.id);
          await recordEphemeralExerciseTick({
            dateKey: effectiveDateKey,
            cycleId: resolvedCycleId,
            dayNumber: localPlan.dayNumber,
            tick: {
              exerciseId: ex.id,
              name: ex.name,
              completed: nextCompleted,
              updatedAtMs: nowMs
            }
          });
          await saveDailyTaskCompletion(
            localPlan.dayNumber,
            `exercise_${ex.id}`,
            nextCompleted
          );
        }
      } catch {
        // Non-fatal in preview environments
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to undo quick workout";
      setStatusStep(`Quick workout undo failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      isUpdatingTaskRef.current = false;
      setIsUpdatingTask(false);
    }
  };

  const handleQuickNutritionDone = async (): Promise<void> => {
    if (isUpdatingTaskRef.current || isUpdatingTask) {
      return;
    }
    isUpdatingTaskRef.current = true;
    setIsUpdatingTask(true);
    try {
      const basePreset = DUAL_TRACK_FOOD_PRESETS[0]!;
      const nextMealNumber = quickMealItems.length + 1;
      const quickGrams = Math.max(
        150,
        Math.round(
          (quickMealPreviewKcal / Math.max(1, basePreset.caloriesKcal)) *
            basePreset.servingSizeGrams
        )
      );
      await recordFoodPortion(
        basePreset,
        quickGrams,
        "meal_quick",
        (scaled) =>
          `Logged Quick Meal #${nextMealNumber} (+${Math.round(scaled.caloriesKcal)} kcal, +${scaled.proteinGrams}g P) — Daily Proof unlocked!`
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to log quick nutrition";
      setStatusStep(`Quick nutrition update failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      isUpdatingTaskRef.current = false;
      setIsUpdatingTask(false);
    }
  };

  const handleApplyManualSteps = async (): Promise<void> => {
    const sanitized = sanitizeStepInput(manualStepsInput.trim());
    const parsed = Number(sanitized);
    if (
      sanitized === "" ||
      !Number.isInteger(parsed) ||
      parsed < 0 ||
      parsed > 200_000
    ) {
      setStepInputError("Enter a valid step count between 0 and 200,000.");
      return;
    }
    setStepInputError(null);
    setTodaySteps(parsed);
    setManualStepsInput(parsed > 0 ? String(parsed) : "");
    setStepSource("manual-fallback");
    setHasAppliedManualSteps(true);
    setEphemeralStepLogsCount((prev) => prev + 1);
    setStatusStep(
      parsed >= dailyStepGoal
        ? `Manual step goal reached (${parsed} / ${dailyStepGoal} steps) — tracked for personal progress (log a meal or exercise to unlock Daily Proof).`
        : `Updated local step count: ${parsed} / ${dailyStepGoal} steps (on-device only).`
    );

    const nowMs = Date.now();
    try {
      await recordEphemeralStepLog({
        dateKey: effectiveDateKey,
        cycleId: resolvedCycleId,
        dayNumber: localPlan.dayNumber,
        entry: {
          id: `step_${nowMs}`,
          steps: parsed,
          source: "manual-fallback",
          recordedAtMs: nowMs
        }
      });
    } catch {
      // Non-fatal in preview environments
    }
  };

  const handleReapplyManualSteps = async (): Promise<void> => {
    setHasAppliedManualSteps(false);
    setTodaySteps(0);
    setManualStepsInput("");
    setStepInputError(null);
    setEphemeralStepLogsCount(0);
    setStatusStep("Cleared applied steps — enter a new daily step count (on-device only).");
    try {
      await clearEphemeralStepLogs();
    } catch {
      // Non-fatal in preview environments
    }
  };

  const handleCancelPendingSigning = (): void => {
    if (!isSubmittingRef.current && !isSubmitting) {
      return;
    }
    signingAttemptIdRef.current += 1;
    signingStageRef.current = null;
    onCancelExternalSigning?.();
    cancelActiveExternalWalletRpc(
      "Wallet approval cancelled. Retry signing or reconnect WalletConnect if your wallet did not prompt."
    );
    isSubmittingRef.current = false;
    setIsSubmitting(false);
    setActiveCardId(null);
    setStatusStep(
      "Wallet approval cancelled. Tap Complete & Sign Daily Proof to retry, or reconnect WalletConnect if the session is stale."
    );
  };

  const handleShareProofToFeed = async (): Promise<void> => {
    if (
      !lastSignedPayload ||
      !onShareSignedProofToFeed ||
      hasSharedCurrentProof ||
      isSharingToFeedRef.current ||
      isSharingToFeed
    ) {
      return;
    }
    isSharingToFeedRef.current = true;
    setIsSharingToFeed(true);
    try {
      await onShareSignedProofToFeed(lastSignedPayload);
      setHasSharedCurrentProof(true);
      setStatusStep(
        "Shared anonymized milestone to Community Feed (zero raw biometrics disclosed)."
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Unable to share milestone to Community Feed.";
      setStatusStep(`Share to feed failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      isSharingToFeedRef.current = false;
      setIsSharingToFeed(false);
    }
  };

  const handleSignAndDispatchProof = async (
    cardOverride?: HabitCardDefinition
  ): Promise<void> => {
    if (isSubmittingRef.current || isSubmitting || isProofLocked) return;
    if (
      !hasMinimumDailyProgress(localPlan, todaySteps, dailyStepGoal, stepSource)
    ) {
      setStatusStep(MINIMUM_PROGRESS_MESSAGE);
      return;
    }
    const attemptId = ++signingAttemptIdRef.current;
    const shouldShareOnSubmit = shareToCommunityFeed;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setActiveCardId(cardOverride?.id ?? "dual-track-proof");
    setL2MintSimulation(null);

    try {
      setStatusStep("1/3 Hashing local completion summary (Keccak-256)...");
      const telemetry: TelemetryData = collectTelemetry
        ? collectTelemetry()
        : cardOverride
          ? {
              timestampMs: Date.now(),
              stepCount: cardOverride.telemetry.stepCount,
              activeMinutes: cardOverride.telemetry.activeMinutes,
              avgHeartRateBpm: cardOverride.telemetry.avgHeartRateBpm,
              caloriesBurnedKcal: cardOverride.telemetry.caloriesBurnedKcal,
              profileSnapshot: userProfile
            }
          : buildDailyPlanTelemetry(localPlan, userProfile, Date.now());

      const resolvedVaultSecret = vaultSecretHex ?? (await getVaultSecret());
      const effectiveCycleId =
        cycleId && cycleId.trim().length > 0
          ? cycleId.trim()
          : (await getActivePlanCycle().catch(() => null))?.id ?? "default_cycle";
      const dayIndex = Math.max(0, localPlan.dayNumber - 1);

      const existingCommitment = await getDailyTelemetryCommitment(
        effectiveCycleId,
        dayIndex
      ).catch(() => null);

      const deterministicSalt = deriveDeterministicDailySalt(
        resolvedVaultSecret,
        effectiveCycleId,
        dayIndex
      );

      const freshCommitment = collectTelemetry
        ? hashTelemetry(telemetry, deterministicSalt)
        : buildDailyCheckInCommitment({
            vaultSecretHex: resolvedVaultSecret,
            cycleId: effectiveCycleId,
            dayIndex,
            planDate: localPlan.date,
            timestampMs: Date.now()
          });

      const telemetryHash: Bytes32 =
        existingCommitment ?? freshCommitment.telemetryHash;
      const salt: Bytes32 = freshCommitment.salt;

      try {
        await saveDailyTelemetryCommitment(effectiveCycleId, dayIndex, telemetryHash);
        // Salt stays in the encrypted local vault so the owner can later reveal
        // and verify the commitment. It is never part of the signed payload.
        await saveTelemetrySalt(telemetryHash, salt);
      } catch {
        // Non-fatal: the commitment is still valid, only later reveal is lost.
      }

      if (signingAttemptIdRef.current !== attemptId) {
        return;
      }

      signingStageRef.current = "eip712";
      setStatusStep(
        usingExternalWallet
          ? "2/3 Waiting for EIP-712 signature in wallet..."
          : "2/3 Signing EIP-712 WorkoutProof on-device..."
      );
      const deadlineSeconds = BigInt(Math.floor(Date.now() / 1000) + 3600);
      const proof: WorkoutProof = {
        user: userAddress,
        telemetryHash,
        streakCount: BigInt(currentStreak + 1),
        nonce: currentNonce,
        deadline: deadlineSeconds
      };

      if (!signer) {
        throw new Error(
          "Wallet signer is disconnected. Please sign in again before signing."
        );
      }
      const signedPayload = await signWorkoutProof(signer, proof, verifyingContract);
      if (signingAttemptIdRef.current !== attemptId) {
        return;
      }

      signingStageRef.current = "tx";
      setStatusStep(
        usingExternalWallet
          ? "3/3 Waiting for transaction approval in wallet..."
          : "3/3 Dispatching verified proof to DeHealthRewardGate..."
      );
      await onDispatchSignedClaim(signedPayload, {
        shareToCommunityFeed: shouldShareOnSubmit
      });
      signingStageRef.current = null;
      if (signingAttemptIdRef.current !== attemptId) {
        return;
      }

      hardwareStepPurgeEpochRef.current += 1;
      purgedProofDayKeyRef.current = activeProofDayKey;
      isProofSignedRef.current = true;
      cancelPendingHardwareStepPersist();
      unsubscribeActiveHardwareStepWatcher(true);
      try {
        await purgeDailyEphemeralLogBuffer();
      } catch {
        // Non-fatal in preview environments
      }
      setLoggedMeals([]);
      setEphemeralStepLogsCount(0);
      setPreQuickWorkoutSnapshot(null);

      const signedKey = makeDailyProofSignedKey(effectiveCycleId, dayIndex);
      setLocalProofSignedKeys((prev) => ({
        ...prev,
        [proofSignedKey]: true,
        [signedKey]: true
      }));

      const completedPlan: DailyPlan = { ...localPlan, completed: true };
      applyPlanUpdate(completedPlan);
      try {
        await saveDailyProofSigned(effectiveCycleId, dayIndex, true);
      } catch {
        // Non-fatal
      }

      setHasSharedCurrentProof(shouldShareOnSubmit);
      setLastSignedPayload(signedPayload);
      setCompletedHabit(
        cardOverride ?? {
          id: "dual-track-daily-plan",
          title: `Day ${localPlan.dayNumber} Adaptive Plan Complete`,
          category: "Dual-Track Nutrition & Training",
          durationText: `${localPlan.loggedCaloriesKcal} kcal logged • ${workoutStats.completedCount}/${workoutStats.totalCount} exercises`,
          telemetry: {
            stepCount: telemetry.stepCount,
            activeMinutes: telemetry.activeMinutes,
            avgHeartRateBpm: telemetry.avgHeartRateBpm,
            caloriesBurnedKcal: telemetry.caloriesBurnedKcal
          }
        }
      );
      setStatusStep(
        shouldShareOnSubmit
          ? `Verified! Proof ${telemetryHash.slice(0, 10)}... signed, dispatched & shared to Community Feed.`
          : `Verified! Proof ${telemetryHash.slice(0, 10)}... signed & dispatched (kept private from feed).`
      );
    } catch (err: unknown) {
      if (signingAttemptIdRef.current !== attemptId) {
        return;
      }
      const message = err instanceof Error ? err.message : "Unknown signing error";
      setStatusStep(`Check-in failed: ${message}`);
      onErrorRef.current?.(err);
    } finally {
      if (signingAttemptIdRef.current === attemptId) {
        signingStageRef.current = null;
        isSubmittingRef.current = false;
        setIsSubmitting(false);
        setActiveCardId(null);
      }
    }
  };

  const handleSimulateL2Mint = (): void => {
    if (!lastSignedPayload || isLiveConfirmedClaim) return;
    const hashSuffix = lastSignedPayload.proof.telemetryHash.slice(2, 58);
    setL2MintSimulation({
      txHash: `0x99a4b7c2${hashSuffix}`,
      blockNumber: 4_819_204 + currentStreak,
      status: "Simulated Local Mint (Demo Mode — Configure L2 .env for Live Arbitrum)"
    });
  };

  const handleRefresh = async (): Promise<void> => {
    if (!onRefresh || isRefreshingRef.current || isRefreshing) {
      return;
    }
    isRefreshingRef.current = true;
    setIsRefreshing(true);
    // Keep an already-active live hardware watcher attached across pull-to-refresh
    // so Android does not tear down and re-subscribe TYPE_STEP_COUNTER.
    if (!isLiveHardwareWatcherRef.current) {
      setPedometerRefreshNonce((prev) => prev + 1);
    }
    try {
      await Promise.resolve(onRefresh());
    } catch (err: unknown) {
      onErrorRef.current?.(err);
    } finally {
      isRefreshingRef.current = false;
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  const renderStepStatusBadge = (): React.ReactNode => {
    const isHardwareActive = pedometerAvailable && stepSource === "hardware";
    return (
      <View
        accessibilityLabel="Daily Step Counter Status"
        accessibilityState={{ busy: isSyncingSteps }}
        style={styles.stepStatusInline}
      >
        <View
          style={[
            styles.stepStatusDot,
            isSyncingSteps
              ? styles.stepStatusDotSyncing
              : isHardwareActive
                ? styles.stepStatusDotHardware
                : styles.stepStatusDotManual
          ]}
        />
        <Text
          style={[
            styles.stepStatusInlineText,
            isHardwareActive
              ? styles.stepStatusTextHardware
              : styles.stepStatusTextManual
          ]}
        >
          {isSyncingSteps
            ? "Syncing steps..."
            : isHardwareActive
              ? isLiveHardwareWatcher
                ? "Live Hardware Pedometer"
                : "Hardware Pedometer"
              : "Manual Step Fallback"}
        </Text>
      </View>
    );
  };

  const renderStepEligibilityNotice = (): React.ReactNode => {
    if (todaySteps >= dailyStepGoal) {
      return stepSource === "hardware" ? (
        <Text style={styles.stepGoalMetText}>
          ✓ Daily step goal reached ({dailyStepGoal.toLocaleString()}+ steps) — Daily Proof eligible
        </Text>
      ) : (
        <Text style={styles.stepGoalPersonalText}>
          ✓ Personal step goal reached ({dailyStepGoal.toLocaleString()}+ steps) — tracked on-device
        </Text>
      );
    }
    return (
      <Text style={styles.stepSovereigntyHint}>
        Raw step counts stay strictly on-device and never leave to Supabase or L2.
      </Text>
    );
  };

  return (
    <ScrollView
      ref={scrollViewRef}
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
      onLayout={(event) => {
        const nextHeight = event?.nativeEvent?.layout?.height;
        if (
          typeof nextHeight === "number" &&
          Number.isFinite(nextHeight) &&
          nextHeight > 0
        ) {
          scrollViewportHeightRef.current = nextHeight;
        }
      }}
      refreshControl={createThemedRefreshControl({
        refreshing: isRefreshing,
        onRefresh: onRefresh ? handleRefresh : undefined,
        theme,
        testID: "checkin-refresh-control"
      })}
    >
      {/* Editorial Hero Header */}
      <View style={styles.heroHeader}>
        <View style={styles.heroBadgeRow}>
          <Text style={styles.dayBadge}>DAY {localPlan.dayNumber} OF 14</Text>
          {localPlan.isFatigueScaled ? (
            <View style={styles.fatiguePillWrap}>
              <AppIcon name="shield" size={12} color={theme.colors.warning} />
              <Text style={styles.fatiguePill}>
                Recovery Mode (-{fatigueReductionPct}% Volume)
              </Text>
            </View>
          ) : (
            <View style={styles.sovereigntyInline}>
              <AppIcon name="lock" size={12} color={theme.colors.success} />
              <Text style={styles.sovereigntyInlineText}>
                On-Device Biometrics
              </Text>
            </View>
          )}
        </View>
        <Text style={styles.heading}>Daily Check-In</Text>
        <Text style={styles.subtitle}>
          Log meals, workouts, or steps to unlock your daily on-chain proof.
        </Text>
      </View>

      {/* Editorial Daily Summary Card (preserves ephemeral-buffer-notice testID & strings) */}
      <View testID="ephemeral-buffer-notice" style={styles.dailySummaryCard}>
        <View style={styles.summaryMetricsGrid}>
          <View style={styles.summaryMetricCell}>
            <Text style={styles.summaryMetricValue}>
              {localPlan.loggedCaloriesKcal}
            </Text>
            <Text style={styles.summaryMetricLabel}>
              / {localPlan.targetCaloriesKcal} kcal
            </Text>
          </View>
          <View style={[styles.summaryMetricCell, styles.summaryMetricCellDivided]}>
            <Text style={styles.summaryMetricValue}>
              {totalNutritionLogs}
            </Text>
            <Text style={styles.summaryMetricLabel}>
              {totalNutritionLogs === 1 ? "log" : "logs"}
            </Text>
          </View>
          <View style={[styles.summaryMetricCell, styles.summaryMetricCellDivided]}>
            <Text style={styles.summaryMetricValue}>
              {workoutStats.completedCount}/{workoutStats.totalCount}
            </Text>
            <Text style={styles.summaryMetricLabel}>exercises</Text>
          </View>
          <View style={[styles.summaryMetricCell, styles.summaryMetricCellDivided]}>
            <Text style={styles.summaryMetricValue}>
              {todaySteps.toLocaleString()}
            </Text>
            <Text style={styles.summaryMetricLabel}>steps</Text>
          </View>
        </View>

        <View style={styles.summaryBarsRow}>
          <View style={styles.summaryBarCol}>
            <View style={styles.summaryBarTrack}>
              <View
                style={[
                  styles.summaryBarFillAccent,
                  { width: `${calorieProgressPct}%` }
                ]}
              />
            </View>
            <Text style={styles.summaryBarCaption}>
              Nutrition {calorieProgressPct}%
            </Text>
          </View>
          <View style={styles.summaryBarCol}>
            <View style={styles.summaryBarTrack}>
              <View
                style={[
                  styles.summaryBarFillSuccess,
                  { width: `${workoutStats.completionPct}%` }
                ]}
              />
            </View>
            <Text style={styles.summaryBarCaption}>
              Workout {workoutStats.completionPct}%
            </Text>
          </View>
        </View>

        <View style={styles.ephemeralNoticeFooter}>
          <Text style={styles.ephemeralNoticeCounts}>
            {quickMealItems.length}{" "}
            {quickMealItems.length === 1 ? "meal" : "meals"} •{" "}
            {detailedFoodItems.length}{" "}
            {detailedFoodItems.length === 1 ? "food item" : "food items"} •{" "}
            {workoutStats.completedCount}/{workoutStats.totalCount} exercises •{" "}
            {todaySteps.toLocaleString()} steps
            {ephemeralStepLogsCount > 0
              ? ` (${ephemeralStepLogsCount} step updates)`
              : ""}
          </Text>
          <Text style={styles.ephemeralNoticeBody}>
            Encrypted local buffer • Auto-purges after proof signing • 11:59 PM
            daily settlement reminder.
          </Text>
        </View>
      </View>

      {/* Celebratory Completion Banner */}
      {lastSignedPayload && completedHabit ? (
        <View style={styles.celebrationCard}>
          <View style={styles.celebrationTopRow}>
            <View style={styles.ringClosedCircle}>
              <AppIcon name="award" size={20} color={theme.colors.success} />
            </View>
            <View style={styles.celebrationTextCol}>
              <Text style={styles.celebrationTitle}>
                Daily Ring Closed! +10 $DHT
              </Text>
              <Text style={styles.celebrationSubtitle}>
                {completedHabit.title} • Streak #{currentStreak}
              </Text>
            </View>
          </View>

          <View style={styles.proofSummaryBox}>
            <Text style={styles.proofSummaryLabel}>
              EIP-712 TELEMETRY DIGEST (KECCAK-256)
            </Text>
            <Text
              style={styles.proofHashMono}
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {lastSignedPayload.proof.telemetryHash}
            </Text>
          </View>

          <View style={styles.celebrationActionsRow}>
            {!isLiveConfirmedClaim ? (
              <Pressable
                style={({ pressed }) => [
                  styles.l2MintButton,
                  pressed ? styles.buttonPressed : null
                ]}
                onPress={handleSimulateL2Mint}
              >
                <Text style={styles.l2MintButtonText}>
                  Trigger L2 Reward Mint
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              style={({ pressed }) => [
                styles.inspectProofButton,
                isLiveConfirmedClaim ? styles.inspectProofButtonFull : null,
                pressed ? styles.buttonPressed : null
              ]}
              onPress={() => {
                setIsPayloadModalOpen(true);
              }}
            >
              <Text style={styles.inspectProofButtonText}>Inspect Proof</Text>
            </Pressable>
          </View>

          {onShareSignedProofToFeed ? (
            <Pressable
              testID="checkin-share-proof-btn"
              accessibilityRole="button"
              accessibilityLabel={
                hasSharedCurrentProof
                  ? "Shared to Community Feed"
                  : "Share to Community Feed"
              }
              accessibilityState={{
                disabled: hasSharedCurrentProof || isSharingToFeed
              }}
              disabled={hasSharedCurrentProof || isSharingToFeed}
              style={({ pressed }) => [
                styles.shareProofBtn,
                hasSharedCurrentProof ? styles.shareProofBtnShared : null,
                isSharingToFeed ? styles.buttonDisabled : null,
                pressed ? styles.buttonPressed : null
              ]}
              onPress={() => {
                void handleShareProofToFeed();
              }}
            >
              <AppIcon
                name={hasSharedCurrentProof ? "check" : "share-2"}
                size={14}
                color={
                  hasSharedCurrentProof
                    ? theme.colors.success
                    : theme.colors.accent
                }
              />
              <Text
                style={[
                  styles.shareProofBtnText,
                  hasSharedCurrentProof ? styles.shareProofBtnTextShared : null
                ]}
              >
                {hasSharedCurrentProof
                  ? "✓ Shared to Community Feed"
                  : isSharingToFeed
                    ? "Sharing Milestone..."
                    : "Share to Community Feed"}
              </Text>
            </Pressable>
          ) : null}

          {l2MintSimulation || lastTxHash ? (
            <View style={styles.l2ReceiptBox}>
              <Text style={styles.l2ReceiptTitle}>
                ✓{" "}
                {l2MintSimulation
                  ? l2MintSimulation.status
                  : lastClaimMode === "live"
                    ? "Confirmed on Arbitrum Sepolia (10.0 $DHT Minted)"
                    : "Simulated Local Mint (Demo Mode — Configure L2 .env for Live Arbitrum)"}
              </Text>
              <Text
                style={styles.l2ReceiptMeta}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                Tx: {lastTxHash ?? l2MintSimulation?.txHash}
              </Text>
              {!l2MintSimulation &&
              lastClaimMode === "live" &&
              lastExplorerUrl ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel="View transaction on Arbiscan Sepolia"
                  hitSlop={8}
                  onPress={() => {
                    void Linking.openURL(lastExplorerUrl).catch(() => undefined);
                  }}
                  style={({ pressed }) => [
                    styles.l2ExplorerLinkBtn,
                    pressed ? styles.tertiaryPressed : null,
                    pressed ? styles.buttonPressed : null
                  ]}
                >
                  <Text style={styles.l2ExplorerLink}>
                    View on Arbiscan Sepolia ↗
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Spotlight Anchor: Compact Segmented Mode Toggle Only (prevents tooltip overlap) */}
      <View
        collapsable={false}
        ref={spotlightRegistry?.registerTarget("checkin-quick-actions")}
        style={styles.modeToggleRow}
        onLayout={(event) => {
          const nextY = event?.nativeEvent?.layout?.y;
          const nextHeight = event?.nativeEvent?.layout?.height;
          if (typeof nextY === "number" && Number.isFinite(nextY)) {
            quickActionsOffsetYRef.current = nextY;
          }
          if (
            typeof nextHeight === "number" &&
            Number.isFinite(nextHeight) &&
            nextHeight > 0
          ) {
            quickActionsHeightRef.current = nextHeight;
          }
        }}
      >
        <Pressable
          testID="checkin-mode-quick"
          accessibilityRole="tab"
          accessibilityLabel="Quick Check (<60s)"
          accessibilityState={{ selected: checkInMode === "quick" }}
          style={({ pressed }) => [
            styles.modeToggleTab,
            checkInMode === "quick" ? styles.modeToggleTabActive : null,
            pressed ? styles.buttonPressed : null
          ]}
          onPress={() => {
            setCheckInMode("quick");
          }}
        >
          <Text
            style={[
              styles.modeToggleTabText,
              checkInMode === "quick" ? styles.modeToggleTabTextActive : null
            ]}
          >
            Quick Check (&lt;60s)
          </Text>
        </Pressable>

        <Pressable
          testID="checkin-mode-detailed"
          accessibilityRole="tab"
          accessibilityLabel="Detailed Log"
          accessibilityState={{ selected: checkInMode === "detailed" }}
          style={({ pressed }) => [
            styles.modeToggleTab,
            checkInMode === "detailed" ? styles.modeToggleTabActive : null,
            pressed ? styles.buttonPressed : null
          ]}
          onPress={() => {
            setCheckInMode("detailed");
          }}
        >
          <Text
            style={[
              styles.modeToggleTabText,
              checkInMode === "detailed" ? styles.modeToggleTabTextActive : null
            ]}
          >
            Detailed Log
          </Text>
        </Pressable>
      </View>

      {checkInMode === "quick" ? (
        <View testID="quick-checkin-panel">
            <View style={styles.quickNutritionGroup}>
              <Pressable
                testID="quick-workout-done-btn"
                accessibilityRole="button"
                accessibilityLabel="Express Workout Done"
                accessibilityState={{ disabled: isUpdatingTask }}
                disabled={isUpdatingTask}
                style={({ pressed }) => [
                  styles.quickActionCard,
                  workoutStats.allCompleted && !isProofLocked
                    ? styles.quickActionCardCompact
                    : null,
                  workoutStats.allCompleted ? styles.quickActionCardCompleted : null,
                  isUpdatingTask ? styles.buttonDisabled : null,
                  pressed ? styles.buttonPressed : null
                ]}
                onPress={() => {
                  void handleQuickWorkoutDone();
                }}
              >
                <View
                  style={[
                    styles.quickWorkoutRing,
                    workoutStats.allCompleted ? styles.quickWorkoutRingDone : null
                  ]}
                >
                  {workoutStats.allCompleted ? (
                    <AppIcon
                      name="check"
                      size={16}
                      color={theme.colors.accentText}
                    />
                  ) : (
                    <Text style={styles.quickWorkoutRingText}>
                      {workoutStats.completedCount}/{workoutStats.totalCount}
                    </Text>
                  )}
                </View>
                <View style={styles.quickActionTextCol}>
                  <Text style={styles.trackTag}>1-TAP WORKOUT</Text>
                  <Text style={styles.quickCardTitle}>Express Workout Done</Text>
                  <Text style={styles.quickCardSub}>
                    {workoutStats.completedCount}/{workoutStats.totalCount} done
                    {localPlan.isFatigueScaled
                      ? ` • -${fatigueReductionPct}% Fatigue Scaled`
                      : ""}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.quickActionCta,
                    workoutStats.allCompleted ? styles.quickActionCtaDone : null
                  ]}
                >
                  {workoutStats.allCompleted ? "Done ✓" : "Mark Done →"}
                </Text>
              </Pressable>

              {workoutStats.allCompleted && !isProofLocked ? (
                <Pressable
                  testID="quick-workout-undo-btn"
                  accessibilityRole="button"
                  accessibilityLabel="Undo Express Workout"
                  accessibilityState={{ disabled: isUpdatingTask }}
                  disabled={isUpdatingTask}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.quickUndoBtn,
                    isUpdatingTask ? styles.buttonDisabled : null,
                    pressed ? styles.tertiaryDangerPressed : null,
                    pressed ? styles.buttonPressed : null
                  ]}
                  onPress={() => {
                    void handleUndoQuickWorkout();
                  }}
                >
                  <Text style={styles.quickUndoBtnText}>Undo Workout</Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.quickNutritionGroup}>
              <Pressable
                testID="quick-nutrition-done-btn"
                accessibilityRole="button"
                accessibilityLabel="Express Nutrition Target Met"
                accessibilityState={{ disabled: isUpdatingTask }}
                disabled={isUpdatingTask}
                style={({ pressed }) => [
                  styles.quickActionCard,
                  quickMealItems.length > 0 ? styles.quickActionCardCompact : null,
                  localPlan.loggedCaloriesKcal > 0
                    ? styles.quickActionCardCompleted
                    : null,
                  isUpdatingTask ? styles.buttonDisabled : null,
                  pressed ? styles.buttonPressed : null
                ]}
                onPress={() => {
                  void handleQuickNutritionDone();
                }}
              >
                <View
                  style={[
                    styles.quickMealCircle,
                    quickMealItems.length > 0 ? styles.quickMealCircleLogged : null
                  ]}
                >
                  <Text
                    style={[
                      styles.quickMealCircleText,
                      quickMealItems.length > 0
                        ? styles.quickMealCircleTextLogged
                        : null
                    ]}
                  >
                    {quickMealItems.length}
                  </Text>
                </View>
                <View style={styles.quickActionTextCol}>
                  <Text style={styles.trackTag}>MULTI-MEAL LOG</Text>
                  <Text style={styles.quickCardTitle}>Quick Meal Log</Text>
                  <Text style={styles.quickCardSub}>
                    {localPlan.loggedCaloriesKcal} / {localPlan.targetCaloriesKcal}{" "}
                    kcal • ~{quickMealPreviewKcal} kcal/tap • {quickMealItems.length}{" "}
                    {quickMealItems.length === 1 ? "meal" : "meals"} logged
                  </Text>
                </View>
                <Text style={styles.quickActionCta}>
                  {quickMealItems.length === 0 ? "+ Log Meal →" : "+ Log Another Meal"}
                </Text>
              </Pressable>

              {quickMealItems.length > 0 ? (
                <Pressable
                  testID="quick-nutrition-undo-btn"
                  accessibilityRole="button"
                  accessibilityLabel="Undo Last Quick Meal"
                  accessibilityState={{ disabled: isUpdatingTask }}
                  disabled={isUpdatingTask}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.quickUndoBtn,
                    isUpdatingTask ? styles.buttonDisabled : null,
                    pressed ? styles.tertiaryDangerPressed : null,
                    pressed ? styles.buttonPressed : null
                  ]}
                  onPress={() => {
                    void handleUndoLastQuickMeal();
                  }}
                >
                  <Text style={styles.quickUndoBtnText}>
                    Undo Meal #{quickMealItems.length} (-
                    {Math.round(quickMealItems[0]!.caloriesKcal)} kcal)
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <View testID="quick-step-goal-card" style={styles.trackCard}>
              <View style={styles.trackHeaderRow}>
                <View style={styles.trackTitleCol}>
                  <Text style={styles.trackTag}>STEP VERIFICATION</Text>
                  <Text style={styles.quickCardTitle}>Daily Step Progress</Text>
                </View>
                {renderStepStatusBadge()}
              </View>

              <View style={styles.stepSummaryRow}>
                <Text style={styles.stepCountText}>
                  {todaySteps.toLocaleString()} / {dailyStepGoal.toLocaleString()}{" "}
                  steps
                </Text>
                <Text style={styles.stepPctText}>{stepGoalProgressPct}%</Text>
              </View>

              <View style={styles.progressBarBg}>
                <View
                  style={[
                    styles.progressBarFill,
                    { width: `${stepGoalProgressPct}%` }
                  ]}
                />
              </View>

              {renderStepEligibilityNotice()}

              {!isSyncingSteps &&
              (!pedometerAvailable || stepSource === "manual-fallback") ? (
                <View style={styles.manualProgressNote}>
                  <Text style={styles.manualProgressNoteText}>
                    Manual entry tracked for personal progress (hardware pedometer
                    required for step-only proof unlock)
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
      ) : null}

      {checkInMode === "detailed" ? (
        <>
          {/* TRACK 1: NUTRITION & CALORIE TARGET CARD */}
          <View style={styles.trackCard}>
            <View style={styles.trackHeaderRow}>
              <View style={styles.trackTitleCol}>
                <Text style={styles.trackTag}>NUTRITION</Text>
                <Text style={styles.trackTitle}>Calorie & Macro Calculator</Text>
              </View>
              <Text style={styles.headerReadoutText}>
                {localPlan.loggedCaloriesKcal} / {localPlan.targetCaloriesKcal}{" "}
                kcal
              </Text>
            </View>

            {/* Calorie Progress Bar */}
            <View style={styles.progressBarBg}>
              <View
                style={[
                  styles.progressBarFill,
                  { width: `${calorieProgressPct}%` }
                ]}
              />
            </View>

            {/* Macro Summary Row */}
            <View style={styles.macroSummaryRow}>
              <View style={styles.macroCell}>
                <Text style={styles.macroCellLabel}>
                  Protein ({proteinProgressPct}%)
                </Text>
                <Text style={styles.macroCellValue}>
                  {localPlan.loggedProteinGrams}g /{" "}
                  {localPlan.targetProteinGrams}g
                </Text>
              </View>
              <View style={[styles.macroCell, styles.macroCellDivided]}>
                <Text style={styles.macroCellLabel}>Carbs</Text>
                <Text style={styles.macroCellValue}>
                  {localPlan.loggedCarbsGrams}g / {localPlan.targetCarbsGrams}g
                </Text>
              </View>
              <View style={[styles.macroCell, styles.macroCellDivided]}>
                <Text style={styles.macroCellLabel}>Fat</Text>
                <Text style={styles.macroCellValue}>
                  {localPlan.loggedFatGrams}g / {localPlan.targetFatGrams}g
                </Text>
              </View>
            </View>

            {/* Food Preset Selector */}
            <Text style={styles.sectionSubLabel}>Food Preset</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.presetChipScroll}
              contentContainerStyle={styles.presetChipRow}
            >
              {DUAL_TRACK_FOOD_PRESETS.map((preset) => {
                const isSelected = preset.id === selectedPreset.id;
                return (
                  <Pressable
                    key={preset.id}
                    testID={`food-preset-chip-${preset.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.presetChip,
                      isSelected ? styles.presetChipActive : null,
                      pressed ? styles.buttonPressed : null
                    ]}
                    onPress={() => {
                      setSelectedPresetId(preset.id);
                      setPortionQuantityInput(
                        String(preset.unitSpec.defaultQuantity)
                      );
                      setPortionInputError(null);
                    }}
                  >
                    <Text
                      style={[
                        styles.presetChipText,
                        isSelected ? styles.presetChipTextActive : null
                      ]}
                    >
                      {preset.name} ({preset.unitSpec.unit})
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Portion Unit Quick Buttons & Custom Input */}
            <Text style={styles.sectionSubLabel}>
              Portion Amount ({selectedPreset.unitSpec.pluralLabel}):
            </Text>
            <View style={styles.gramControlRow}>
              <View style={styles.gramQuickRow}>
                {selectedPreset.unitSpec.quickQuantities.map((qty) => {
                  const isSelected = parsedQuantity === qty;
                  return (
                    <Pressable
                      key={qty}
                      testID={`portion-quick-btn-${qty}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                      hitSlop={6}
                      style={({ pressed }) => [
                        styles.gramQuickBtn,
                        isSelected ? styles.gramQuickBtnActive : null,
                        pressed ? styles.buttonPressed : null
                      ]}
                      onPress={() => {
                        setPortionQuantityInput(String(qty));
                        setPortionInputError(null);
                      }}
                    >
                      <Text
                        style={[
                          styles.gramQuickBtnText,
                          isSelected ? styles.gramQuickBtnTextActive : null
                        ]}
                      >
                        {formatFoodQuantityLabel(qty, selectedPreset.unitSpec)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <TextInput
                testID="portion-quantity-input"
                style={styles.gramInput}
                value={portionQuantityInput}
                onChangeText={(text) => {
                  setPortionQuantityInput(text);
                  if (portionInputError) {
                    setPortionInputError(null);
                  }
                }}
                keyboardType="numeric"
                placeholder={selectedPreset.unitSpec.pluralLabel}
                placeholderTextColor={theme.colors.textMuted}
                accessibilityLabel={`Portion ${selectedPreset.unitSpec.pluralLabel} input`}
              />
            </View>

            {portionInputError ? (
              <Text
                testID="portion-input-error"
                accessibilityLiveRegion="polite"
                style={styles.portionErrorText}
              >
                {portionInputError}
              </Text>
            ) : null}

            {/* Live Portion Math Preview & Log Action */}
            <View style={styles.portionPreviewRow}>
              <View style={styles.portionPreviewTextCol}>
                <Text style={styles.portionPreviewTitle}>
                  {quantityLabel} {selectedPreset.name}
                </Text>
                <Text style={styles.portionPreviewMacros}>
                  {Math.round(scaledPreview.caloriesKcal)} kcal •{" "}
                  {scaledPreview.proteinGrams}g P • {scaledPreview.carbsGrams}g C
                  • {scaledPreview.fatGrams}g F
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Log Food Portion"
                accessibilityState={{ disabled: isUpdatingTask }}
                disabled={isUpdatingTask}
                style={({ pressed }) => [
                  styles.logFoodBtn,
                  isUpdatingTask ? styles.buttonDisabled : null,
                  pressed ? styles.buttonPressed : null
                ]}
                onPress={() => {
                  void handleLogFoodPortion();
                }}
              >
                <Text style={styles.logFoodBtnText}>+ Log</Text>
              </Pressable>
            </View>

            {detailedFoodItems.length > 0 ? (
              <View style={styles.loggedMealsList}>
                <Text style={styles.loggedMealsHeader}>
                  Today&apos;s Logged Food Items ({detailedFoodItems.length})
                </Text>
                {detailedFoodItems.map((meal) => (
                  <View key={meal.id} style={styles.loggedMealRow}>
                    <View style={styles.loggedMealTextCol}>
                      <Text style={styles.loggedMealName}>
                        {meal.name} ({meal.quantityDisplay ?? `${meal.grams}g`})
                      </Text>
                      <Text
                        testID={`logged-food-macros-${meal.id}`}
                        style={styles.loggedMealMacros}
                      >
                        +{Math.round(meal.caloriesKcal)} kcal •{" "}
                        {meal.proteinGrams}g P • {meal.carbsGrams}g C •{" "}
                        {meal.fatGrams}g F
                      </Text>
                    </View>
                    <Pressable
                      testID={`remove-food-item-${meal.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${meal.name}`}
                      accessibilityState={{ disabled: isUpdatingTask }}
                      disabled={isUpdatingTask}
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.removeFoodBtn,
                        isUpdatingTask ? styles.buttonDisabled : null,
                        pressed ? styles.tertiaryDangerPressed : null,
                        pressed ? styles.buttonPressed : null
                      ]}
                      onPress={() => {
                        void handleRemoveFoodEntry(meal.id);
                      }}
                    >
                      <Text style={styles.removeFoodBtnText}>Remove</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : null}
          </View>

          {/* TRACK 2: SCHEDULED WORKOUT CHECKLIST CARD */}
          <View style={styles.trackCard}>
            <View style={styles.trackHeaderRow}>
              <View style={styles.trackTitleCol}>
                <Text style={styles.trackTag}>TRAINING</Text>
                <Text style={styles.trackTitle}>Workout Checklist</Text>
              </View>
              <View style={styles.workoutHeaderRight}>
                <Text
                  style={[
                    styles.headerReadoutText,
                    workoutStats.allCompleted ? styles.headerReadoutSuccess : null
                  ]}
                >
                  {workoutStats.completedCount}/{workoutStats.totalCount} (
                  {workoutStats.completionPct}%)
                </Text>
                {!isProofLocked && !workoutStats.allCompleted ? (
                  <Pressable
                    testID="detailed-workout-mark-all-btn"
                    accessibilityRole="button"
                    accessibilityLabel="Mark all exercises done"
                    accessibilityState={{ disabled: isUpdatingTask }}
                    disabled={isUpdatingTask}
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.markAllBtn,
                      isUpdatingTask ? styles.buttonDisabled : null,
                      pressed ? styles.tertiaryPressed : null,
                      pressed ? styles.buttonPressed : null
                    ]}
                    onPress={() => {
                      void handleQuickWorkoutDone();
                    }}
                  >
                    <Text style={styles.markAllBtnText}>Mark All</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={styles.exerciseList}>
              {localPlan.exercises.map((exercise, index) => {
                const detailText =
                  exercise.durationMinutes !== undefined
                    ? `${exercise.sets} sets × ${exercise.durationMinutes} min`
                    : `${exercise.sets} sets × ${exercise.reps ?? 10} reps`;

                return (
                  <Pressable
                    key={exercise.id}
                    accessibilityRole="checkbox"
                    accessibilityLabel={`Toggle Exercise ${exercise.name}`}
                    accessibilityState={{
                      checked: exercise.completed,
                      disabled: isUpdatingTask
                    }}
                    disabled={isUpdatingTask}
                    style={({ pressed }) => [
                      styles.exerciseRow,
                      index > 0 ? styles.exerciseRowDivider : null,
                      exercise.completed ? styles.exerciseRowCompleted : null,
                      isUpdatingTask ? styles.buttonDisabled : null,
                      pressed ? styles.buttonPressed : null
                    ]}
                    onPress={() => {
                      void handleToggleExercise(exercise.id);
                    }}
                  >
                    <View
                      style={[
                        styles.checkbox,
                        exercise.completed ? styles.checkboxChecked : null
                      ]}
                    >
                      <Text style={styles.checkboxMark}>
                        {exercise.completed ? "✓" : ""}
                      </Text>
                    </View>

                    <View style={styles.exerciseInfoCol}>
                      <Text
                        style={[
                          styles.exerciseName,
                          exercise.completed ? styles.exerciseNameCompleted : null
                        ]}
                      >
                        {exercise.name}
                      </Text>
                      <Text style={styles.exerciseMeta}>
                        {exercise.category} • {detailText}
                        {exercise.scaledForFatigue
                          ? ` • -${fatigueReductionPct}% Fatigue Scaled`
                          : ""}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* TRACK 3: ON-DEVICE STEP COUNTER / MANUAL FALLBACK CARD */}
          <View style={styles.trackCard}>
            <View style={styles.trackHeaderRow}>
              <View style={styles.trackTitleCol}>
                <Text style={styles.trackTag}>ACTIVITY</Text>
                <Text style={styles.trackTitle}>Daily Step Counter</Text>
              </View>
              {renderStepStatusBadge()}
            </View>

            <View style={styles.stepSummaryRow}>
              <Text style={styles.stepCountText}>
                {todaySteps.toLocaleString()} / {dailyStepGoal.toLocaleString()}{" "}
                steps
              </Text>
              <Text style={styles.stepPctText}>{stepGoalProgressPct}%</Text>
            </View>

            <View style={styles.progressBarBg}>
              <View
                style={[
                  styles.progressBarFill,
                  { width: `${stepGoalProgressPct}%` }
                ]}
              />
            </View>

            {renderStepEligibilityNotice()}

            {!isSyncingSteps &&
            (!pedometerAvailable || stepSource === "manual-fallback") ? (
              <View>
                <View style={styles.manualProgressNote}>
                  <Text style={styles.manualProgressNoteText}>
                    Manual entry tracked for personal progress (hardware
                    pedometer required for step-only proof unlock)
                  </Text>
                </View>
                {hasAppliedManualSteps ? (
                  <View
                    testID="manual-steps-applied-summary"
                    style={styles.appliedStepRow}
                  >
                    <Text style={styles.appliedStepText}>
                      ✓ Applied: {todaySteps.toLocaleString()} steps (on-device)
                    </Text>
                    <Pressable
                      testID="reapply-manual-steps-btn"
                      accessibilityRole="button"
                      accessibilityLabel="Reapply Manual Steps"
                      hitSlop={8}
                      style={({ pressed }) => [
                        styles.reapplyStepsBtn,
                        pressed ? styles.buttonPressed : null
                      ]}
                      onPress={() => {
                        void handleReapplyManualSteps();
                      }}
                    >
                      <Text style={styles.reapplyStepsBtnText}>Reapply</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.manualStepRow}>
                    <TextInput
                      accessibilityLabel="Manual step count input"
                      style={styles.manualStepInput}
                      value={manualStepsInput}
                      onChangeText={(text) => {
                        setManualStepsInput(sanitizeStepInput(text));
                      }}
                      keyboardType="numeric"
                      placeholder="Enter today's steps"
                      placeholderTextColor={theme.colors.textMuted}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Apply Manual Steps"
                      style={({ pressed }) => [
                        styles.applyStepsBtn,
                        pressed ? styles.buttonPressed : null
                      ]}
                      onPress={() => {
                        void handleApplyManualSteps();
                      }}
                    >
                      <Text style={styles.applyStepsBtnText}>Apply</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ) : null}

            {stepInputError ? (
              <Text style={styles.stepErrorText}>{stepInputError}</Text>
            ) : null}
          </View>
        </>
      ) : null}

      {/* CRYPTOGRAPHIC PROOF GATE CARD */}
      <View
        collapsable={false}
        style={[
          styles.proofGateCard,
          canSignProof || isProofLocked
            ? styles.proofGateCardUnlocked
            : styles.proofGateCardGated
        ]}
        onLayout={(event) => {
          const nextY = event?.nativeEvent?.layout?.y;
          if (typeof nextY === "number" && Number.isFinite(nextY)) {
            proofGateOffsetYRef.current = nextY;
          }
        }}
      >
        <View style={styles.proofGateHeader}>
          <BrandMark size={22} accessibilityLabel="DeHealth Daily Proof" />
          <View style={styles.proofGateHeaderText}>
            <Text style={styles.proofGateTitle}>Daily On-Chain Proof</Text>
            <Text style={styles.proofGateDesc}>
              Verify today&apos;s habit privately on-device and claim +10 $DHT on
              Arbitrum Sepolia.
            </Text>
          </View>
        </View>

        <Pressable
          testID="checkin-share-feed-toggle"
          accessibilityRole="switch"
          accessibilityLabel="Share anonymized milestone to Community Feed"
          accessibilityState={{
            checked: shareToCommunityFeed,
            disabled: isSubmitting || isProofLocked
          }}
          disabled={isSubmitting || isProofLocked}
          style={({ pressed }) => [
            styles.shareToggleRow,
            isSubmitting || isProofLocked ? styles.buttonDisabled : null,
            pressed ? styles.buttonPressed : null
          ]}
          onPress={() => {
            setShareToCommunityFeed((prev) => !prev);
          }}
        >
          <View
            style={[
              styles.checkbox,
              shareToCommunityFeed ? styles.checkboxCheckedAccent : null
            ]}
          >
            <Text style={styles.checkboxMark}>
              {shareToCommunityFeed ? "✓" : ""}
            </Text>
          </View>
          <View style={styles.shareToggleTextCol}>
            <Text style={styles.shareToggleTitle}>
              Share to Community Feed
            </Text>
            <Text style={styles.shareToggleSub}>
              Optional • Publishes pseudonym, streak &amp; proof hash only
            </Text>
          </View>
        </Pressable>

        <View
          collapsable={false}
          ref={spotlightRegistry?.registerTarget("checkin-proof-cta")}
          onLayout={(event) => {
            const nextY = event?.nativeEvent?.layout?.y;
            const nextHeight = event?.nativeEvent?.layout?.height;
            if (typeof nextY === "number" && Number.isFinite(nextY)) {
              proofCtaLocalYRef.current = nextY;
            }
            if (
              typeof nextHeight === "number" &&
              Number.isFinite(nextHeight) &&
              nextHeight > 0
            ) {
              proofCtaHeightRef.current = nextHeight;
            }
          }}
        >
          <Pressable
            testID="checkin-sign-proof-btn"
            accessibilityRole="button"
            accessibilityState={{
              disabled: isSubmitting || !canSignProof || isProofLocked
            }}
            style={({ pressed }) => [
              styles.signProofPrimaryBtn,
              isProofLocked
                ? styles.signProofLockedBtn
                : !canSignProof && !isSubmitting
                  ? styles.signProofUnavailableBtn
                  : null,
              isSubmitting ? styles.buttonDisabled : null,
              pressed ? styles.buttonPressed : null
            ]}
            disabled={isSubmitting || !canSignProof || isProofLocked}
            onPress={() => {
              void handleSignAndDispatchProof();
            }}
          >
            <Text
              style={[
                styles.signProofPrimaryBtnText,
                isProofLocked
                  ? styles.signProofLockedBtnText
                  : !canSignProof && !isSubmitting
                    ? styles.signProofUnavailableBtnText
                    : null
              ]}
            >
              {isProofLocked
                ? "Daily Proof Signed & Claimed ✓"
                : isSubmitting
                  ? usingExternalWallet
                    ? "Waiting for Wallet Approval..."
                    : "Hashing & Signing EIP-712 Proof..."
                  : !canSignProof
                    ? "Log a meal or finish 1 exercise to unlock"
                    : "Complete & Sign Daily Proof (+10 $DHT)"}
            </Text>
          </Pressable>
        </View>

        {isSubmitting && usingExternalWallet ? (
          <View
            testID="checkin-external-wallet-controls"
            style={styles.externalWalletCard}
          >
            <Text
              accessibilityLiveRegion="polite"
              style={styles.externalWalletStepText}
            >
              {statusStep}
            </Text>
            <View style={styles.externalWalletControlsRow}>
              {onOpenExternalWalletApp ? (
                <Pressable
                  testID="checkin-open-wallet-btn"
                  accessibilityRole="button"
                  accessibilityLabel="Open Wallet App"
                  style={({ pressed }) => [
                    styles.externalWalletOpenBtn,
                    pressed ? styles.buttonPressed : null
                  ]}
                  onPress={onOpenExternalWalletApp}
                >
                  <Text style={styles.externalWalletOpenBtnText}>
                    Open Wallet App
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                testID="checkin-cancel-signing-btn"
                accessibilityRole="button"
                accessibilityLabel="Cancel Wallet Approval"
                style={({ pressed }) => [
                  styles.externalWalletCancelBtn,
                  pressed ? styles.tertiaryDangerPressed : null,
                  pressed ? styles.buttonPressed : null
                ]}
                onPress={handleCancelPendingSigning}
              >
                <Text style={styles.externalWalletCancelBtnText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Text
            testID="checkin-status-step"
            accessibilityLiveRegion="polite"
            style={styles.statusText}
          >
            {statusStep}
          </Text>
        )}
      </View>

      {/* Express 1-Tap Micro Habits */}
      <View style={styles.expressSection}>
        <Text style={styles.expressSectionTitle}>Express Micro-Habits</Text>
        <Text style={styles.expressSectionSub}>
          1-Tap Sign signs and locks today&apos;s daily proof directly.
        </Text>
        <View style={styles.expressGroupCard}>
          {HABIT_CARDS.map((card, index) => {
            const isBusy = isSubmitting && activeCardId === card.id;
            const iconName =
              card.id === "cardio-walk"
                ? "activity"
                : card.id === "mindful-meal"
                  ? "heart"
                  : "sun";
            const iconColor =
              card.id === "cardio-walk"
                ? theme.colors.accent
                : card.id === "mindful-meal"
                  ? theme.colors.success
                  : theme.colors.streak;
            return (
              <Pressable
                key={card.id}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: isSubmitting || !canSignProof || isProofLocked
                }}
                style={({ pressed }) => [
                  styles.expressRow,
                  index > 0 ? styles.expressRowDivider : null,
                  isSubmitting || !canSignProof || isProofLocked
                    ? styles.buttonDisabled
                    : null,
                  pressed ? styles.buttonPressed : null
                ]}
                disabled={isSubmitting || !canSignProof || isProofLocked}
                onPress={() => {
                  void handleSignAndDispatchProof(card);
                }}
              >
                <View style={styles.expressIconSlot}>
                  <AppIcon name={iconName} size={18} color={iconColor} />
                </View>
                <View style={styles.expressTextCol}>
                  <Text style={styles.expressTitle}>{card.title}</Text>
                  <Text style={styles.expressSub}>{card.durationText}</Text>
                </View>
                <Text
                  style={[
                    styles.expressCta,
                    isProofLocked
                      ? styles.expressCtaLocked
                      : styles.expressCtaActive
                  ]}
                >
                  {isProofLocked
                    ? "Claimed ✓"
                    : isBusy
                      ? "Signing..."
                      : "1-Tap Sign →"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Proof Payload Inspector Modal */}
      <Modal
        visible={isPayloadModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setIsPayloadModalOpen(false);
        }}
      >
        <Pressable
          testID="proof-modal-backdrop"
          accessible={false}
          style={styles.modalBackdrop}
          onPress={() => {
            setIsPayloadModalOpen(false);
          }}
        >
          <Pressable
            testID="proof-modal-card"
            accessible={false}
            style={styles.modalCard}
            onPress={(event) => {
              if (event && typeof event.stopPropagation === "function") {
                event.stopPropagation();
              }
            }}
          >
            <Text style={styles.modalTitle}>Signed EIP-712 WorkoutProof</Text>
            {lastSignedPayload ? (
              <View style={styles.modalCodeBox}>
                <Text style={styles.modalCodeLine}>
                  User: {lastSignedPayload.proof.user}
                </Text>
                <Text style={styles.modalCodeLine}>
                  TelemetryHash: {lastSignedPayload.proof.telemetryHash}
                </Text>
                <Text style={styles.modalCodeLine}>
                  StreakCount: {String(lastSignedPayload.proof.streakCount)}
                </Text>
                <Text style={styles.modalCodeLine}>
                  Nonce: {String(lastSignedPayload.proof.nonce)}
                </Text>
                <Text style={styles.modalCodeLine}>
                  Deadline: {String(lastSignedPayload.proof.deadline)}
                </Text>
                <Text style={styles.modalCodeLine}>
                  Signature: {lastSignedPayload.signature}
                </Text>
              </View>
            ) : null}
            <Pressable
              style={({ pressed }) => [
                styles.modalCloseBtn,
                pressed ? styles.buttonPressed : null
              ]}
              onPress={() => {
                setIsPayloadModalOpen(false);
              }}
            >
              <Text style={styles.modalCloseBtnText}>Close Inspector</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </ScrollView>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows, typography, buttons } = theme;
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg
    },
    scrollContent: {
      padding: 16,
      paddingBottom: 36
    },
    heroHeader: {
      marginBottom: 14
    },
    heroBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 8,
      gap: 8
    },
    dayBadge: {
      ...typography.label,
      ...typography.tabularNums,
      color: colors.textMuted
    },
    fatiguePillWrap: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.warningSoft,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    fatiguePill: {
      ...typography.caption,
      ...typography.weightBold,
      fontSize: 11,
      lineHeight: 15,
      color: colors.warning
    },
    sovereigntyInline: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4
    },
    sovereigntyInlineText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      fontSize: 11,
      lineHeight: 15,
      color: colors.success
    },
    heading: {
      ...typography.h1,
      color: colors.textPrimary,
      marginBottom: 3
    },
    subtitle: {
      ...typography.bodySmall,
      color: colors.textSecondary,
      lineHeight: 19
    },
    dailySummaryCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 14,
      ...shadows.card
    },
    summaryMetricsGrid: {
      flexDirection: "row",
      marginBottom: 12
    },
    summaryMetricCell: {
      flex: 1,
      paddingVertical: 4,
      paddingHorizontal: 4,
      alignItems: "center"
    },
    summaryMetricCellDivided: {
      borderLeftWidth: 1,
      borderLeftColor: colors.border
    },
    summaryMetricValue: {
      ...typography.body,
      ...typography.weightExtraBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    summaryMetricLabel: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 10,
      lineHeight: 14,
      color: colors.textMuted,
      marginTop: 2
    },
    summaryBarsRow: {
      flexDirection: "row",
      gap: 10,
      marginBottom: 10
    },
    summaryBarCol: {
      flex: 1
    },
    summaryBarTrack: {
      height: 6,
      borderRadius: radii.pill,
      backgroundColor: colors.surfaceMuted,
      overflow: "hidden",
      marginBottom: 4
    },
    summaryBarFillAccent: {
      height: "100%",
      backgroundColor: colors.accent,
      borderRadius: radii.pill
    },
    summaryBarFillSuccess: {
      height: "100%",
      backgroundColor: colors.success,
      borderRadius: radii.pill
    },
    summaryBarCaption: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 10,
      lineHeight: 14,
      color: colors.textSecondary
    },
    ephemeralNoticeFooter: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 10,
      marginTop: 2
    },
    ephemeralNoticeCounts: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 11,
      lineHeight: 15,
      color: colors.textSecondary,
      marginBottom: 3
    },
    ephemeralNoticeBody: {
      ...typography.caption,
      ...typography.weightRegular,
      fontSize: 11,
      lineHeight: 15,
      color: colors.textMuted
    },
    modeToggleRow: {
      flexDirection: "row",
      gap: 6,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 4,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 14
    },
    modeToggleTab: {
      flex: 1,
      minHeight: 44,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: radii.sm,
      alignItems: "center",
      justifyContent: "center"
    },
    modeToggleTabActive: {
      backgroundColor: colors.surface,
      ...shadows.card
    },
    modeToggleTabText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.textSecondary
    },
    modeToggleTabTextActive: {
      ...typography.weightBold,
      color: colors.accent
    },
    celebrationCard: {
      backgroundColor: colors.surface,
      borderWidth: 1.5,
      borderColor: colors.success,
      borderRadius: radii.lg,
      padding: 16,
      marginBottom: 14,
      ...shadows.card
    },
    celebrationTopRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 12
    },
    ringClosedCircle: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.successSoft,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 12
    },
    celebrationTextCol: {
      flex: 1
    },
    celebrationTitle: {
      ...typography.h2,
      ...typography.weightExtraBold,
      fontSize: 16,
      color: colors.textPrimary
    },
    celebrationSubtitle: {
      ...typography.caption,
      ...typography.weightRegular,
      ...typography.tabularNums,
      color: colors.textSecondary,
      marginTop: 2
    },
    proofSummaryBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 10,
      marginBottom: 12
    },
    proofSummaryLabel: {
      ...typography.label,
      fontSize: 10,
      color: colors.textMuted,
      marginBottom: 2
    },
    proofHashMono: {
      ...typography.monoMedium,
      fontSize: 11,
      color: colors.textPrimary
    },
    celebrationActionsRow: {
      flexDirection: "row",
      gap: 8
    },
    l2MintButton: {
      ...buttons.secondaryTonal.container,
      flex: 1
    },
    l2MintButtonText: {
      ...buttons.secondaryTonal.label
    },
    inspectProofButton: {
      ...buttons.secondaryOutlined.container
    },
    inspectProofButtonFull: {
      flex: 1
    },
    inspectProofButtonText: {
      ...buttons.secondaryOutlined.label
    },
    l2ReceiptBox: {
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border
    },
    l2ReceiptTitle: {
      ...typography.caption,
      ...typography.weightBold,
      color: colors.success
    },
    l2ReceiptMeta: {
      ...typography.mono,
      fontSize: 11,
      color: colors.textSecondary,
      marginTop: 2
    },
    l2ExplorerLinkBtn: {
      ...buttons.tertiary.container,
      marginTop: 6,
      minHeight: 32,
      paddingVertical: 6,
      paddingHorizontal: 4,
      alignSelf: "flex-start"
    },
    l2ExplorerLink: {
      ...buttons.tertiary.label,
      textDecorationLine: "underline"
    },
    trackCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 16,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.card
    },
    trackHeaderRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 12,
      gap: 8
    },
    trackTitleCol: {
      flex: 1
    },
    trackTag: {
      ...typography.label,
      fontSize: 10,
      color: colors.textMuted,
      marginBottom: 2
    },
    trackTitle: {
      ...typography.h2,
      fontSize: 16,
      color: colors.textPrimary
    },
    headerReadoutText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.textSecondary,
      textAlign: "right"
    },
    headerReadoutSuccess: {
      color: colors.success
    },
    workoutHeaderRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8
    },
    markAllBtn: {
      ...buttons.tertiary.container,
      minHeight: 32,
      paddingVertical: 6
    },
    markAllBtnText: {
      ...buttons.tertiary.label
    },
    progressBarBg: {
      height: 8,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.pill,
      overflow: "hidden",
      marginBottom: 12
    },
    progressBarFill: {
      height: "100%",
      backgroundColor: colors.accent,
      borderRadius: radii.pill
    },
    macroSummaryRow: {
      flexDirection: "row",
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: colors.border,
      paddingVertical: 8,
      marginBottom: 14
    },
    macroCell: {
      flex: 1,
      paddingHorizontal: 6,
      alignItems: "center"
    },
    macroCellDivided: {
      borderLeftWidth: 1,
      borderLeftColor: colors.border
    },
    macroCellLabel: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 10,
      lineHeight: 14,
      color: colors.textMuted,
      marginBottom: 2
    },
    macroCellValue: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    sectionSubLabel: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.textSecondary,
      marginBottom: 8
    },
    presetChipScroll: {
      marginBottom: 12
    },
    presetChipRow: {
      flexDirection: "row",
      gap: 8,
      paddingRight: 4
    },
    presetChip: {
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 12,
      paddingVertical: 8,
      minHeight: 36,
      justifyContent: "center",
      borderRadius: radii.sm,
      borderWidth: 1,
      borderColor: colors.border
    },
    presetChipActive: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent
    },
    presetChipText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.textSecondary
    },
    presetChipTextActive: {
      ...typography.weightBold,
      color: colors.accent
    },
    gramControlRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      marginBottom: 12
    },
    gramQuickRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      flex: 1
    },
    gramQuickBtn: {
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 10,
      paddingVertical: 7,
      minHeight: 34,
      justifyContent: "center",
      borderRadius: radii.sm,
      borderWidth: 1,
      borderColor: colors.border
    },
    gramQuickBtnActive: {
      backgroundColor: colors.accent,
      borderColor: colors.accent
    },
    gramQuickBtnText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.textSecondary
    },
    gramQuickBtnTextActive: {
      ...typography.weightBold,
      color: colors.accentText
    },
    gramInput: {
      ...typography.bodySmall,
      ...typography.weightBold,
      ...typography.tabularNums,
      width: 72,
      minHeight: 40,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.accent,
      borderRadius: radii.sm,
      paddingHorizontal: 10,
      paddingVertical: 6,
      color: colors.textPrimary,
      textAlign: "center"
    },
    portionPreviewRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 12,
      marginTop: 2
    },
    portionPreviewTextCol: {
      flex: 1,
      marginRight: 8
    },
    portionPreviewTitle: {
      ...typography.bodySmall,
      ...typography.weightBold,
      color: colors.textPrimary
    },
    portionPreviewMacros: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.accent,
      marginTop: 2
    },
    logFoodBtn: {
      ...buttons.secondaryTonal.container,
      paddingHorizontal: 16
    },
    logFoodBtnText: {
      ...buttons.secondaryTonal.label
    },
    loggedMealsList: {
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border
    },
    loggedMealsHeader: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.textMuted,
      marginBottom: 6
    },
    loggedMealRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceMuted
    },
    loggedMealTextCol: {
      flex: 1,
      minWidth: 0,
      flexShrink: 1
    },
    loggedMealName: {
      ...typography.bodySmall,
      ...typography.weightSemiBold,
      color: colors.textPrimary,
      flexShrink: 1
    },
    loggedMealMacros: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.success,
      marginTop: 2,
      flexShrink: 1
    },
    removeFoodBtn: {
      ...buttons.tertiaryDanger.container,
      minHeight: 32,
      paddingVertical: 6,
      flexShrink: 0
    },
    removeFoodBtnText: {
      ...buttons.tertiaryDanger.label
    },
    exerciseList: {
      borderTopWidth: 1,
      borderTopColor: colors.border
    },
    exerciseRow: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 52,
      paddingVertical: 12,
      paddingHorizontal: 8
    },
    exerciseRowDivider: {
      borderTopWidth: 1,
      borderTopColor: colors.border
    },
    exerciseRowCompleted: {
      backgroundColor: colors.successSoft,
      borderRadius: radii.sm
    },
    checkbox: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: colors.borderStrong,
      backgroundColor: colors.surface,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 12
    },
    checkboxChecked: {
      backgroundColor: colors.success,
      borderColor: colors.success
    },
    checkboxCheckedAccent: {
      backgroundColor: colors.accent,
      borderColor: colors.accent
    },
    checkboxMark: {
      ...typography.bodySmall,
      ...typography.weightExtraBold,
      color: colors.accentText
    },
    exerciseInfoCol: {
      flex: 1
    },
    exerciseName: {
      ...typography.body,
      ...typography.weightBold,
      color: colors.textPrimary
    },
    exerciseNameCompleted: {
      color: colors.success
    },
    exerciseMeta: {
      ...typography.caption,
      ...typography.weightRegular,
      ...typography.tabularNums,
      color: colors.textSecondary,
      marginTop: 2
    },
    proofGateCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 16,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: colors.border,
      borderLeftWidth: 3,
      ...shadows.card
    },
    proofGateCardUnlocked: {
      borderLeftColor: colors.success
    },
    proofGateCardGated: {
      borderLeftColor: colors.borderStrong
    },
    proofGateHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 12
    },
    proofGateHeaderText: {
      flex: 1
    },
    proofGateTitle: {
      ...typography.h2,
      ...typography.weightExtraBold,
      fontSize: 16,
      color: colors.textPrimary
    },
    proofGateDesc: {
      ...typography.caption,
      ...typography.weightRegular,
      color: colors.textSecondary,
      lineHeight: 17,
      marginTop: 2
    },
    signProofPrimaryBtn: {
      ...buttons.primary.container
    },
    signProofLockedBtn: {
      ...buttons.primaryLocked.container
    },
    signProofUnavailableBtn: {
      ...buttons.primaryUnavailable.container
    },
    signProofPrimaryBtnText: {
      ...buttons.primary.label
    },
    signProofLockedBtnText: {
      ...buttons.primaryLocked.label
    },
    signProofUnavailableBtnText: {
      ...buttons.primaryUnavailable.label
    },
    buttonDisabled: {
      opacity: 0.55
    },
    buttonPressed: {
      opacity: 0.78
    },
    tertiaryPressed: {
      backgroundColor: colors.accentSoft
    },
    tertiaryDangerPressed: {
      backgroundColor: colors.dangerSoft
    },
    statusText: {
      ...typography.caption,
      ...typography.weightRegular,
      marginTop: 10,
      color: colors.textSecondary,
      textAlign: "center",
      lineHeight: 17
    },
    expressSection: {
      marginTop: 4
    },
    expressSectionTitle: {
      ...typography.label,
      color: colors.textMuted,
      marginBottom: 3
    },
    expressSectionSub: {
      ...typography.caption,
      ...typography.weightRegular,
      color: colors.textSecondary,
      marginBottom: 10,
      lineHeight: 17
    },
    expressGroupCard: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.lg,
      ...shadows.card
    },
    expressRow: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 56,
      paddingHorizontal: 14,
      paddingVertical: 12
    },
    expressRowDivider: {
      borderTopWidth: 1,
      borderTopColor: colors.border
    },
    expressIconSlot: {
      width: 24,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 10
    },
    expressTextCol: {
      flex: 1,
      marginRight: 8
    },
    expressTitle: {
      ...typography.bodySmall,
      ...typography.weightBold,
      color: colors.textPrimary
    },
    expressSub: {
      ...typography.caption,
      ...typography.weightRegular,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.textSecondary,
      marginTop: 1
    },
    expressCta: {
      ...buttons.tertiary.label
    },
    expressCtaActive: {
      color: colors.accent
    },
    expressCtaLocked: {
      color: colors.textMuted
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      alignItems: "center",
      justifyContent: "center",
      padding: 20
    },
    modalCard: {
      width: "100%",
      maxWidth: 380,
      backgroundColor: colors.surface,
      borderRadius: radii.xl,
      padding: 20,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.modal
    },
    modalTitle: {
      ...typography.h2,
      ...typography.weightExtraBold,
      color: colors.textPrimary,
      marginBottom: 12
    },
    modalCodeBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 14
    },
    modalCodeLine: {
      ...typography.mono,
      fontSize: 11,
      color: colors.textPrimary,
      marginBottom: 4
    },
    modalCloseBtn: {
      ...buttons.secondaryOutlined.container
    },
    modalCloseBtnText: {
      ...buttons.secondaryOutlined.label
    },
    stepStatusInline: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6
    },
    stepStatusDot: {
      width: 6,
      height: 6,
      borderRadius: 3
    },
    stepStatusDotHardware: {
      backgroundColor: colors.success
    },
    stepStatusDotManual: {
      backgroundColor: colors.warning
    },
    stepStatusDotSyncing: {
      backgroundColor: colors.accent
    },
    stepStatusInlineText: {
      ...typography.caption,
      ...typography.weightBold,
      fontSize: 11
    },
    stepStatusTextHardware: {
      color: colors.success
    },
    stepStatusTextManual: {
      color: colors.warning
    },
    stepSummaryRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 8
    },
    stepCountText: {
      ...typography.h3,
      ...typography.weightExtraBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    stepPctText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.accent
    },
    stepGoalMetText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.success,
      minHeight: 16,
      marginBottom: 8
    },
    stepGoalPersonalText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.accent,
      minHeight: 16,
      marginBottom: 8
    },
    manualProgressNote: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 8,
      marginBottom: 8
    },
    manualProgressNoteText: {
      ...typography.caption,
      fontSize: 11,
      color: colors.textSecondary,
      lineHeight: 16
    },
    stepSovereigntyHint: {
      ...typography.caption,
      ...typography.weightRegular,
      fontSize: 11,
      color: colors.textMuted,
      minHeight: 16,
      marginBottom: 8
    },
    manualStepRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 4
    },
    manualStepInput: {
      ...typography.bodySmall,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      flex: 1,
      minHeight: 44,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: colors.textPrimary
    },
    applyStepsBtn: {
      ...buttons.secondaryTonal.container,
      paddingHorizontal: 16
    },
    applyStepsBtnText: {
      ...buttons.secondaryTonal.label
    },
    appliedStepRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      backgroundColor: colors.accentSoft,
      borderRadius: radii.md,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginTop: 4
    },
    appliedStepText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      flex: 1,
      color: colors.accent
    },
    reapplyStepsBtn: {
      ...buttons.secondaryOutlined.container,
      minHeight: 36,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radii.sm
    },
    reapplyStepsBtnText: {
      ...buttons.secondaryOutlined.label,
      fontSize: 12
    },
    quickNutritionGroup: {
      marginBottom: 12
    },
    quickActionCardCompact: {
      marginBottom: 6
    },
    quickUndoBtn: {
      ...buttons.tertiaryDanger.container,
      alignSelf: "flex-end",
      minHeight: 32,
      paddingVertical: 6
    },
    quickUndoBtnText: {
      ...buttons.tertiaryDanger.label,
      ...typography.tabularNums
    },
    stepErrorText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.danger,
      marginTop: 6
    },
    portionErrorText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.danger,
      marginTop: -6,
      marginBottom: 10
    },
    quickActionCard: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 68,
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 14,
      marginBottom: 12,
      borderWidth: 1,
      borderColor: colors.border,
      gap: 12,
      ...shadows.card
    },
    quickActionCardCompleted: {
      borderColor: colors.success,
      backgroundColor: colors.successSoft
    },
    quickWorkoutRing: {
      width: 32,
      height: 32,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: colors.borderStrong,
      backgroundColor: "transparent",
      alignItems: "center",
      justifyContent: "center"
    },
    quickWorkoutRingDone: {
      backgroundColor: colors.success,
      borderColor: colors.success
    },
    quickWorkoutRingText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 10,
      color: colors.textSecondary
    },
    quickMealCircle: {
      width: 32,
      height: 32,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: colors.accent,
      backgroundColor: "transparent",
      alignItems: "center",
      justifyContent: "center"
    },
    quickMealCircleLogged: {
      backgroundColor: colors.successSoft,
      borderColor: colors.success
    },
    quickMealCircleText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.accent
    },
    quickMealCircleTextLogged: {
      ...typography.weightExtraBold,
      color: colors.success
    },
    quickActionTextCol: {
      flex: 1
    },
    quickCardTitle: {
      ...typography.h3,
      color: colors.textPrimary,
      marginBottom: 2
    },
    quickCardSub: {
      ...typography.caption,
      ...typography.weightRegular,
      ...typography.tabularNums,
      color: colors.textSecondary
    },
    quickActionCta: {
      ...typography.caption,
      ...typography.weightBold,
      color: colors.accent
    },
    quickActionCtaDone: {
      color: colors.success
    },
    shareToggleRow: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 48,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingVertical: 12,
      paddingHorizontal: 2,
      marginBottom: 12
    },
    shareToggleTextCol: {
      flex: 1
    },
    shareToggleTitle: {
      ...typography.bodySmall,
      ...typography.weightBold,
      color: colors.textPrimary
    },
    shareToggleSub: {
      ...typography.caption,
      ...typography.weightRegular,
      fontSize: 11,
      color: colors.textSecondary,
      marginTop: 2
    },
    shareProofBtn: {
      ...buttons.secondaryTonal.container,
      marginTop: 10,
      flexDirection: "row",
      gap: 6
    },
    shareProofBtnShared: {
      backgroundColor: colors.successSoft
    },
    shareProofBtnText: {
      ...buttons.secondaryTonal.label
    },
    shareProofBtnTextShared: {
      color: colors.success
    },
    externalWalletCard: {
      marginTop: 12,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border
    },
    externalWalletStepText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.textPrimary,
      marginBottom: 10
    },
    externalWalletControlsRow: {
      flexDirection: "row",
      gap: 8
    },
    externalWalletOpenBtn: {
      ...buttons.primary.container,
      flex: 1,
      minHeight: 44,
      paddingVertical: 10,
      paddingHorizontal: 12
    },
    externalWalletOpenBtnText: {
      ...buttons.primary.label,
      fontSize: 13
    },
    externalWalletCancelBtn: {
      ...buttons.tertiaryDanger.container,
      paddingHorizontal: 14
    },
    externalWalletCancelBtnText: {
      ...buttons.tertiaryDanger.label
    }
  });
}
