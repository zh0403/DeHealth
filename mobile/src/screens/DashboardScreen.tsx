import {
  AdaptivePlanCycle,
  Address,
  AuthSessionMetadata,
  Bytes32,
  DailyPlan,
  DEFAULT_BASELINE_BIOMETRICS,
  ProposedPlanReview,
  WeightLogEntry,
  WeightLogEntrySchema
} from "@dehealth/shared";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  LayoutChangeEvent,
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
  AdminGovernanceModal
} from "../components/AdminGovernanceModal";
import {
  computeSpotlightScrollOffset,
  SpotlightPrepareOptions,
  SpotlightTargetRegistry
} from "../components/AppWalkthroughModal";
import { copyWalletAddressToClipboard } from "../components/ErrorNoticeModal";
import {
  applyApprovedPlanReview,
  keepCurrentPlanOnReview,
  PlanReviewModal
} from "../components/PlanReviewModal";
import { createThemedRefreshControl } from "../components/ThemedRefreshControl";
import {
  calculateAdherencePct,
  computeRollingWeightAverage,
  evaluateBiWeeklyReview,
  evaluateWeighInAdaptation,
  generate14DayPlan,
  getActiveDayIndex,
  isCycleBiWeeklyReviewDue,
  WeighInAdaptationProjection
} from "../services/adaptivePlanEngine";
import {
  buildMondayFirstMonthGrid,
  buildMondayFirstWeekGrid,
  CadenceCalendarCell,
  CalendarYearMonth,
  formatMonthYearLabel,
  formatShortMonthDay,
  formatWeekRangeLabel,
  MONDAY_FIRST_WEEKDAY_LABELS,
  resolveCycleStartDateKey,
  shiftCalendarMonth,
  shiftCalendarWeek
} from "../services/cadenceCalendar";
import { copyTextToClipboard } from "../services/clipboardService";
import {
  isLowGasEthBalance,
  L2InspectorStatus,
  L2ServiceMode
} from "../services/l2ContractService";
import { DailyTargetAssessment } from "../services/profileEngine";
import {
  formatLocalCalendarDateKey,
  makeDailyProofSignedKey,
  saveActivePlanCycle,
  saveWeightLog
} from "../storage/adaptiveStorage";
import {
  DEFAULT_GOVERNANCE_CONFIG,
  GovernanceConfig,
  resetGovernanceConfig,
  saveGovernanceConfig
} from "../storage/governanceStorage";
import { isValidPrivateKey } from "../storage/walletStorage";
import { AppIcon } from "../components/AppIcon";
import { ThemeTokens, useTheme } from "../theme";

export interface WeightLogValidationResult {
  readonly isValid: boolean;
  readonly error: string | null;
  readonly entry?: WeightLogEntry;
}

/**
 * Validates raw weight and optional body fat inputs and constructs a validated
 * `WeightLogEntry`.
 */
export function validateWeightLogInput(
  weightStr: string,
  bodyFatStr: string = "",
  note: string = "",
  timestampMs: number = Date.now()
): WeightLogValidationResult {
  const trimmedWeight = weightStr.trim();
  const parsedWeight = Number(trimmedWeight);

  if (
    trimmedWeight === "" ||
    !Number.isFinite(parsedWeight) ||
    parsedWeight < 30 ||
    parsedWeight > 300
  ) {
    return {
      isValid: false,
      error: "Weight must be a valid number between 30 and 300 kg."
    };
  }

  let bodyFatPct: number | undefined;
  const trimmedBf = bodyFatStr.trim();
  if (trimmedBf !== "") {
    const parsedBf = Number(trimmedBf);
    if (!Number.isFinite(parsedBf) || parsedBf < 2 || parsedBf > 75) {
      return {
        isValid: false,
        error: "Body fat percentage must be between 2% and 75%."
      };
    }
    bodyFatPct = Number(parsedBf.toFixed(1));
  }

  const trimmedNote = note.trim();
  const candidate: WeightLogEntry = {
    id: `wlog_${timestampMs}`,
    timestampMs,
    weightKg: Number(parsedWeight.toFixed(2)),
    ...(bodyFatPct !== undefined ? { bodyFatPct } : {}),
    ...(trimmedNote.length > 0 ? { note: trimmedNote.slice(0, 200) } : {})
  };

  const parsed = WeightLogEntrySchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      isValid: false,
      error: parsed.error.issues[0]?.message ?? "Invalid weight log entry"
    };
  }

  return {
    isValid: true,
    error: null,
    entry: parsed.data
  };
}

export interface DashboardScreenProps {
  readonly streakCount: number;
  readonly tokenBalanceDht: string;
  readonly lastProofHash: Bytes32 | null;
  readonly targetAssessment: DailyTargetAssessment;
  readonly onOpenPerksDrawer?: () => void;
  readonly activeCycle?: AdaptivePlanCycle | null;
  /** Plan for the current day of the active cycle (see getActiveDayIndex). */
  readonly todayPlan?: DailyPlan;
  readonly weightLogs?: readonly WeightLogEntry[];
  /**
   * Live adherence percentage. When omitted it is computed from the cycle's
   * completed days; there is deliberately no fixed default.
   */
  readonly adherencePct?: number;
  readonly currentTimestampMs?: number;
  readonly onLogWeightEntry?: (entry: WeightLogEntry) => Promise<void> | void;
  /**
   * Called when the user approves a review. `completedPreviousCycle` is the
   * finished cycle, so the caller can archive it to plan history.
   */
  readonly onUpdatePlanCycle?: (
    nextCycle: AdaptivePlanCycle,
    completedPreviousCycle?: AdaptivePlanCycle
  ) => Promise<void> | void;
  /** User wallet address for Arbitrum Sepolia testnet funding and display */
  readonly userAddress?: Address | null;
  readonly embeddedWalletAddress?: Address | null;
  readonly nativeEthBalance?: string | null;
  readonly boundWalletAddress?: Address | null;
  readonly isWalletMismatch?: boolean;
  readonly onImportPrivateKey?: (privateKey: string) => Promise<Address | void> | Address | void;
  /** Callback or direct function to export private key with security warning */
  readonly onExportPrivateKey?: () => Promise<string> | string;
  /** Optional transaction hash, explorer URL, and mode from L2 */
  readonly lastTxHash?: string | null;
  readonly lastExplorerUrl?: string | null;
  readonly lastClaimMode?: L2ServiceMode | null;
  /** Protocol governance configuration and inspector modal overrides */
  readonly governanceConfig?: GovernanceConfig;
  readonly onUpdateGovernanceConfig?: (config: GovernanceConfig) => void;
  readonly initialGovernanceModalOpen?: boolean;
  readonly initialInspectorStatus?: L2InspectorStatus | null;
  readonly loadInspectorStatus?: (userAddress: Address) => Promise<L2InspectorStatus>;
  readonly proofSignedMap?: Readonly<Record<string, boolean>>;
  readonly authSession?: AuthSessionMetadata | null;
  readonly onSignOut?: () => Promise<void> | void;
  readonly onOpenWalkthrough?: () => void;
  readonly onRefresh?: () => Promise<void> | void;
  readonly onError?: (error: unknown) => void;
  readonly spotlightRegistry?: SpotlightTargetRegistry | null;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  streakCount,
  tokenBalanceDht,
  lastProofHash,
  targetAssessment,
  onOpenPerksDrawer,
  activeCycle: externalCycle,
  todayPlan,
  weightLogs: externalWeightLogs,
  adherencePct: adherencePctProp,
  currentTimestampMs,
  onLogWeightEntry,
  onUpdatePlanCycle,
  userAddress,
  embeddedWalletAddress = null,
  nativeEthBalance = null,
  boundWalletAddress = null,
  isWalletMismatch = false,
  onImportPrivateKey,
  onExportPrivateKey,
  lastTxHash,
  lastExplorerUrl,
  lastClaimMode = null,
  governanceConfig: externalGovernanceConfig,
  onUpdateGovernanceConfig,
  initialGovernanceModalOpen = false,
  initialInspectorStatus = null,
  loadInspectorStatus,
  proofSignedMap = {},
  authSession = null,
  onSignOut,
  onOpenWalkthrough,
  onRefresh,
  onError,
  spotlightRegistry = null
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const scrollViewRef = useRef<ScrollView | null>(null);
  const scrollViewportHeightRef = useRef<number>(540);
  const heroStatsOffsetYRef = useRef<number>(0);
  const heroStatsHeightRef = useRef<number>(198);
  const weightCardOffsetYRef = useRef<number>(220);
  const weightAnchorLocalYRef = useRef<number>(16);
  const weightAnchorHeightRef = useRef<number>(100);
  const cadenceCardOffsetYRef = useRef<number>(540);
  const cadenceCardHeightRef = useRef<number>(212);
  const walletCardOffsetYRef = useRef<number>(920);
  const walletAnchorLocalYRef = useRef<number>(16);
  const walletAnchorHeightRef = useRef<number>(142);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const isMountedRef = useRef<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const isRefreshingRef = useRef<boolean>(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleRefresh = async (): Promise<void> => {
    if (!onRefresh || isRefreshingRef.current || isRefreshing) {
      return;
    }
    isRefreshingRef.current = true;
    setIsRefreshing(true);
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
  const isLiveClaim = lastClaimMode === "live";
  const [localGovernanceConfig, setLocalGovernanceConfig] =
    useState<GovernanceConfig>(
      externalGovernanceConfig ?? DEFAULT_GOVERNANCE_CONFIG
    );
  const effectiveGovernanceConfig =
    externalGovernanceConfig ?? localGovernanceConfig;
  const [isGovernanceModalOpen, setIsGovernanceModalOpen] = useState<boolean>(
    initialGovernanceModalOpen
  );
  const initialTimestampRef = useRef<number>(currentTimestampMs ?? Date.now());
  const defaultCycle = useMemo<AdaptivePlanCycle>(() => {
    return generate14DayPlan(
      DEFAULT_BASELINE_BIOMETRICS,
      initialTimestampRef.current
    );
  }, []);

  const [localCycle, setLocalCycle] = useState<AdaptivePlanCycle>(
    externalCycle ?? defaultCycle
  );
  const [localWeightLogs, setLocalWeightLogs] = useState<readonly WeightLogEntry[]>(
    externalWeightLogs ?? []
  );

  const effectiveCycle = externalCycle ?? localCycle;
  const effectiveWeightLogs = externalWeightLogs ?? localWeightLogs;
  const nowMs = currentTimestampMs ?? Date.now();
  const adherencePct =
    adherencePctProp ?? calculateAdherencePct(effectiveCycle, nowMs);

  const activeDayIndex = useMemo<number>(
    () => getActiveDayIndex(effectiveCycle.startDateMs, nowMs),
    [effectiveCycle.startDateMs, nowMs]
  );

  const effectiveTodayPlan = useMemo<DailyPlan | undefined>(
    () => todayPlan ?? effectiveCycle.dailyPlans[activeDayIndex],
    [todayPlan, effectiveCycle.dailyPlans, activeDayIndex]
  );

  const ringProgress = useMemo<{ readonly pct: number; readonly label: string }>(() => {
    if (!effectiveTodayPlan) {
      return { pct: 0, label: "No plan today" };
    }
    const dayIdx = Math.max(0, effectiveTodayPlan.dayNumber - 1);
    const isProofSignedToday = Boolean(
      effectiveCycle.id.trim().length > 0 &&
        proofSignedMap[makeDailyProofSignedKey(effectiveCycle.id, dayIdx)]
    );
    if (effectiveTodayPlan.completed || isProofSignedToday) {
      return { pct: 100, label: "Ring Closed" };
    }
    const total = effectiveTodayPlan.exercises.length;
    const done = effectiveTodayPlan.exercises.filter((ex) => ex.completed).length;
    return {
      pct: total === 0 ? 0 : Math.round((done / total) * 100),
      label: `Day ${effectiveTodayPlan.dayNumber} of 14`
    };
  }, [effectiveTodayPlan, effectiveCycle.id, proofSignedMap]);

  const sortedWeightLogs = useMemo<readonly WeightLogEntry[]>(() => {
    return [...effectiveWeightLogs].sort(
      (a, b) => a.timestampMs - b.timestampMs
    );
  }, [effectiveWeightLogs]);

  const latestWeightEntry =
    sortedWeightLogs.length > 0
      ? sortedWeightLogs[sortedWeightLogs.length - 1]!
      : null;
  const latestWeightKg =
    latestWeightEntry?.weightKg ?? effectiveCycle.baselineBiometrics.weightKg;
  const latestBodyFatPct =
    latestWeightEntry?.bodyFatPct ??
    effectiveCycle.baselineBiometrics.bodyFatPct;

  const [isWeightModalOpen, setIsWeightModalOpen] = useState<boolean>(false);
  const [weightInputStr, setWeightInputStr] = useState<string>(
    String(latestWeightKg)
  );
  const [bodyFatInputStr, setBodyFatInputStr] = useState<string>(
    latestBodyFatPct !== undefined ? String(latestBodyFatPct) : ""
  );
  const [weightNoteStr, setWeightNoteStr] = useState<string>("");
  const [weightError, setWeightError] = useState<string | null>(null);
  const [weightFeedback, setWeightFeedback] = useState<string | null>(null);
  const [isSubmittingWeight, setIsSubmittingWeight] = useState<boolean>(false);
  const isSubmittingWeightRef = useRef<boolean>(false);

  const [isReviewModalOpen, setIsReviewModalOpen] = useState<boolean>(false);
  const [reviewActionNotice, setReviewActionNotice] = useState<string | null>(null);
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const isSubmittingReviewRef = useRef<boolean>(false);

  const [isWalletKeyModalOpen, setIsWalletKeyModalOpen] = useState<boolean>(false);
  const [isModalKeyRevealed, setIsModalKeyRevealed] = useState<boolean>(false);
  const [exportedPrivateKey, setExportedPrivateKey] = useState<string | null>(null);
  const [isExportingKey, setIsExportingKey] = useState<boolean>(false);
  const [importKeyInput, setImportKeyInput] = useState<string>("");
  const [importKeyError, setImportKeyError] = useState<string | null>(null);
  const [walletKeyModalFeedback, setWalletKeyModalFeedback] = useState<string | null>(null);
  const [isImportingKey, setIsImportingKey] = useState<boolean>(false);
  const isImportingKeyRef = useRef<boolean>(false);
  const [walletFeedback, setWalletFeedback] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);
  const isSigningOutRef = useRef<boolean>(false);

  const isExternalSession =
    authSession?.authMethod === "metamask" ||
    authSession?.authMethod === "walletconnect";
  const externalWalletProviderLabel =
    authSession?.authMethod === "metamask" ? "MetaMask" : "WalletConnect";
  const activeWalletAddress = userAddress ?? embeddedWalletAddress ?? null;
  const effectiveUserAddress = (activeWalletAddress ??
    "0x0000000000000000000000000000000000000000") as Address;
  const hasWalletMismatch =
    !isExternalSession &&
    Boolean(
      isWalletMismatch ||
        (boundWalletAddress &&
          activeWalletAddress &&
          boundWalletAddress.toLowerCase() !== activeWalletAddress.toLowerCase())
    );
  const isLowGas = !isExternalSession && isLowGasEthBalance(nativeEthBalance);
  const authMethodBadgeLabel =
    authSession?.authMethod === "google"
      ? "Google OAuth"
      : authSession?.authMethod === "metamask"
        ? "MetaMask"
        : authSession?.authMethod === "walletconnect"
          ? "WalletConnect"
          : "Local Session";

  const handleSaveGovernanceParameters = async (
    nextConfig: GovernanceConfig
  ): Promise<void> => {
    let persisted = nextConfig;
    try {
      persisted = await saveGovernanceConfig(nextConfig);
    } catch {
      // Non-fatal in preview environments without initialized vault storage
    }
    setLocalGovernanceConfig(persisted);
    if (onUpdateGovernanceConfig) {
      onUpdateGovernanceConfig(persisted);
    }
  };

  const handleResetGovernanceParameters = async (): Promise<void> => {
    let restored = DEFAULT_GOVERNANCE_CONFIG;
    try {
      restored = await resetGovernanceConfig();
    } catch {
      // Non-fatal in preview environments without initialized vault storage
    }
    setLocalGovernanceConfig(restored);
    if (onUpdateGovernanceConfig) {
      onUpdateGovernanceConfig(restored);
    }
  };

  const handleCopy = async (text: string, label: string): Promise<void> => {
    const copied = await copyWalletAddressToClipboard(text);
    setWalletFeedback(
      copied
        ? `${label} copied to clipboard!`
        : `${label} selected. Copy via keyboard or long press.`
    );
  };

  const handleSignOutPress = async (): Promise<void> => {
    if (!onSignOut || isSigningOutRef.current || isSigningOut) {
      return;
    }
    isSigningOutRef.current = true;
    setIsSigningOut(true);
    try {
      await Promise.resolve(onSignOut());
    } catch (err: unknown) {
      onErrorRef.current?.(err);
    } finally {
      isSigningOutRef.current = false;
      setIsSigningOut(false);
    }
  };

  const handleOpenWalletKeyModal = (): void => {
    setIsModalKeyRevealed(false);
    setImportKeyInput("");
    setImportKeyError(null);
    setWalletKeyModalFeedback(null);
    setIsWalletKeyModalOpen(true);
  };

  const handleCloseWalletKeyModal = (): void => {
    setIsWalletKeyModalOpen(false);
    setIsModalKeyRevealed(false);
    setImportKeyInput("");
    setImportKeyError(null);
  };

  const handleToggleModalPrivateKey = async (): Promise<void> => {
    if (isModalKeyRevealed) {
      setIsModalKeyRevealed(false);
      return;
    }
    if (!onExportPrivateKey) {
      setWalletKeyModalFeedback("Private key export is not configured in this runtime.");
      return;
    }
    setIsExportingKey(true);
    try {
      const key = await onExportPrivateKey();
      setExportedPrivateKey(key);
      setIsModalKeyRevealed(true);
      setWalletKeyModalFeedback("Private key retrieved from device SecureStore.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to export private key";
      setWalletKeyModalFeedback(`Export error: ${msg}`);
      onErrorRef.current?.(err);
    } finally {
      setIsExportingKey(false);
    }
  };

  const handleImportPrivateKeySubmit = async (): Promise<void> => {
    if (isImportingKeyRef.current || isImportingKey) {
      return;
    }
    const trimmed = importKeyInput.trim();
    const normalized = /^[0-9a-fA-F]{64}$/.test(trimmed)
      ? `0x${trimmed}`
      : trimmed;

    if (!isValidPrivateKey(normalized)) {
      setImportKeyError(
        "Invalid private key. Enter a valid 64-character hex key (with or without 0x prefix)."
      );
      return;
    }
    if (!onImportPrivateKey) {
      setImportKeyError("Private key import is not configured in this runtime.");
      return;
    }

    setImportKeyError(null);
    isImportingKeyRef.current = true;
    setIsImportingKey(true);
    try {
      await Promise.resolve(onImportPrivateKey(normalized));
      setImportKeyInput("");
      setExportedPrivateKey(null);
      setIsModalKeyRevealed(false);
      setWalletKeyModalFeedback("Private key imported into secure storage.");
      setWalletFeedback("Embedded wallet private key updated in SecureStore.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to import private key";
      setImportKeyError(msg);
      onErrorRef.current?.(err);
    } finally {
      isImportingKeyRef.current = false;
      setIsImportingKey(false);
    }
  };

  const evaluationNowMs = Math.max(nowMs, latestWeightEntry?.timestampMs ?? 0);

  const reviewDue = useMemo<boolean>(() => {
    return isCycleBiWeeklyReviewDue(effectiveCycle, evaluationNowMs);
  }, [effectiveCycle, evaluationNowMs]);

  const rollingAvgWeight = useMemo<number | null>(() => {
    return computeRollingWeightAverage(effectiveWeightLogs, evaluationNowMs);
  }, [effectiveWeightLogs, evaluationNowMs]);

  const adaptationProjection = useMemo<WeighInAdaptationProjection>(() => {
    return evaluateWeighInAdaptation(
      effectiveCycle,
      effectiveWeightLogs,
      evaluationNowMs
    );
  }, [effectiveCycle, effectiveWeightLogs, evaluationNowMs]);

  const [isMonthCalendarExpanded, setIsMonthCalendarExpanded] =
    useState<boolean>(false);

  useEffect(() => {
    if (!spotlightRegistry) {
      return;
    }
    spotlightRegistry.registerPreparer(
      "dashboard-hero-stats",
      (_targetId, options?: SpotlightPrepareOptions) => {
        const targetY = computeSpotlightScrollOffset({
          targetOffsetY: heroStatsOffsetYRef.current,
          targetHeight: heroStatsHeightRef.current,
          scrollViewportHeight: scrollViewportHeightRef.current,
          preferredZone: options?.scrollZone ?? "upper",
          minTooltipClearancePx: options?.minTooltipClearancePx
        });
        scrollViewRef.current?.scrollTo?.({ y: targetY, animated: true });
      }
    );
    spotlightRegistry.registerPreparer(
      "dashboard-weight-log",
      (_targetId, options?: SpotlightPrepareOptions) => {
        const targetY = computeSpotlightScrollOffset({
          targetOffsetY:
            weightCardOffsetYRef.current + weightAnchorLocalYRef.current,
          targetHeight: weightAnchorHeightRef.current,
          scrollViewportHeight: scrollViewportHeightRef.current,
          preferredZone: options?.scrollZone ?? "upper",
          minTooltipClearancePx: options?.minTooltipClearancePx
        });
        scrollViewRef.current?.scrollTo?.({ y: targetY, animated: true });
      }
    );
    spotlightRegistry.registerPreparer(
      "dashboard-cadence-calendar",
      (_targetId, options?: SpotlightPrepareOptions) => {
        // Keep the calendar in its compact 7-day Week view so cutout height
        // always leaves >= 240px tooltip clearance on 640px-780px screens.
        setIsMonthCalendarExpanded(false);
        const targetY = computeSpotlightScrollOffset({
          targetOffsetY: cadenceCardOffsetYRef.current,
          targetHeight: Math.min(cadenceCardHeightRef.current, 224),
          scrollViewportHeight: scrollViewportHeightRef.current,
          preferredZone: options?.scrollZone ?? "upper",
          minTooltipClearancePx: options?.minTooltipClearancePx
        });
        scrollViewRef.current?.scrollTo?.({ y: targetY, animated: true });
      }
    );
    spotlightRegistry.registerPreparer(
      "dashboard-wallet-card",
      (_targetId, options?: SpotlightPrepareOptions) => {
        const targetY = computeSpotlightScrollOffset({
          targetOffsetY:
            walletCardOffsetYRef.current + walletAnchorLocalYRef.current,
          targetHeight: walletAnchorHeightRef.current,
          scrollViewportHeight: scrollViewportHeightRef.current,
          preferredZone: options?.scrollZone ?? "lower",
          minTooltipClearancePx: options?.minTooltipClearancePx
        });
        scrollViewRef.current?.scrollTo?.({ y: targetY, animated: true });
      }
    );
    return () => {
      spotlightRegistry.registerPreparer("dashboard-hero-stats", null);
      spotlightRegistry.registerPreparer("dashboard-weight-log", null);
      spotlightRegistry.registerPreparer("dashboard-cadence-calendar", null);
      spotlightRegistry.registerPreparer("dashboard-wallet-card", null);
    };
  }, [spotlightRegistry]);
  const [displayedWeekAnchorDate, setDisplayedWeekAnchorDate] =
    useState<string>(() => formatLocalCalendarDateKey(nowMs));
  const [displayedMonth, setDisplayedMonth] = useState<CalendarYearMonth>(() => {
    const initialDate = new Date(nowMs);
    return {
      year: initialDate.getFullYear(),
      month: initialDate.getMonth()
    };
  });

  const cycleStartDateKey = useMemo<string>(() => {
    return resolveCycleStartDateKey(effectiveCycle);
  }, [effectiveCycle]);

  const weekCadenceCells = useMemo<readonly CadenceCalendarCell[]>(() => {
    return buildMondayFirstWeekGrid(
      effectiveCycle,
      nowMs,
      proofSignedMap,
      displayedWeekAnchorDate
    );
  }, [effectiveCycle, nowMs, proofSignedMap, displayedWeekAnchorDate]);

  const monthCadenceRows = useMemo<
    readonly (readonly CadenceCalendarCell[])[]
  >(() => {
    if (!isMonthCalendarExpanded) {
      return [];
    }
    return buildMondayFirstMonthGrid({
      year: displayedMonth.year,
      month: displayedMonth.month,
      cycle: effectiveCycle,
      nowMs,
      proofSignedMap
    });
  }, [
    isMonthCalendarExpanded,
    displayedMonth.year,
    displayedMonth.month,
    effectiveCycle,
    nowMs,
    proofSignedMap
  ]);

  const proposedReview = useMemo<ProposedPlanReview>(() => {
    const baseReview = evaluateBiWeeklyReview(
      effectiveCycle,
      effectiveWeightLogs,
      adherencePct,
      evaluationNowMs
    );
    if (!reviewDue) {
      return baseReview;
    }
    return {
      ...baseReview,
      weightChangeKg: adaptationProjection.rollingWeightDeltaKg,
      rollingAverageWeightKg:
        adaptationProjection.rollingAverageWeightKg ?? latestWeightKg,
      proposedDailyCalories: adaptationProjection.projectedDailyCalories,
      calorieAdjustment: adaptationProjection.calorieDeltaFromCurrent,
      proposedMacroSplit: adaptationProjection.projectedMacroSplit,
      rationale: adaptationProjection.summaryMessage
    };
  }, [
    effectiveCycle,
    effectiveWeightLogs,
    adherencePct,
    evaluationNowMs,
    reviewDue,
    adaptationProjection,
    latestWeightKg
  ]);

  const handleOpenWeightModal = (): void => {
    setWeightInputStr(String(latestWeightKg));
    setBodyFatInputStr(
      latestBodyFatPct !== undefined ? String(latestBodyFatPct) : ""
    );
    setWeightNoteStr("");
    setWeightError(null);
    setIsWeightModalOpen(true);
  };

  const handleSaveWeightLog = async (): Promise<void> => {
    if (isSubmittingWeightRef.current || isSubmittingWeight) {
      return;
    }
    const entryTimestampMs =
      currentTimestampMs !== undefined ? currentTimestampMs : Date.now();
    const result = validateWeightLogInput(
      weightInputStr,
      bodyFatInputStr,
      weightNoteStr,
      entryTimestampMs
    );

    if (!result.isValid || !result.entry) {
      setWeightError(result.error);
      return;
    }

    isSubmittingWeightRef.current = true;
    setIsSubmittingWeight(true);
    setWeightError(null);
    const entry = result.entry;

    try {
      if (onLogWeightEntry) {
        await Promise.resolve(onLogWeightEntry(entry));
      }
      try {
        await saveWeightLog(entry);
      } catch {
        // Non-fatal in preview environments without initialized vault storage
      }
      const nextLogs = [
        ...effectiveWeightLogs.filter((item) => item.id !== entry.id),
        entry
      ].sort((a, b) => a.timestampMs - b.timestampMs);
      setLocalWeightLogs(nextLogs);
      const nextAvg =
        computeRollingWeightAverage(
          nextLogs,
          Math.max(evaluationNowMs, entry.timestampMs)
        ) ?? entry.weightKg;
      setWeightFeedback(
        `Saved weigh-in: ${entry.weightKg} kg (7-day rolling avg: ${nextAvg} kg • today's targets & logged progress unchanged)`
      );
      setIsWeightModalOpen(false);
      setWeightNoteStr("");
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to save weigh-in.";
      setWeightError(msg);
      onErrorRef.current?.(err);
    } finally {
      isSubmittingWeightRef.current = false;
      setIsSubmittingWeight(false);
    }
  };

  const handleApproveReview = async (
    review: ProposedPlanReview
  ): Promise<void> => {
    if (!reviewDue || isSubmittingReviewRef.current || isSubmittingReview) {
      return;
    }
    isSubmittingReviewRef.current = true;
    setIsSubmittingReview(true);
    try {
      const { nextCycle, completedPreviousCycle } = applyApprovedPlanReview(
        effectiveCycle,
        review,
        nowMs
      );
      if (onUpdatePlanCycle) {
        await Promise.resolve(onUpdatePlanCycle(nextCycle, completedPreviousCycle));
      }
      try {
        await saveActivePlanCycle(nextCycle);
      } catch {
        // Non-fatal in preview environments without initialized vault storage
      }
      setLocalCycle(nextCycle);
      setIsReviewModalOpen(false);
      setReviewActionNotice(
        `Approved Cycle #${nextCycle.cycleNumber}: ${nextCycle.targetDailyCalories} kcal/day (${nextCycle.targetDailyProteinGrams}g P / ${nextCycle.targetDailyCarbsGrams}g C / ${nextCycle.targetDailyFatGrams}g F)`
      );
    } catch (err: unknown) {
      onErrorRef.current?.(err);
    } finally {
      isSubmittingReviewRef.current = false;
      setIsSubmittingReview(false);
    }
  };

  const handleKeepCurrentPlan = async (review: ProposedPlanReview): Promise<void> => {
    if (!reviewDue || isSubmittingReviewRef.current || isSubmittingReview) {
      return;
    }
    isSubmittingReviewRef.current = true;
    setIsSubmittingReview(true);
    try {
      const { preservedCycle, completedPreviousCycle } = keepCurrentPlanOnReview(
        effectiveCycle,
        review,
        nowMs
      );
      if (onUpdatePlanCycle) {
        await Promise.resolve(
          onUpdatePlanCycle(preservedCycle, completedPreviousCycle)
        );
      }
      try {
        await saveActivePlanCycle(preservedCycle);
      } catch {
        // Non-fatal in preview environments without initialized vault storage
      }
      setLocalCycle(preservedCycle);
      setIsReviewModalOpen(false);
      setReviewActionNotice(
        `Kept current targets (${preservedCycle.targetDailyCalories} kcal/day). Started Cycle #${preservedCycle.cycleNumber}.`
      );
    } catch (err: unknown) {
      onErrorRef.current?.(err);
    } finally {
      isSubmittingReviewRef.current = false;
      setIsSubmittingReview(false);
    }
  };

  const cycleDayNumber = Math.min(14, Math.max(1, activeDayIndex + 1));
  const rollingDeltaDisplay = `${adaptationProjection.rollingWeightDeltaKg > 0 ? "+" : ""}${adaptationProjection.rollingWeightDeltaKg.toFixed(2)} kg`;
  const fatiguePctDisplay = Math.round(
    (1 - targetAssessment.scalingFactorApplied) * 100
  );

  const handleScrollViewportLayout = (event: LayoutChangeEvent): void => {
    const height = event?.nativeEvent?.layout?.height;
    if (typeof height === "number" && Number.isFinite(height) && height > 0) {
      scrollViewportHeightRef.current = height;
    }
  };

  return (
    <ScrollView
      ref={scrollViewRef}
      onLayout={handleScrollViewportLayout}
      style={styles.container}
      contentContainerStyle={styles.scrollContent}
      refreshControl={createThemedRefreshControl({
        refreshing: isRefreshing,
        onRefresh: onRefresh ? handleRefresh : undefined,
        theme,
        testID: "dashboard-refresh-control"
      })}
    >
      {/* Editorial Screen Header */}
      <View style={styles.screenHeader}>
        <Text style={styles.title}>Dashboard</Text>
        <View style={styles.cycleHeaderPill}>
          <Text style={styles.cycleHeaderPillText}>
            Cycle #{effectiveCycle.cycleNumber} • Day {cycleDayNumber} of 14
          </Text>
        </View>
      </View>

      {/* Non-Intrusive 14-Day Bi-Weekly Check-In Due Banner */}
      {reviewDue ? (
        <View style={styles.biWeeklyBanner}>
          <View style={styles.biWeeklyBannerTextCol}>
            <Text style={styles.biWeeklyBannerTag}>
              BI-WEEKLY CHECK-IN DUE (14 DAYS ELAPSED)
            </Text>
            <Text style={styles.biWeeklyBannerTitle}>
              Cycle #{effectiveCycle.cycleNumber} Adaptation Ready
            </Text>
            <Text style={styles.biWeeklyBannerSub}>
              Proposed: {proposedReview.currentDailyCalories} →{" "}
              {proposedReview.proposedDailyCalories} kcal/day based on your 7-day
              rolling weight trend.
            </Text>
          </View>
          <Pressable
            style={styles.biWeeklyReviewBtn}
            onPress={() => {
              setIsReviewModalOpen(true);
            }}
          >
            <Text style={styles.biWeeklyReviewBtnText}>Review ›</Text>
          </Pressable>
        </View>
      ) : null}

      {reviewActionNotice ? (
        <View style={styles.noticePill}>
          <Text style={styles.noticePillText}>✓ {reviewActionNotice}</Text>
        </View>
      ) : null}

      {/* Editorial Hero Stats Grid + Daily Habit Ring */}
      <View
        collapsable={false}
        ref={spotlightRegistry?.registerTarget("dashboard-hero-stats")}
        onLayout={(event) => {
          const layout = event?.nativeEvent?.layout;
          if (layout && Number.isFinite(layout.y) && Number.isFinite(layout.height)) {
            heroStatsOffsetYRef.current = layout.y;
            if (layout.height > 0) {
              heroStatsHeightRef.current = layout.height;
            }
          }
        }}
        style={styles.heroCard}
      >
        <View style={styles.heroTopRow}>
          <View style={styles.ringCompactWrap}>
            <View
              style={[
                styles.outerGlowRing,
                ringProgress.pct >= 100 ? styles.outerGlowRingComplete : null
              ]}
            >
              <View style={styles.innerGlowRing}>
                <Text style={styles.ringPercentText}>{ringProgress.pct}%</Text>
                <Text style={styles.ringSubtext}>{ringProgress.label}</Text>
              </View>
            </View>
          </View>

          <View style={styles.heroStatsGrid}>
            <View style={styles.heroStatTile}>
              <Text style={styles.heroStatLabel}>Cycle Day</Text>
              <Text style={styles.heroStatValue}>Day {cycleDayNumber}/14</Text>
            </View>
            <View style={styles.heroStatTile}>
              <Text style={styles.heroStatLabel}>Active Streak</Text>
              <Text style={[styles.heroStatValue, styles.heroStatStreak]}>
                {streakCount}d
              </Text>
            </View>
            <View style={styles.heroStatTile}>
              <Text style={styles.heroStatLabel}>$DHT Balance</Text>
              <Text style={[styles.heroStatValue, styles.heroStatAccent]}>
                {tokenBalanceDht}
              </Text>
            </View>
            <View style={styles.heroStatTile}>
              <Text style={styles.heroStatLabel}>Goal</Text>
              <Text style={styles.heroStatValue}>
                {effectiveCycle.goal.charAt(0).toUpperCase() +
                  effectiveCycle.goal.slice(1)}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.ringStatsRow}>
          <View style={styles.ringStatItem}>
            <Text style={styles.ringStatValue}>
              {targetAssessment.adjustedSteps.toLocaleString()}
            </Text>
            <Text style={styles.ringStatLabel}>Goal Steps</Text>
          </View>
          <View style={styles.ringDivider} />
          <View style={styles.ringStatItem}>
            <Text style={styles.ringStatValue}>
              {targetAssessment.adjustedActiveMinutes}m
            </Text>
            <Text style={styles.ringStatLabel}>Active Target</Text>
          </View>
          <View style={styles.ringDivider} />
          <View style={styles.ringStatItem}>
            <Text style={styles.ringStatValue}>{Math.round(adherencePct)}%</Text>
            <Text style={styles.ringStatLabel}>Adherence</Text>
          </View>
        </View>
      </View>

      {/* Morning Weight Log & Rolling Adaptation Card */}
      <View
        onLayout={(event) => {
          const y = event?.nativeEvent?.layout?.y;
          if (typeof y === "number" && Number.isFinite(y)) {
            weightCardOffsetYRef.current = y;
          }
        }}
        style={styles.card}
      >
        <View
          collapsable={false}
          ref={spotlightRegistry?.registerTarget("dashboard-weight-log")}
          onLayout={(event) => {
            const layout = event?.nativeEvent?.layout;
            if (layout && Number.isFinite(layout.y) && Number.isFinite(layout.height)) {
              weightAnchorLocalYRef.current = layout.y;
              if (layout.height > 0) {
                weightAnchorHeightRef.current = layout.height;
              }
            }
          }}
          style={styles.weightSummaryAnchor}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={styles.label}>Morning Weight Log</Text>
            <View
              style={[
                styles.trendDeltaPill,
                adaptationProjection.rollingWeightDeltaKg === 0
                  ? styles.trendDeltaNeutral
                  : styles.trendDeltaActive
              ]}
            >
              <Text
                style={[
                  styles.trendDeltaText,
                  adaptationProjection.rollingWeightDeltaKg === 0
                    ? styles.trendDeltaTextNeutral
                    : styles.trendDeltaTextActive
                ]}
              >
                {rollingDeltaDisplay}
              </Text>
            </View>
          </View>

          <View style={styles.weightMetricsRow}>
            <View style={styles.weightMetricBox}>
              <Text style={styles.weightMetricLabel}>Latest Weight</Text>
              <Text style={styles.weightMetricVal}>{latestWeightKg} kg</Text>
            </View>
            <View style={styles.weightMetricBox}>
              <Text style={styles.weightMetricLabel}>7-Day Rolling Avg</Text>
              <Text style={styles.weightMetricVal}>
                {rollingAvgWeight !== null
                  ? `${rollingAvgWeight} kg`
                  : `${latestWeightKg} kg`}
              </Text>
            </View>
            <View style={styles.weightMetricBox}>
              <Text style={styles.weightMetricLabel}>Daily Target</Text>
              <Text style={styles.weightMetricVal}>
                {effectiveCycle.targetDailyCalories} kcal
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.adaptationGuardBox}>
          <Text style={styles.adaptationGuardTag}>
            {!reviewDue
              ? "7-Day Rolling Adaptation • Mid-Cycle Guard"
              : "7-Day Rolling Adaptation • Review Ready"}
          </Text>
          <Text style={styles.adaptationGuardMetric}>
            Rolling Delta: {rollingDeltaDisplay} • Projected:{" "}
            {adaptationProjection.projectedDailyCalories} kcal/day (TDEE{" "}
            {adaptationProjection.baselineTdee} kcal)
          </Text>
          <Text style={styles.adaptationGuardText}>
            {adaptationProjection.summaryMessage}
          </Text>
        </View>

        {weightFeedback ? (
          <View style={styles.weightSavedRow}>
            <AppIcon name="lock" size={12} color={theme.colors.success} />
            <Text style={styles.weightSavedNotice}>{weightFeedback}</Text>
          </View>
        ) : null}

        <View style={styles.weightActionsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Log Weight / Biometrics"
            style={styles.logWeightPrimaryBtn}
            onPress={handleOpenWeightModal}
          >
            <Text style={styles.logWeightPrimaryBtnText}>
              Log Weight / Biometrics
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="14-Day Plan Review"
            accessibilityState={{ disabled: !reviewDue }}
            disabled={!reviewDue}
            style={[
              styles.openReviewSecondaryBtn,
              !reviewDue ? styles.openReviewSecondaryBtnDisabled : null
            ]}
            onPress={() => {
              if (reviewDue) {
                setIsReviewModalOpen(true);
              }
            }}
          >
            <Text
              style={[
                styles.openReviewSecondaryBtnText,
                !reviewDue ? styles.openReviewSecondaryBtnTextDisabled : null
              ]}
            >
              14-Day Review
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Collapsible Monday-First 7-Day ↔ Month Consistency Cadence */}
      <View
        collapsable={false}
        ref={spotlightRegistry?.registerTarget("dashboard-cadence-calendar")}
        onLayout={(event) => {
          const layout = event?.nativeEvent?.layout;
          if (layout && Number.isFinite(layout.y) && Number.isFinite(layout.height)) {
            cadenceCardOffsetYRef.current = layout.y;
            if (layout.height > 0) {
              cadenceCardHeightRef.current = layout.height;
            }
          }
        }}
        style={styles.card}
      >
        {/* Row 1: Fixed Title + Top-Right Toggle Pill (zero coordinate shift) */}
        <View testID="cadence-header-row-1" style={styles.cadenceHeaderRowPrimary}>
          <Text
            style={[styles.label, styles.cadenceHeaderTitle]}
            numberOfLines={1}
          >
            {isMonthCalendarExpanded
              ? "Consistency Calendar"
              : "7-Day Consistency Cadence"}
          </Text>
          <Pressable
            testID="cadence-view-toggle"
            accessibilityRole="button"
            accessibilityLabel={
              isMonthCalendarExpanded
                ? "Collapse to 7-Day Week View"
                : "Expand to Month Calendar View"
            }
            style={({ pressed }) => [
              styles.cadenceTogglePill,
              pressed ? styles.btnPressed : null
            ]}
            onPress={() => {
              setIsMonthCalendarExpanded((prev) => {
                const next = !prev;
                if (next) {
                  const current = new Date(nowMs);
                  setDisplayedMonth({
                    year: current.getFullYear(),
                    month: current.getMonth()
                  });
                } else {
                  setDisplayedWeekAnchorDate(formatLocalCalendarDateKey(nowMs));
                }
                return next;
              });
            }}
          >
            <Text style={styles.cadenceToggleText}>
              {isMonthCalendarExpanded ? "Week" : "Month"}
            </Text>
            <AppIcon
              name={isMonthCalendarExpanded ? "chevron-up" : "chevron-down"}
              size={12}
              color={theme.colors.accent}
            />
          </Pressable>
        </View>

        {/* Row 2: Secondary Metadata Row (Cycle Start + Days Active) */}
        <View testID="cadence-header-row-2" style={styles.cadenceHeaderRowMeta}>
          <View testID="cadence-cycle-start-pill" style={styles.cycleStartSubRow}>
            <AppIcon name="calendar" size={12} color={theme.colors.accent} />
            <Text style={styles.cycleStartSubText}>
              Cycle Start: {formatShortMonthDay(cycleStartDateKey)}
            </Text>
          </View>
          <View testID="cadence-days-active-badge" style={styles.streakBadgeRow}>
            <AppIcon name="zap" size={12} color={theme.colors.streak} />
            <Text style={styles.streakIndicator}>
              {streakCount} Days Active
            </Text>
          </View>
        </View>

        {!isMonthCalendarExpanded ? (
          <View>
            <View style={styles.monthNavRow}>
              <Pressable
                testID="cadence-prev-week"
                accessibilityRole="button"
                accessibilityLabel="Previous Week"
                style={({ pressed }) => [
                  styles.monthNavBtn,
                  pressed ? styles.btnPressed : null
                ]}
                onPress={() => {
                  setDisplayedWeekAnchorDate((prev) =>
                    shiftCalendarWeek(prev, -1)
                  );
                }}
              >
                <AppIcon
                  name="chevron-left"
                  size={15}
                  color={theme.colors.textPrimary}
                />
              </Pressable>

              <Text
                testID="cadence-week-range-label"
                style={styles.monthNavLabel}
              >
                {formatWeekRangeLabel(weekCadenceCells)}
              </Text>

              <Pressable
                testID="cadence-next-week"
                accessibilityRole="button"
                accessibilityLabel="Next Week"
                style={({ pressed }) => [
                  styles.monthNavBtn,
                  pressed ? styles.btnPressed : null
                ]}
                onPress={() => {
                  setDisplayedWeekAnchorDate((prev) =>
                    shiftCalendarWeek(prev, 1)
                  );
                }}
              >
                <AppIcon
                  name="chevron-right"
                  size={15}
                  color={theme.colors.textPrimary}
                />
              </Pressable>
            </View>

            <View testID="cadence-week-grid" style={styles.consistencyRow}>
              {weekCadenceCells.map((cell) => {
                return (
                  <View
                    key={cell.date}
                    testID={`cadence-day-${cell.date}`}
                    accessibilityLabel={`Cadence ${cell.weekdayLabel} ${cell.date}${cell.isToday ? " Today" : ""}${cell.isCompleted ? " Completed" : ""}`}
                    style={styles.dayColumn}
                  >
                    <Text
                      style={[
                        styles.dayLabel,
                        cell.isToday ? styles.todayLabel : null
                      ]}
                    >
                      {cell.weekdayLabel}
                    </Text>
                    <View
                      style={[
                        styles.dayDot,
                        cell.isCompleted
                          ? styles.dayDotCompleted
                          : styles.dayDotMissed,
                        cell.isCycleStart ? styles.dayDotCycleStart : null,
                        cell.isToday ? styles.todayDotBorder : null,
                        cell.isFuture && !cell.isCompleted
                          ? styles.dayDotFuture
                          : null
                      ]}
                    >
                      {cell.isCompleted ? (
                        <AppIcon
                          name="check"
                          size={14}
                          color={theme.colors.streak}
                        />
                      ) : (
                        <Text
                          style={[
                            styles.dayDotNumber,
                            cell.isToday ? styles.dayDotNumberToday : null,
                            cell.isFuture ? styles.dayDotNumberFuture : null
                          ]}
                        >
                          {cell.dayOfMonth}
                        </Text>
                      )}
                    </View>
                    {cell.isCycleStart ? (
                      <Text
                        testID="cadence-cycle-start-marker"
                        style={styles.cycleStartCellTag}
                      >
                        Start
                      </Text>
                    ) : (
                      <View style={styles.cycleStartCellSpacer} />
                    )}
                  </View>
                );
              })}
            </View>
          </View>
        ) : (
          <View testID="cadence-month-grid">
            <View style={styles.monthNavRow}>
              <Pressable
                testID="cadence-prev-month"
                accessibilityRole="button"
                accessibilityLabel="Previous Month"
                style={({ pressed }) => [
                  styles.monthNavBtn,
                  pressed ? styles.btnPressed : null
                ]}
                onPress={() => {
                  setDisplayedMonth((prev) =>
                    shiftCalendarMonth(prev.year, prev.month, -1)
                  );
                }}
              >
                <AppIcon
                  name="chevron-left"
                  size={15}
                  color={theme.colors.textPrimary}
                />
              </Pressable>

              <Text testID="cadence-month-label" style={styles.monthNavLabel}>
                {formatMonthYearLabel(
                  displayedMonth.year,
                  displayedMonth.month
                )}
              </Text>

              <Pressable
                testID="cadence-next-month"
                accessibilityRole="button"
                accessibilityLabel="Next Month"
                style={({ pressed }) => [
                  styles.monthNavBtn,
                  pressed ? styles.btnPressed : null
                ]}
                onPress={() => {
                  setDisplayedMonth((prev) =>
                    shiftCalendarMonth(prev.year, prev.month, 1)
                  );
                }}
              >
                <AppIcon
                  name="chevron-right"
                  size={15}
                  color={theme.colors.textPrimary}
                />
              </Pressable>
            </View>

            <View style={styles.monthWeekdayHeaderRow}>
              {MONDAY_FIRST_WEEKDAY_LABELS.map((label) => (
                <Text key={label} style={styles.monthWeekdayHeaderText}>
                  {label}
                </Text>
              ))}
            </View>

            {monthCadenceRows.map((row, rowIdx) => (
              <View key={`month-row-${rowIdx}`} style={styles.monthWeekRow}>
                {row.map((cell) => (
                  <View
                    key={cell.date}
                    testID={`cadence-month-day-${cell.date}`}
                    accessibilityLabel={`Cadence ${cell.weekdayLabel} ${cell.date}${cell.isToday ? " Today" : ""}${cell.isCompleted ? " Completed" : ""}`}
                    style={styles.monthDayCell}
                  >
                    <View
                      style={[
                        styles.monthDayDot,
                        cell.isCompleted
                          ? styles.dayDotCompleted
                          : styles.dayDotMissed,
                        cell.isCycleStart ? styles.dayDotCycleStart : null,
                        cell.isToday ? styles.todayDotBorder : null,
                        !cell.isCurrentMonth ? styles.monthDayOutOfMonth : null,
                        cell.isFuture && !cell.isCompleted
                          ? styles.dayDotFuture
                          : null
                      ]}
                    >
                      {cell.isCompleted ? (
                        <AppIcon
                          name="check"
                          size={12}
                          color={theme.colors.streak}
                        />
                      ) : (
                        <Text
                          style={[
                            styles.monthDayNumber,
                            cell.isToday ? styles.dayDotNumberToday : null,
                            !cell.isCurrentMonth || cell.isFuture
                              ? styles.dayDotNumberFuture
                              : null
                          ]}
                        >
                          {cell.dayOfMonth}
                        </Text>
                      )}
                    </View>
                    {cell.isCycleStart ? (
                      <View
                        testID="cadence-cycle-start-marker"
                        style={styles.cycleStartDotIndicator}
                      />
                    ) : (
                      <View style={styles.cycleStartDotSpacer} />
                    )}
                  </View>
                ))}
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Daily Target & Rule Engine Adaptive Shield */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.label}>
            Profile Tier: {targetAssessment.fitnessTier}
          </Text>
          {targetAssessment.isFatigueScaled ? (
            <View style={styles.adaptiveBadgePill}>
              <Text style={styles.adaptiveBadgeText}>
                -{fatiguePctDisplay}% Fatigue Guard
              </Text>
            </View>
          ) : (
            <View style={styles.standardBadgePill}>
              <Text style={styles.standardBadgeText}>100% Standard</Text>
            </View>
          )}
        </View>

        <Text style={styles.metricValue}>
          {targetAssessment.adjustedSteps.toLocaleString()} steps /{" "}
          {targetAssessment.adjustedActiveMinutes} min
        </Text>

        {targetAssessment.isFatigueScaled ? (
          <Text style={styles.fatigueBadge}>
            Adaptive Guard Active: -{fatiguePctDisplay}% fatigue scaling applied
            (&gt;{effectiveGovernanceConfig.inactivityThresholdHours}h gap
            detected).
          </Text>
        ) : (
          <Text style={styles.standardSubtext}>
            Daily target maintained by on-device profile rule engine.
          </Text>
        )}
      </View>

      {/* Refined Mini Wallet / External Wallet Card */}
      <View
        testID={
          isExternalSession
            ? "dashboard-external-wallet-card"
            : "dashboard-mini-wallet-widget"
        }
        onLayout={(event) => {
          const y = event?.nativeEvent?.layout?.y;
          if (typeof y === "number" && Number.isFinite(y)) {
            walletCardOffsetYRef.current = y;
          }
        }}
        style={styles.card}
      >
        <View
          collapsable={false}
          ref={spotlightRegistry?.registerTarget("dashboard-wallet-card")}
          onLayout={(event) => {
            const layout = event?.nativeEvent?.layout;
            if (layout && Number.isFinite(layout.y) && Number.isFinite(layout.height)) {
              walletAnchorLocalYRef.current = layout.y;
              if (layout.height > 0) {
                walletAnchorHeightRef.current = layout.height;
              }
            }
          }}
          style={styles.walletSummaryAnchor}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={styles.label}>
              {isExternalSession
                ? "Connected External Wallet"
                : "Embedded Mini Wallet"}
            </Text>
            <View style={styles.walletBadgePill}>
              <Text style={styles.walletBadgeTag}>
                {isExternalSession
                  ? `Read-Only • ${externalWalletProviderLabel}`
                  : "Arbitrum Sepolia"}
              </Text>
            </View>
          </View>

          <Text style={styles.walletDescription}>
            {isExternalSession
              ? `Connected via ${externalWalletProviderLabel} on Arbitrum Sepolia. Signing stays inside your external wallet.`
              : "Non-custodial on-device wallet secured in SecureStore for Arbitrum Sepolia proof claims."}
          </Text>

          {/* Clean $ETH & $DHT Balance Rows */}
          <View testID="dashboard-wallet-balances-row" style={styles.balancesRow}>
            <View style={styles.balanceBox}>
              <Text style={styles.balanceLabel}>Arbitrum Sepolia Gas</Text>
              <Text
                testID="dashboard-eth-balance-value"
                style={styles.balanceValue}
              >
                {nativeEthBalance ?? "0.0000"} ETH
              </Text>
            </View>
            <View style={styles.balanceBox}>
              <Text style={styles.balanceLabel}>Habit Rewards</Text>
              <Text
                testID="dashboard-dht-balance-value"
                style={styles.balanceValue}
              >
                {tokenBalanceDht} DHT
              </Text>
            </View>
          </View>
        </View>

        {hasWalletMismatch && boundWalletAddress ? (
          <View
            testID="dashboard-wallet-mismatch-banner"
            style={styles.mismatchBanner}
          >
            <Text style={styles.mismatchTitle}>
              Cross-Device Wallet Mismatch
            </Text>
            <Text style={styles.mismatchBody}>
              Your Google account is bound to {boundWalletAddress}, which
              differs from this device&apos;s local wallet. Import your private
              key to restore signing for your bound wallet.
            </Text>
            <Pressable
              testID="dashboard-mismatch-import-button"
              accessibilityRole="button"
              accessibilityLabel="Import Bound Private Key"
              style={({ pressed }) => [
                styles.mismatchBtn,
                pressed ? styles.btnPressed : null
              ]}
              onPress={handleOpenWalletKeyModal}
            >
              <Text style={styles.mismatchBtnText}>
                Import Bound Private Key
              </Text>
            </Pressable>
          </View>
        ) : null}

        {isLowGas ? (
          <View testID="dashboard-low-gas-reminder" style={styles.lowGasBanner}>
            <View style={styles.lowGasHeaderRow}>
              <AppIcon
                name="alert-triangle"
                size={13}
                color={theme.colors.warning}
              />
              <Text style={styles.lowGasTitle}>Low Arbitrum Sepolia Gas</Text>
            </View>
            <Text style={styles.lowGasBody}>
              Balance is below 0.0001 ETH. Fund your 0x address below on
              Arbitrum Sepolia to submit live on-chain claims.
            </Text>
          </View>
        ) : null}

        <View style={styles.walletAddressBox}>
          <Text style={styles.walletSubLabel}>
            {isExternalSession ? "Public Address" : "Bound Wallet Address"}
          </Text>
          <Text
            selectable
            accessibilityLabel="Wallet Public Address"
            style={styles.walletAddressText}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {effectiveUserAddress}
          </Text>

          <View style={styles.walletBtnRow}>
            <Pressable
              testID="dashboard-copy-address-button"
              accessibilityRole="button"
              accessibilityLabel="Copy Address"
              style={({ pressed }) => [
                styles.walletActionBtn,
                pressed ? styles.btnPressed : null
              ]}
              onPress={() => {
                if (activeWalletAddress) {
                  void handleCopy(activeWalletAddress, "Address");
                }
              }}
            >
              <AppIcon name="copy" size={13} color={theme.colors.accentText} />
              <Text style={styles.walletActionBtnText}>Copy Address</Text>
            </Pressable>

            {!isExternalSession ? (
              <Pressable
                testID="dashboard-manage-wallet-key-button"
                accessibilityRole="button"
                accessibilityLabel="Export Private Key"
                style={({ pressed }) => [
                  styles.walletSecondaryBtn,
                  pressed ? styles.btnPressed : null
                ]}
                onPress={handleOpenWalletKeyModal}
              >
                <AppIcon
                  name="key"
                  size={13}
                  color={theme.colors.textPrimary}
                />
                <Text style={styles.walletSecondaryBtnText}>
                  Export Private Key
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {walletFeedback ? (
          <Text style={styles.walletFeedbackText}>{walletFeedback}</Text>
        ) : null}

        {lastTxHash ? (
          <View style={styles.lastTxWrap}>
            <Text style={styles.walletSubLabel}>
              {isLiveClaim
                ? "Last L2 Transaction Hash"
                : "Simulated Local Transaction Hash"}
            </Text>
            <Text
              selectable
              accessibilityLabel="Wallet Last Tx Hash"
              style={styles.walletKeyText}
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {lastTxHash}
            </Text>
            {!isLiveClaim ? (
              <Text style={styles.walletFeedbackText}>
                Simulated Local Mint (Demo Mode — Configure L2 .env for Live
                Arbitrum)
              </Text>
            ) : null}
          </View>
        ) : null}

        {isLiveClaim && lastExplorerUrl ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="View on Arbiscan Sepolia"
            style={({ pressed }) => [
              styles.explorerLinkBtn,
              pressed ? styles.btnPressed : null
            ]}
            onPress={() => {
              void Linking.openURL(lastExplorerUrl).catch(() => undefined);
            }}
          >
            <Text style={styles.explorerLinkText}>
              View Last Transaction on Arbiscan Sepolia ↗
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Reward Perks Vault Launcher Card */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.perksTitleGroup}>
            <View style={styles.perksIconWrap}>
              <AppIcon name="gift" size={16} color={theme.colors.accent} />
            </View>
            <View>
              <Text style={styles.perksTitle}>Reward Perks Vault</Text>
              <Text style={styles.perksSubtitle}>
                Available: {tokenBalanceDht} DHT
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Reward Perks Drawer"
            style={({ pressed }) => [
              styles.openPerksBtn,
              pressed ? styles.btnPressed : null
            ]}
            onPress={onOpenPerksDrawer}
          >
            <Text style={styles.openPerksBtnText}>Open ›</Text>
          </Pressable>
        </View>
        <Text style={styles.perksDesc}>
          Redeem verified $DHT tokens for partner gym passes, nutrition
          vouchers, or L2 bridge perks.
        </Text>
      </View>

      {/* Recent Cryptographic Proof Commitments */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.label}>Cryptographic Proofs</Text>
          <Text style={styles.proofBadgeTag}>EIP-712 / Keccak-256</Text>
        </View>

        {lastProofHash ? (
          <View style={styles.proofCommitmentBox}>
            <View style={styles.proofStatusRow}>
              <AppIcon
                name="check-circle"
                size={14}
                color={theme.colors.success}
              />
              <Text style={styles.proofStatus}>
                {isLiveClaim
                  ? "Confirmed on Arbitrum Sepolia (L2)"
                  : "Simulated Local Mint (Demo Mode — Configure L2 .env for Live Arbitrum)"}
              </Text>
              <Text style={styles.proofStreakBadge}>#{streakCount}</Text>
            </View>

            <Text style={styles.hashLabel}>Telemetry Hash</Text>
            <Text
              style={styles.hashText}
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {lastProofHash}
            </Text>

            {lastTxHash ? (
              <View style={{ marginTop: 6 }}>
                <Text style={styles.hashLabel}>
                  {isLiveClaim
                    ? "Arbitrum Sepolia Transaction"
                    : "Simulated Local Transaction"}
                </Text>
                <Text
                  selectable
                  accessibilityLabel="L2 Transaction Hash"
                  style={styles.hashText}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {lastTxHash}
                </Text>
              </View>
            ) : null}

            <Text style={styles.proofAuditNotice}>
              {isLiveClaim
                ? "Proof Verified On-Chain • Zero Biometrics Disclosed"
                : "EIP-712 Proof Verified Locally • Zero Biometrics Disclosed"}
            </Text>
          </View>
        ) : (
          <View style={styles.emptyProofBox}>
            <Text style={styles.emptyProofText}>
              No cryptographic proofs committed yet.
            </Text>
            <Text style={styles.emptyProofSub}>
              Complete today&apos;s Check-In to sign your first on-chain proof.
            </Text>
          </View>
        )}
      </View>

      {/* Protocol Governance & L2 Inspector Launcher */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.label}>Protocol Governance</Text>
          <Text style={styles.proofBadgeTag}>Arbitrum Sepolia</Text>
        </View>
        <Text style={styles.walletDescription}>
          Threshold: {effectiveGovernanceConfig.inactivityThresholdHours}h •
          Scaling:{" "}
          {effectiveGovernanceConfig.fatigueScalingMultiplier.toFixed(2)}x •
          Step Goal: {effectiveGovernanceConfig.dailyStepGoal.toLocaleString()}{" "}
          steps
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Governance & Contract Inspector"
          style={({ pressed }) => [
            styles.governanceBtn,
            pressed ? styles.btnPressed : null
          ]}
          onPress={() => {
            setIsGovernanceModalOpen(true);
          }}
        >
          <AppIcon name="sliders" size={14} color={theme.colors.accent} />
          <Text style={styles.governanceBtnText}>
            Governance &amp; Contract Inspector
          </Text>
        </Pressable>
      </View>

      {/* Account Session & Safe Sign Out Card */}
      {authSession || onSignOut || onOpenWalkthrough ? (
        <View style={styles.card}>
          {authSession || onSignOut ? (
            <>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.label}>Account Session</Text>
                <Text style={styles.proofBadgeTag}>{authMethodBadgeLabel}</Text>
              </View>
              <Text style={styles.walletDescription}>
                Signed in as{" "}
                {authSession?.displayLabel ??
                  (userAddress
                    ? `${userAddress.slice(0, 6)}\u2026${userAddress.slice(-4)}`
                    : "Local Session")}
                . Signing out preserves your encrypted local vault and embedded
                wallet.
              </Text>
            </>
          ) : (
            <View style={styles.cardHeaderRow}>
              <Text style={styles.label}>Help &amp; Walkthrough</Text>
            </View>
          )}
          {onOpenWalkthrough ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Quick Guide"
              testID="dashboard-replay-walkthrough-btn"
              style={({ pressed }) => [
                styles.quickGuideBtn,
                onSignOut ? styles.quickGuideBtnSpaced : null,
                pressed ? styles.btnPressed : null
              ]}
              onPress={onOpenWalkthrough}
            >
              <View style={styles.quickGuideLeft}>
                <AppIcon name="info" size={14} color={theme.colors.accent} />
                <Text style={styles.quickGuideBtnText}>Quick Guide</Text>
              </View>
              <AppIcon
                name="chevron-right"
                size={14}
                color={theme.colors.textMuted}
              />
            </Pressable>
          ) : null}
          {onSignOut ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sign Out"
              accessibilityState={{ disabled: isSigningOut }}
              testID="dashboard-signout-button"
              disabled={isSigningOut}
              style={({ pressed }) => [
                styles.signOutBtn,
                isSigningOut ? styles.saveWeightBtnDisabled : null,
                pressed ? styles.btnPressed : null
              ]}
              onPress={() => {
                void handleSignOutPress();
              }}
            >
              <AppIcon name="log-out" size={14} color={theme.colors.danger} />
              <Text style={styles.signOutBtnText}>
                {isSigningOut ? "Signing Out..." : "Sign Out"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* Standalone Log Weight / Biometrics Modal */}
      <Modal
        visible={isWeightModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setIsWeightModalOpen(false);
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Log Weight &amp; Biometrics</Text>
            <Text style={styles.modalSubtitle}>
              Encrypted on-device. Updates your 7-day rolling weight average.
            </Text>

            <Text style={styles.inputLabel}>Body Weight (kg) *</Text>
            <TextInput
              accessibilityLabel="Body Weight Input"
              style={styles.textInput}
              value={weightInputStr}
              onChangeText={setWeightInputStr}
              keyboardType="numeric"
              placeholder="e.g. 69.5"
              placeholderTextColor={theme.colors.textMuted}
            />

            <Text style={styles.inputLabel}>Body Fat % (Optional)</Text>
            <TextInput
              accessibilityLabel="Body Fat Input"
              style={styles.textInput}
              value={bodyFatInputStr}
              onChangeText={setBodyFatInputStr}
              keyboardType="numeric"
              placeholder="e.g. 18.0"
              placeholderTextColor={theme.colors.textMuted}
            />

            <Text style={styles.inputLabel}>Note (Optional)</Text>
            <TextInput
              accessibilityLabel="Weight Note Input"
              style={styles.textInput}
              value={weightNoteStr}
              onChangeText={setWeightNoteStr}
              placeholder="Morning fasted weigh-in"
              placeholderTextColor={theme.colors.textMuted}
            />

            {weightError ? (
              <Text style={styles.errorText}>{weightError}</Text>
            ) : null}

            <View style={styles.modalBtnRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save Weigh-In"
                accessibilityState={{ disabled: isSubmittingWeight }}
                disabled={isSubmittingWeight}
                style={[
                  styles.saveWeightBtn,
                  isSubmittingWeight ? styles.saveWeightBtnDisabled : null
                ]}
                onPress={() => {
                  void handleSaveWeightLog();
                }}
              >
                <Text style={styles.saveWeightBtnText}>
                  {isSubmittingWeight ? "Saving..." : "Save Weigh-In"}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel Weigh-In"
                disabled={isSubmittingWeight}
                style={styles.cancelWeightBtn}
                onPress={() => {
                  if (!isSubmittingWeight) {
                    setIsWeightModalOpen(false);
                  }
                }}
              >
                <Text style={styles.cancelWeightBtnText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Bi-Weekly Plan Review Modal */}
      <PlanReviewModal
        visible={isReviewModalOpen && reviewDue}
        review={proposedReview}
        onApproveNewPlan={(rev) => {
          void handleApproveReview(rev);
        }}
        onKeepCurrentPlan={(rev) => {
          void handleKeepCurrentPlan(rev);
        }}
        onClose={() => {
          setIsReviewModalOpen(false);
        }}
      />

      {/* Admin Governance & Protocol Contract Inspector Modal */}
      <AdminGovernanceModal
        visible={isGovernanceModalOpen}
        userAddress={effectiveUserAddress}
        currentConfig={effectiveGovernanceConfig}
        onSaveConfig={handleSaveGovernanceParameters}
        onResetDefaults={handleResetGovernanceParameters}
        onClose={() => {
          setIsGovernanceModalOpen(false);
        }}
        initialInspectorStatus={initialInspectorStatus}
        loadInspectorStatus={loadInspectorStatus}
      />

      {/* Embedded Wallet Key Management Modal (only for Google/Local embedded track) */}
      {!isExternalSession ? (
        <Modal
          visible={isWalletKeyModalOpen}
          transparent
          animationType="slide"
          testID="wallet-key-management-modal"
          onRequestClose={handleCloseWalletKeyModal}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>
                Embedded Wallet Key Management
              </Text>

              <View style={styles.privateKeyWarningBox}>
                <Text style={styles.warningTitle}>⚠️ SECURITY WARNING</Text>
                <Text style={styles.warningText}>
                  Never share your private key. It stays inside this
                  device&apos;s SecureStore. You may import this key into
                  MetaMask to fund Arbitrum Sepolia testnet gas.
                </Text>
              </View>

              <Text style={styles.walletSubLabel}>Reveal Private Key</Text>
              {isModalKeyRevealed && exportedPrivateKey ? (
                <View>
                  <Text
                    selectable
                    testID="wallet-key-revealed-value"
                    accessibilityLabel="Exported Private Key"
                    style={styles.walletKeyText}
                  >
                    {exportedPrivateKey}
                  </Text>
                  <Pressable
                    testID="wallet-key-copy-button"
                    accessibilityRole="button"
                    accessibilityLabel="Copy Private Key"
                    style={({ pressed }) => [
                      styles.walletCopyKeyBtn,
                      pressed ? styles.btnPressed : null
                    ]}
                    onPress={() => {
                      void copyTextToClipboard(exportedPrivateKey).then(
                        (copied) => {
                          const msg = copied
                            ? "Private Key copied to clipboard!"
                            : "Private Key selected. Copy via keyboard or long press.";
                          setWalletKeyModalFeedback(msg);
                          setWalletFeedback(msg);
                        }
                      );
                    }}
                  >
                    <Text style={styles.walletCopyKeyBtnText}>
                      Copy Private Key
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <Text style={styles.walletKeyMaskedText}>
                  ••••••••••••••••••••••••••••••••
                </Text>
              )}

              <Pressable
                testID="wallet-key-reveal-toggle"
                accessibilityRole="button"
                accessibilityLabel={
                  isModalKeyRevealed ? "Hide Private Key" : "Reveal Private Key"
                }
                disabled={isExportingKey}
                style={({ pressed }) => [
                  styles.walletSecondaryBtn,
                  { marginTop: 8, marginBottom: 14 },
                  pressed ? styles.btnPressed : null
                ]}
                onPress={() => {
                  void handleToggleModalPrivateKey();
                }}
              >
                <Text style={styles.walletSecondaryBtnText}>
                  {isExportingKey
                    ? "Decrypting..."
                    : isModalKeyRevealed
                      ? "Hide Private Key"
                      : "Reveal Private Key"}
                </Text>
              </Pressable>

              <Text style={styles.walletSubLabel}>
                Import Private Key into SecureStore
              </Text>
              <TextInput
                testID="wallet-key-import-input"
                accessibilityLabel="Import Private Key Input"
                secureTextEntry={true}
                style={styles.walletImportInput}
                value={importKeyInput}
                onChangeText={(text) => {
                  setImportKeyInput(text);
                  if (importKeyError) {
                    setImportKeyError(null);
                  }
                }}
                placeholder="0x... (64 hex characters)"
                placeholderTextColor={theme.colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
              />

              {importKeyError ? (
                <Text
                  testID="wallet-key-import-error"
                  style={styles.walletImportErrorText}
                >
                  {importKeyError}
                </Text>
              ) : null}

              {walletKeyModalFeedback ? (
                <Text
                  testID="wallet-key-modal-feedback"
                  style={styles.walletFeedbackText}
                >
                  {walletKeyModalFeedback}
                </Text>
              ) : null}

              <View style={styles.modalBtnRow}>
                <Pressable
                  testID="wallet-key-import-submit"
                  accessibilityRole="button"
                  accessibilityLabel="Import Private Key"
                  disabled={isImportingKey}
                  style={[
                    styles.saveWeightBtn,
                    isImportingKey ? styles.saveWeightBtnDisabled : null
                  ]}
                  onPress={() => {
                    void handleImportPrivateKeySubmit();
                  }}
                >
                  <Text style={styles.saveWeightBtnText}>
                    {isImportingKey ? "Importing..." : "Import Private Key"}
                  </Text>
                </Pressable>

                <Pressable
                  testID="wallet-key-modal-close"
                  accessibilityRole="button"
                  accessibilityLabel="Close Wallet Key Management Modal"
                  style={styles.cancelWeightBtn}
                  onPress={handleCloseWalletKeyModal}
                >
                  <Text style={styles.cancelWeightBtnText}>Close</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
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
      padding: 16,
      paddingBottom: 32
    },
    screenHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 14,
      gap: 8
    },
    title: {
      fontSize: 22,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.4
    },
    cycleHeaderPill: {
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: radii.pill
    },
    cycleHeaderPillText: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent
    },
    biWeeklyBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 14,
      marginBottom: 14,
      borderWidth: 1.5,
      borderColor: colors.accent,
      ...shadows.card
    },
    biWeeklyBannerTextCol: {
      flex: 1,
      marginRight: 10
    },
    biWeeklyBannerTag: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.accent,
      letterSpacing: 0.5,
      marginBottom: 2
    },
    biWeeklyBannerTitle: {
      fontSize: 15,
      fontWeight: "800",
      color: colors.textPrimary
    },
    biWeeklyBannerSub: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 2,
      lineHeight: 17
    },
    biWeeklyReviewBtn: {
      backgroundColor: colors.accent,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: radii.md
    },
    biWeeklyReviewBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accentText
    },
    noticePill: {
      backgroundColor: colors.successSoft,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 12
    },
    noticePillText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.success
    },
    heroCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 16,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.card
    },
    heroTopRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14
    },
    ringCompactWrap: {
      alignItems: "center",
      justifyContent: "center"
    },
    outerGlowRing: {
      width: 108,
      height: 108,
      borderRadius: 54,
      borderWidth: 6,
      borderColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accentSoft
    },
    outerGlowRingComplete: {
      borderColor: colors.success,
      backgroundColor: colors.successSoft
    },
    innerGlowRing: {
      width: 88,
      height: 88,
      borderRadius: 44,
      backgroundColor: colors.surface,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4
    },
    ringPercentText: {
      ...typography.tabularNums,
      fontSize: 21,
      fontWeight: "800",
      color: colors.textPrimary
    },
    ringSubtext: {
      fontSize: 9,
      color: colors.accent,
      fontWeight: "700",
      textTransform: "uppercase",
      textAlign: "center",
      marginTop: 2
    },
    heroStatsGrid: {
      flex: 1,
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8
    },
    heroStatTile: {
      width: "47%",
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      paddingVertical: 8,
      paddingHorizontal: 10
    },
    heroStatLabel: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.textMuted,
      marginBottom: 2
    },
    heroStatValue: {
      ...typography.tabularNums,
      fontSize: 14,
      fontWeight: "800",
      color: colors.textPrimary
    },
    heroStatStreak: {
      color: colors.streak
    },
    heroStatAccent: {
      color: colors.accent
    },
    ringStatsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-around",
      width: "100%",
      marginTop: 14,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.border
    },
    ringStatItem: {
      alignItems: "center",
      flex: 1
    },
    ringStatValue: {
      ...typography.tabularNums,
      fontSize: 15,
      fontWeight: "800",
      color: colors.textPrimary
    },
    ringStatLabel: {
      fontSize: 11,
      color: colors.textMuted,
      marginTop: 2
    },
    ringDivider: {
      width: 1,
      height: 24,
      backgroundColor: colors.border
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 16,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.card
    },
    cardHeaderRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 12,
      rowGap: 6,
      columnGap: 8
    },
    label: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.textMuted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      flexShrink: 1
    },
    trendDeltaPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    trendDeltaNeutral: {
      backgroundColor: colors.surfaceMuted
    },
    trendDeltaActive: {
      backgroundColor: colors.accentSoft
    },
    trendDeltaText: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700"
    },
    trendDeltaTextNeutral: {
      color: colors.textSecondary
    },
    trendDeltaTextActive: {
      color: colors.accent
    },
    weightSummaryAnchor: {
      marginBottom: 12
    },
    weightMetricsRow: {
      flexDirection: "row",
      gap: 8
    },
    weightMetricBox: {
      flex: 1,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 10,
      alignItems: "center"
    },
    weightMetricLabel: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.textMuted,
      marginBottom: 3
    },
    weightMetricVal: {
      ...typography.tabularNums,
      fontSize: 14,
      fontWeight: "800",
      color: colors.textPrimary
    },
    weightSavedRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.successSoft,
      borderRadius: radii.sm,
      paddingHorizontal: 10,
      paddingVertical: 7,
      marginBottom: 10
    },
    weightSavedNotice: {
      flex: 1,
      fontSize: 11,
      color: colors.success,
      fontWeight: "600"
    },
    adaptationGuardBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 11,
      marginBottom: 12
    },
    adaptationGuardTag: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent,
      marginBottom: 3
    },
    adaptationGuardMetric: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.textPrimary,
      marginBottom: 3
    },
    adaptationGuardText: {
      fontSize: 11,
      color: colors.textSecondary,
      lineHeight: 16
    },
    weightActionsRow: {
      flexDirection: "row",
      gap: 8
    },
    logWeightPrimaryBtn: {
      flex: 1,
      backgroundColor: colors.accent,
      minHeight: 42,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center"
    },
    logWeightPrimaryBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accentText
    },
    openReviewSecondaryBtn: {
      backgroundColor: colors.surface,
      minHeight: 42,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.accent
    },
    openReviewSecondaryBtnDisabled: {
      backgroundColor: colors.surfaceMuted,
      borderColor: colors.borderStrong
    },
    openReviewSecondaryBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent
    },
    openReviewSecondaryBtnTextDisabled: {
      color: colors.textSecondary
    },
    cadenceHeaderRowPrimary: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      marginBottom: 8
    },
    cadenceHeaderTitle: {
      flex: 1,
      flexShrink: 1
    },
    cadenceHeaderRowMeta: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 10
    },
    streakBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      flexShrink: 0
    },
    streakIndicator: {
      ...typography.tabularNums,
      fontSize: 12,
      fontWeight: "700",
      color: colors.streak
    },
    cadenceTogglePill: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
      minWidth: 68,
      flexShrink: 0,
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    cadenceToggleText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent
    },
    cycleStartSubRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      backgroundColor: colors.surfaceMuted,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    cycleStartSubText: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "600",
      color: colors.textSecondary
    },
    consistencyRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingTop: 2
    },
    dayColumn: {
      flex: 1,
      alignItems: "center",
      gap: 5
    },
    dayLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.textMuted
    },
    todayLabel: {
      color: colors.accent,
      fontWeight: "800"
    },
    dayDot: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center"
    },
    dayDotCompleted: {
      backgroundColor: colors.streakSoft,
      borderWidth: 1,
      borderColor: colors.streak
    },
    dayDotMissed: {
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border
    },
    dayDotCycleStart: {
      borderWidth: 1.5,
      borderColor: colors.accent
    },
    todayDotBorder: {
      borderWidth: 2,
      borderColor: colors.accent
    },
    dayDotFuture: {
      opacity: 0.48
    },
    dayDotNumber: {
      ...typography.tabularNums,
      fontSize: 12,
      fontWeight: "700",
      color: colors.textPrimary
    },
    dayDotNumberToday: {
      color: colors.accent,
      fontWeight: "800"
    },
    dayDotNumberFuture: {
      color: colors.textMuted
    },
    cycleStartCellTag: {
      fontSize: 9,
      fontWeight: "700",
      color: colors.accent,
      textTransform: "uppercase",
      letterSpacing: 0.3
    },
    cycleStartCellSpacer: {
      height: 12
    },
    monthNavRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 10
    },
    monthNavBtn: {
      width: 30,
      height: 30,
      borderRadius: radii.pill,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center"
    },
    monthNavLabel: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    monthWeekdayHeaderRow: {
      flexDirection: "row",
      marginBottom: 6
    },
    monthWeekdayHeaderText: {
      flex: 1,
      textAlign: "center",
      fontSize: 10,
      fontWeight: "700",
      color: colors.textMuted
    },
    monthWeekRow: {
      flexDirection: "row",
      marginBottom: 4
    },
    monthDayCell: {
      flex: 1,
      alignItems: "center",
      gap: 2
    },
    monthDayDot: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center"
    },
    monthDayOutOfMonth: {
      opacity: 0.32
    },
    monthDayNumber: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "600",
      color: colors.textPrimary
    },
    cycleStartDotIndicator: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: colors.accent
    },
    cycleStartDotSpacer: {
      height: 5
    },
    adaptiveBadgePill: {
      backgroundColor: colors.warningSoft,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill,
      flexShrink: 0,
      maxWidth: "100%"
    },
    adaptiveBadgeText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.warning
    },
    standardBadgePill: {
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill,
      flexShrink: 0,
      maxWidth: "100%"
    },
    standardBadgeText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent
    },
    metricValue: {
      ...typography.tabularNums,
      fontSize: 20,
      fontWeight: "800",
      color: colors.textPrimary
    },
    fatigueBadge: {
      marginTop: 6,
      fontSize: 12,
      color: colors.warning,
      lineHeight: 17,
      fontWeight: "600"
    },
    standardSubtext: {
      marginTop: 5,
      fontSize: 12,
      color: colors.textSecondary
    },
    perksTitleGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10
    },
    perksIconWrap: {
      width: 36,
      height: 36,
      borderRadius: radii.md,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center"
    },
    perksTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.textPrimary
    },
    perksSubtitle: {
      ...typography.tabularNums,
      fontSize: 12,
      fontWeight: "600",
      color: colors.accent
    },
    perksDesc: {
      fontSize: 12,
      color: colors.textSecondary,
      lineHeight: 18
    },
    openPerksBtn: {
      backgroundColor: colors.accentSoft,
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: radii.pill
    },
    btnPressed: {
      opacity: 0.78
    },
    openPerksBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent
    },
    proofBadgeTag: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.success,
      backgroundColor: colors.successSoft,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: radii.pill
    },
    proofCommitmentBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 12
    },
    proofStatusRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 8,
      gap: 6
    },
    proofStatus: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.textPrimary,
      flex: 1
    },
    proofStreakBadge: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.success
    },
    hashLabel: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.textMuted,
      marginBottom: 2
    },
    hashText: {
      fontSize: 11,
      fontFamily: "monospace",
      color: colors.textPrimary,
      marginBottom: 6
    },
    proofAuditNotice: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.success,
      marginTop: 2
    },
    emptyProofBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 14,
      alignItems: "center"
    },
    emptyProofText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.textPrimary
    },
    emptyProofSub: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 4,
      textAlign: "center"
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: "center",
      alignItems: "center",
      padding: 18
    },
    modalCard: {
      width: "100%",
      maxWidth: 390,
      backgroundColor: colors.surface,
      borderRadius: radii.xl,
      padding: 20,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.modal
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.textPrimary,
      marginBottom: 4
    },
    modalSubtitle: {
      fontSize: 12,
      color: colors.textSecondary,
      marginBottom: 14,
      lineHeight: 17
    },
    inputLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.textSecondary,
      marginBottom: 6
    },
    textInput: {
      ...typography.tabularNums,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.textPrimary,
      fontSize: 14,
      marginBottom: 12
    },
    errorText: {
      fontSize: 12,
      color: colors.danger,
      marginBottom: 10,
      fontWeight: "600"
    },
    modalBtnRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 6
    },
    saveWeightBtn: {
      flex: 1,
      backgroundColor: colors.accent,
      minHeight: 44,
      paddingVertical: 11,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center"
    },
    saveWeightBtnDisabled: {
      opacity: 0.55
    },
    saveWeightBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accentText
    },
    cancelWeightBtn: {
      paddingHorizontal: 16,
      minHeight: 44,
      paddingVertical: 11,
      borderRadius: radii.md,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center"
    },
    cancelWeightBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    walletBadgePill: {
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    walletBadgeTag: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.accent
    },
    walletDescription: {
      fontSize: 12,
      color: colors.textSecondary,
      lineHeight: 18,
      marginBottom: 12
    },
    walletAddressBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 12,
      marginBottom: 6
    },
    walletSubLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.textMuted,
      marginBottom: 4,
      textTransform: "uppercase",
      letterSpacing: 0.4
    },
    walletAddressText: {
      fontFamily: "monospace",
      fontSize: 12,
      color: colors.textPrimary,
      marginBottom: 10
    },
    walletBtnRow: {
      flexDirection: "row",
      gap: 8
    },
    walletActionBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: colors.accent,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: radii.sm
    },
    walletActionBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accentText
    },
    walletSecondaryBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      backgroundColor: colors.surface,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: radii.sm,
      borderWidth: 1,
      borderColor: colors.borderStrong
    },
    walletSecondaryBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.textPrimary
    },
    privateKeyWarningBox: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.danger,
      marginTop: 8,
      marginBottom: 12
    },
    warningTitle: {
      fontSize: 12,
      fontWeight: "800",
      color: colors.danger,
      marginBottom: 4
    },
    warningText: {
      fontSize: 11,
      color: colors.danger,
      lineHeight: 16
    },
    walletKeyText: {
      fontFamily: "monospace",
      fontSize: 11,
      color: colors.textPrimary,
      backgroundColor: colors.surfaceMuted,
      padding: 10,
      borderRadius: radii.sm,
      marginBottom: 8
    },
    walletCopyKeyBtn: {
      backgroundColor: colors.danger,
      paddingVertical: 9,
      borderRadius: radii.sm,
      alignItems: "center"
    },
    walletCopyKeyBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: "#FFFFFF"
    },
    walletFeedbackText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.success,
      marginTop: 6,
      marginBottom: 4
    },
    lastTxWrap: {
      marginTop: 8
    },
    walletSummaryAnchor: {
      marginBottom: 10
    },
    balancesRow: {
      flexDirection: "row",
      gap: 8
    },
    balanceBox: {
      flex: 1,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 11
    },
    balanceLabel: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.textMuted,
      textTransform: "uppercase",
      marginBottom: 3
    },
    balanceValue: {
      ...typography.tabularNums,
      fontSize: 15,
      fontWeight: "800",
      color: colors.textPrimary
    },
    mismatchBanner: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.danger,
      marginBottom: 10
    },
    mismatchTitle: {
      fontSize: 12,
      fontWeight: "800",
      color: colors.danger,
      marginBottom: 4
    },
    mismatchBody: {
      fontSize: 11,
      color: colors.textPrimary,
      lineHeight: 16,
      marginBottom: 8
    },
    mismatchBtn: {
      backgroundColor: colors.danger,
      borderRadius: radii.sm,
      paddingVertical: 9,
      paddingHorizontal: 12,
      alignItems: "center"
    },
    mismatchBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: "#FFFFFF"
    },
    lowGasBanner: {
      backgroundColor: colors.warningSoft,
      borderRadius: radii.md,
      padding: 10,
      borderLeftWidth: 3,
      borderLeftColor: colors.warning,
      marginBottom: 10
    },
    lowGasHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      marginBottom: 2
    },
    lowGasTitle: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.warning
    },
    lowGasBody: {
      fontSize: 11,
      color: colors.textSecondary,
      lineHeight: 16
    },
    walletKeyMaskedText: {
      fontFamily: "monospace",
      fontSize: 12,
      color: colors.textMuted,
      backgroundColor: colors.surfaceMuted,
      padding: 10,
      borderRadius: radii.sm,
      marginBottom: 4
    },
    walletImportInput: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.textPrimary,
      fontFamily: "monospace",
      fontSize: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 6
    },
    walletImportErrorText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.danger,
      marginBottom: 6
    },
    explorerLinkBtn: {
      marginTop: 8,
      paddingVertical: 8,
      alignItems: "center"
    },
    explorerLinkText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent,
      textDecorationLine: "underline"
    },
    governanceBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.accentSoft,
      borderRadius: radii.md,
      paddingVertical: 11,
      paddingHorizontal: 14
    },
    governanceBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accent
    },
    quickGuideBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      paddingVertical: 10,
      paddingHorizontal: 13
    },
    quickGuideBtnSpaced: {
      marginBottom: 10
    },
    quickGuideLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8
    },
    quickGuideBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.textPrimary
    },
    signOutBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      paddingVertical: 11,
      paddingHorizontal: 14
    },
    signOutBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.danger
    }
  });
}
