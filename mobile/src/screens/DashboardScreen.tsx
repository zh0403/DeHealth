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
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const isRefreshingRef = useRef<boolean>(false);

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
  const [isWalletAddressCopied, setIsWalletAddressCopied] =
    useState<boolean>(false);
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
    if (!isMountedRef.current) {
      return;
    }
    setWalletFeedback(
      copied
        ? `${label} copied to clipboard!`
        : `${label} selected. Copy via keyboard or long press.`
    );
    if (copied && label === "Address") {
      setIsWalletAddressCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setIsWalletAddressCopied(false);
        }
        copyTimerRef.current = null;
      }, 2500);
    }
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
        <Text style={styles.cycleHeaderMeta}>
          Cycle #{effectiveCycle.cycleNumber} • Day {cycleDayNumber} of 14
        </Text>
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
            accessibilityRole="button"
            accessibilityLabel="Review 14-Day Adaptation"
            style={({ pressed }) => [
              styles.biWeeklyReviewBtn,
              pressed ? styles.btnPressed : null
            ]}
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
                <Text
                  style={[
                    styles.ringSubtext,
                    ringProgress.pct >= 100 ? styles.ringSubtextComplete : null
                  ]}
                >
                  {ringProgress.label}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.heroStatsGrid}>
            <View style={styles.heroStatsRow}>
              <View style={styles.heroStatCell}>
                <Text style={styles.heroStatLabel}>Cycle Day</Text>
                <Text style={styles.heroStatValue}>Day {cycleDayNumber}/14</Text>
              </View>
              <View style={styles.heroStatVerticalDivider} />
              <View style={styles.heroStatCell}>
                <Text style={styles.heroStatLabel}>Active Streak</Text>
                <Text style={[styles.heroStatValue, styles.heroStatStreak]}>
                  {streakCount}d
                </Text>
              </View>
            </View>
            <View style={styles.heroStatsHorizontalDivider} />
            <View style={styles.heroStatsRow}>
              <View style={styles.heroStatCell}>
                <Text style={styles.heroStatLabel}>$DHT Balance</Text>
                <Text style={[styles.heroStatValue, styles.heroStatAccent]}>
                  {tokenBalanceDht}
                </Text>
              </View>
              <View style={styles.heroStatVerticalDivider} />
              <View style={styles.heroStatCell}>
                <Text style={styles.heroStatLabel}>Goal</Text>
                <Text style={styles.heroStatValue}>
                  {effectiveCycle.goal.charAt(0).toUpperCase() +
                    effectiveCycle.goal.slice(1)}
                </Text>
              </View>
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
            <View style={styles.weightMetricCell}>
              <Text style={styles.weightMetricLabel}>Latest Weight</Text>
              <Text style={styles.weightMetricVal}>{latestWeightKg} kg</Text>
            </View>
            <View style={styles.metricColumnDivider} />
            <View style={styles.weightMetricCell}>
              <Text style={styles.weightMetricLabel}>7-Day Rolling Avg</Text>
              <Text style={styles.weightMetricVal}>
                {rollingAvgWeight !== null
                  ? `${rollingAvgWeight} kg`
                  : `${latestWeightKg} kg`}
              </Text>
            </View>
            <View style={styles.metricColumnDivider} />
            <View style={styles.weightMetricCell}>
              <Text style={styles.weightMetricLabel}>Daily Target</Text>
              <Text style={styles.weightMetricVal}>
                {effectiveCycle.targetDailyCalories} kcal
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.adaptationGuardCallout}>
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
            style={({ pressed }) => [
              styles.logWeightPrimaryBtn,
              pressed ? styles.btnPressed : null
            ]}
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
            style={({ pressed }) => [
              styles.openReviewSecondaryBtn,
              !reviewDue
                ? styles.openReviewSecondaryBtnDisabled
                : styles.openReviewSecondaryBtnReady,
              pressed && reviewDue ? styles.btnPressed : null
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
                !reviewDue
                  ? styles.openReviewSecondaryBtnTextDisabled
                  : styles.openReviewSecondaryBtnTextReady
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
            hitSlop={CADENCE_TOGGLE_HIT_SLOP}
            style={({ pressed }) => [
              styles.cadenceToggleBtn,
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
            <AppIcon name="calendar" size={12} color={theme.colors.textMuted} />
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
                hitSlop={CADENCE_NAV_HIT_SLOP}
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
                hitSlop={CADENCE_NAV_HIT_SLOP}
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
                hitSlop={CADENCE_NAV_HIT_SLOP}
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
                hitSlop={CADENCE_NAV_HIT_SLOP}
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
            <Text style={styles.metaInlineLabel}>100% Standard</Text>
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
            <Text style={styles.metaInlineLabel}>
              {isExternalSession
                ? `Read-Only • ${externalWalletProviderLabel}`
                : "Arbitrum Sepolia"}
            </Text>
          </View>

          <Text style={styles.walletDescription}>
            {isExternalSession
              ? `Connected via ${externalWalletProviderLabel} on Arbitrum Sepolia. Signing stays inside your external wallet.`
              : "Non-custodial on-device wallet secured in SecureStore for Arbitrum Sepolia proof claims."}
          </Text>

          {/* Clean $ETH & $DHT Balance Strip */}
          <View testID="dashboard-wallet-balances-row" style={styles.balancesRow}>
            <View style={styles.balanceCell}>
              <Text style={styles.balanceLabel}>Arbitrum Sepolia Gas</Text>
              <Text
                testID="dashboard-eth-balance-value"
                style={styles.balanceValue}
              >
                {nativeEthBalance ?? "0.0000"} ETH
              </Text>
            </View>
            <View style={styles.balanceVerticalDivider} />
            <View style={styles.balanceCell}>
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
        </View>

        <View style={styles.walletBtnRow}>
          <Pressable
            testID="dashboard-copy-address-button"
            accessibilityRole="button"
            accessibilityLabel="Copy Address"
            style={({ pressed }) => [
              styles.walletActionBtn,
              isWalletAddressCopied ? styles.walletActionBtnCopied : null,
              pressed ? styles.btnPressed : null
            ]}
            onPress={() => {
              if (activeWalletAddress) {
                void handleCopy(activeWalletAddress, "Address");
              }
            }}
          >
            <AppIcon
              name={isWalletAddressCopied ? "check" : "copy"}
              size={13}
              color={
                isWalletAddressCopied
                  ? theme.colors.success
                  : theme.colors.accent
              }
            />
            <Text
              style={[
                styles.walletActionBtnText,
                isWalletAddressCopied ? styles.walletActionBtnTextCopied : null
              ]}
            >
              {isWalletAddressCopied ? "Copied ✓" : "Copy Address"}
            </Text>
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
        <View style={styles.perksHeaderRow}>
          <View style={styles.perksTitleGroup}>
            <View style={styles.perksEmblemRing}>
              <AppIcon name="award" size={14} color={theme.colors.accent} />
            </View>
            <View style={styles.perksTitleCol}>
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
            <Text style={styles.openPerksBtnText}>Open →</Text>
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
          <Text style={styles.metaInlineLabel}>EIP-712 / Keccak-256</Text>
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
              <View style={styles.lastTxSection}>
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
          <Text style={styles.metaInlineLabel}>Arbitrum Sepolia</Text>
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
                <Text style={styles.metaInlineLabel}>{authMethodBadgeLabel}</Text>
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
                style={({ pressed }) => [
                  styles.saveWeightBtn,
                  isSubmittingWeight ? styles.saveWeightBtnDisabled : null,
                  pressed && !isSubmittingWeight ? styles.btnPressed : null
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
                style={({ pressed }) => [
                  styles.cancelWeightBtn,
                  pressed && !isSubmittingWeight ? styles.btnPressed : null
                ]}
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
                  styles.walletRevealToggleBtn,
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
                  style={({ pressed }) => [
                    styles.saveWeightBtn,
                    isImportingKey ? styles.saveWeightBtnDisabled : null,
                    pressed && !isImportingKey ? styles.btnPressed : null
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
                  style={({ pressed }) => [
                    styles.cancelWeightBtn,
                    pressed ? styles.btnPressed : null
                  ]}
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

const CADENCE_TOGGLE_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 } as const;
const CADENCE_NAV_HIT_SLOP = { top: 6, bottom: 6, left: 6, right: 6 } as const;

function createStyles(theme: ThemeTokens) {
  const { buttons, colors, radii, shadows, spacing, typography } = theme;
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg
    },
    scrollContent: {
      padding: spacing.lg,
      paddingBottom: spacing.xxxl
    },
    screenHeader: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
      marginBottom: 14,
      gap: spacing.sm
    },
    title: {
      ...typography.h1,
      color: colors.textPrimary
    },
    cycleHeaderMeta: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      color: colors.textMuted
    },
    biWeeklyBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 14,
      marginBottom: 14,
      borderWidth: 1,
      borderColor: colors.border,
      borderLeftWidth: 3,
      borderLeftColor: colors.accent,
      ...shadows.card
    },
    biWeeklyBannerTextCol: {
      flex: 1,
      marginRight: 10
    },
    biWeeklyBannerTag: {
      ...typography.label,
      fontSize: 10,
      color: colors.accent,
      marginBottom: 2
    },
    biWeeklyBannerTitle: {
      ...typography.h3,
      ...typography.weightExtraBold,
      color: colors.textPrimary
    },
    biWeeklyBannerSub: {
      ...typography.caption,
      ...typography.weightRegular,
      ...typography.tabularNums,
      color: colors.textSecondary,
      marginTop: 2,
      lineHeight: 17
    },
    biWeeklyReviewBtn: {
      ...buttons.secondaryTonal.container,
      paddingHorizontal: 14
    },
    biWeeklyReviewBtnText: {
      ...buttons.secondaryTonal.label
    },
    noticePill: {
      backgroundColor: colors.successSoft,
      borderRadius: radii.md,
      padding: spacing.md,
      marginBottom: spacing.md
    },
    noticePillText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.success
    },
    heroCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: spacing.lg,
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
      ...typography.h1,
      ...typography.tabularNums,
      fontSize: 21,
      lineHeight: 25,
      color: colors.textPrimary
    },
    ringSubtext: {
      ...typography.label,
      fontSize: 9,
      lineHeight: 12,
      color: colors.accent,
      textAlign: "center",
      marginTop: 2
    },
    ringSubtextComplete: {
      color: colors.success
    },
    heroStatsGrid: {
      flex: 1,
      justifyContent: "center"
    },
    heroStatsRow: {
      flexDirection: "row",
      alignItems: "stretch"
    },
    heroStatCell: {
      flex: 1,
      paddingVertical: 6,
      paddingHorizontal: 8
    },
    heroStatVerticalDivider: {
      width: 1,
      backgroundColor: colors.border,
      marginVertical: 4
    },
    heroStatsHorizontalDivider: {
      height: 1,
      backgroundColor: colors.border,
      marginHorizontal: 4
    },
    heroStatLabel: {
      ...typography.label,
      fontSize: 10,
      lineHeight: 13,
      color: colors.textMuted,
      marginBottom: 3
    },
    heroStatValue: {
      ...typography.h3,
      ...typography.weightExtraBold,
      ...typography.tabularNums,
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
      paddingTop: spacing.md,
      borderTopWidth: 1,
      borderTopColor: colors.border
    },
    ringStatItem: {
      alignItems: "center",
      flex: 1
    },
    ringStatValue: {
      ...typography.h3,
      ...typography.weightExtraBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    ringStatLabel: {
      ...typography.caption,
      ...typography.weightRegular,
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
      padding: spacing.lg,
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
      marginBottom: spacing.md,
      rowGap: 6,
      columnGap: spacing.sm
    },
    label: {
      ...typography.label,
      fontSize: 11,
      color: colors.textMuted,
      flexShrink: 1
    },
    metaInlineLabel: {
      ...typography.caption,
      ...typography.weightMedium,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.textMuted
    },
    trendDeltaPill: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: radii.pill
    },
    trendDeltaNeutral: {
      backgroundColor: "transparent",
      paddingHorizontal: 0
    },
    trendDeltaActive: {
      backgroundColor: colors.accentSoft,
      borderWidth: 1,
      borderColor: colors.accent
    },
    trendDeltaText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11
    },
    trendDeltaTextNeutral: {
      color: colors.textMuted
    },
    trendDeltaTextActive: {
      color: colors.accent
    },
    weightSummaryAnchor: {
      marginBottom: spacing.md
    },
    weightMetricsRow: {
      flexDirection: "row",
      alignItems: "stretch",
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: colors.border,
      paddingVertical: spacing.md
    },
    weightMetricCell: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 4
    },
    metricColumnDivider: {
      width: 1,
      backgroundColor: colors.border,
      marginVertical: 2
    },
    weightMetricLabel: {
      ...typography.caption,
      ...typography.weightMedium,
      fontSize: 11,
      lineHeight: 14,
      color: colors.textMuted,
      marginBottom: 4,
      textAlign: "center"
    },
    weightMetricVal: {
      ...typography.h3,
      ...typography.weightExtraBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    weightSavedRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.successSoft,
      borderRadius: radii.sm,
      paddingHorizontal: 10,
      paddingVertical: 8,
      marginBottom: 10
    },
    weightSavedNotice: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      flex: 1,
      fontSize: 11,
      color: colors.success
    },
    adaptationGuardCallout: {
      borderLeftWidth: 2,
      borderLeftColor: colors.accent,
      paddingLeft: spacing.md,
      paddingVertical: 2,
      marginBottom: 14
    },
    adaptationGuardTag: {
      ...typography.label,
      fontSize: 10,
      color: colors.accent,
      marginBottom: 3
    },
    adaptationGuardMetric: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.textPrimary,
      marginBottom: 3
    },
    adaptationGuardText: {
      ...typography.caption,
      ...typography.weightRegular,
      fontSize: 11,
      color: colors.textSecondary,
      lineHeight: 16
    },
    weightActionsRow: {
      flexDirection: "row",
      gap: spacing.sm
    },
    logWeightPrimaryBtn: {
      ...buttons.primary.container,
      flex: 1,
      paddingHorizontal: 12
    },
    logWeightPrimaryBtnText: {
      ...buttons.primary.label
    },
    openReviewSecondaryBtn: {
      ...buttons.secondaryOutlined.container,
      minHeight: 48,
      paddingHorizontal: 14
    },
    openReviewSecondaryBtnReady: {
      borderColor: colors.accent
    },
    openReviewSecondaryBtnDisabled: {
      borderColor: colors.border,
      opacity: 0.55
    },
    openReviewSecondaryBtnText: {
      ...buttons.secondaryOutlined.label
    },
    openReviewSecondaryBtnTextReady: {
      color: colors.accent
    },
    openReviewSecondaryBtnTextDisabled: {
      color: colors.textMuted
    },
    cadenceHeaderRowPrimary: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: spacing.sm,
      marginBottom: spacing.sm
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
      gap: spacing.sm,
      marginBottom: 10
    },
    streakBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      flexShrink: 0,
      backgroundColor: colors.streakSoft,
      borderWidth: 1,
      borderColor: colors.streak,
      paddingHorizontal: 9,
      paddingVertical: 4,
      minHeight: 26,
      borderRadius: radii.pill
    },
    streakIndicator: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11,
      lineHeight: 14,
      color: colors.streak
    },
    cadenceToggleBtn: {
      ...buttons.tertiary.container,
      flexDirection: "row",
      gap: 3,
      minWidth: 64,
      minHeight: 32,
      paddingVertical: 4,
      paddingHorizontal: 8,
      flexShrink: 0
    },
    cadenceToggleText: {
      ...buttons.tertiary.label
    },
    cycleStartSubRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5
    },
    cycleStartSubText: {
      ...typography.caption,
      ...typography.weightMedium,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.textMuted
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
      ...typography.caption,
      ...typography.weightSemiBold,
      fontSize: 11,
      color: colors.textMuted
    },
    todayLabel: {
      ...typography.weightExtraBold,
      color: colors.accent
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
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    dayDotNumberToday: {
      ...typography.weightExtraBold,
      color: colors.accent
    },
    dayDotNumberFuture: {
      color: colors.textMuted
    },
    cycleStartCellTag: {
      ...typography.label,
      fontSize: 9,
      lineHeight: 12,
      letterSpacing: 0.3,
      color: colors.accent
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
      width: 32,
      height: 32,
      borderRadius: radii.pill,
      backgroundColor: "transparent",
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center"
    },
    monthNavLabel: {
      ...typography.bodySmall,
      ...typography.weightBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    monthWeekdayHeaderRow: {
      flexDirection: "row",
      marginBottom: 6
    },
    monthWeekdayHeaderText: {
      ...typography.label,
      flex: 1,
      textAlign: "center",
      fontSize: 10,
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
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      fontSize: 11,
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
      borderWidth: 1,
      borderColor: colors.warning,
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: radii.pill,
      flexShrink: 0,
      maxWidth: "100%"
    },
    adaptiveBadgeText: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.warning
    },
    metricValue: {
      ...typography.h1,
      ...typography.tabularNums,
      fontSize: 20,
      lineHeight: 26,
      color: colors.textPrimary
    },
    fatigueBadge: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      marginTop: 6,
      color: colors.warning,
      lineHeight: 17
    },
    standardSubtext: {
      ...typography.caption,
      ...typography.weightRegular,
      marginTop: 5,
      color: colors.textSecondary
    },
    perksHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 10,
      gap: spacing.sm
    },
    perksTitleGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      flex: 1
    },
    perksEmblemRing: {
      width: 32,
      height: 32,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: colors.accent,
      backgroundColor: "transparent",
      alignItems: "center",
      justifyContent: "center"
    },
    perksTitleCol: {
      flex: 1
    },
    perksTitle: {
      ...typography.h3,
      color: colors.textPrimary
    },
    perksSubtitle: {
      ...typography.caption,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      color: colors.accent
    },
    perksDesc: {
      ...typography.caption,
      ...typography.weightRegular,
      color: colors.textSecondary,
      lineHeight: 18
    },
    openPerksBtn: {
      ...buttons.tertiary.container,
      paddingHorizontal: 8
    },
    btnPressed: {
      opacity: 0.78
    },
    openPerksBtnText: {
      ...buttons.tertiary.label
    },
    proofCommitmentBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md
    },
    proofStatusRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: spacing.sm,
      gap: 6
    },
    proofStatus: {
      ...typography.caption,
      ...typography.weightBold,
      color: colors.textPrimary,
      flex: 1
    },
    proofStreakBadge: {
      ...typography.caption,
      ...typography.weightBold,
      ...typography.tabularNums,
      fontSize: 11,
      color: colors.success
    },
    hashLabel: {
      ...typography.label,
      fontSize: 10,
      color: colors.textMuted,
      marginBottom: 2
    },
    hashText: {
      ...typography.mono,
      fontSize: 11,
      color: colors.textPrimary,
      marginBottom: 6
    },
    lastTxSection: {
      marginTop: 6
    },
    proofAuditNotice: {
      ...typography.caption,
      ...typography.weightSemiBold,
      fontSize: 11,
      color: colors.success,
      marginTop: 2
    },
    emptyProofBox: {
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: spacing.md,
      paddingBottom: 2,
      alignItems: "center"
    },
    emptyProofText: {
      ...typography.bodySmall,
      ...typography.weightSemiBold,
      color: colors.textPrimary
    },
    emptyProofSub: {
      ...typography.caption,
      ...typography.weightRegular,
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
      padding: spacing.xl,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.modal
    },
    modalTitle: {
      ...typography.h2,
      ...typography.weightExtraBold,
      fontSize: 18,
      color: colors.textPrimary,
      marginBottom: 4
    },
    modalSubtitle: {
      ...typography.caption,
      ...typography.weightRegular,
      color: colors.textSecondary,
      marginBottom: 14,
      lineHeight: 17
    },
    inputLabel: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.textSecondary,
      marginBottom: 6
    },
    textInput: {
      ...typography.body,
      ...typography.weightSemiBold,
      ...typography.tabularNums,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      minHeight: 46,
      paddingHorizontal: 14,
      paddingVertical: 10,
      color: colors.textPrimary,
      marginBottom: spacing.md
    },
    errorText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.danger,
      marginBottom: 10
    },
    modalBtnRow: {
      flexDirection: "row",
      gap: spacing.sm,
      marginTop: 6
    },
    saveWeightBtn: {
      ...buttons.primary.container,
      flex: 1,
      minHeight: 44,
      paddingVertical: 11
    },
    saveWeightBtnDisabled: {
      opacity: 0.55
    },
    saveWeightBtnText: {
      ...buttons.primary.label,
      fontSize: 13
    },
    cancelWeightBtn: {
      ...buttons.secondaryOutlined.container,
      paddingHorizontal: spacing.lg
    },
    cancelWeightBtnText: {
      ...buttons.secondaryOutlined.label
    },
    walletDescription: {
      ...typography.caption,
      ...typography.weightRegular,
      ...typography.tabularNums,
      color: colors.textSecondary,
      lineHeight: 18,
      marginBottom: spacing.md
    },
    walletAddressBox: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: spacing.md,
      marginBottom: 10
    },
    walletSubLabel: {
      ...typography.label,
      fontSize: 10,
      color: colors.textMuted,
      marginBottom: 4
    },
    walletAddressText: {
      ...typography.mono,
      color: colors.textPrimary
    },
    walletBtnRow: {
      flexDirection: "row",
      gap: spacing.sm
    },
    walletActionBtn: {
      ...buttons.secondaryTonal.container,
      flex: 1,
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 10
    },
    walletActionBtnCopied: {
      backgroundColor: colors.successSoft,
      borderWidth: 1,
      borderColor: colors.success
    },
    walletActionBtnText: {
      ...buttons.secondaryTonal.label,
      fontSize: 12
    },
    walletActionBtnTextCopied: {
      color: colors.success
    },
    walletSecondaryBtn: {
      ...buttons.secondaryOutlined.container,
      flex: 1,
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 10
    },
    walletSecondaryBtnText: {
      ...buttons.secondaryOutlined.label,
      fontSize: 12
    },
    walletRevealToggleBtn: {
      flex: 0,
      marginTop: spacing.sm,
      marginBottom: 14
    },
    privateKeyWarningBox: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.danger,
      marginTop: spacing.sm,
      marginBottom: spacing.md
    },
    warningTitle: {
      ...typography.caption,
      ...typography.weightExtraBold,
      color: colors.danger,
      marginBottom: 4
    },
    warningText: {
      ...typography.caption,
      ...typography.weightRegular,
      fontSize: 11,
      color: colors.danger,
      lineHeight: 16
    },
    walletKeyText: {
      ...typography.mono,
      fontSize: 11,
      color: colors.textPrimary,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 10,
      borderRadius: radii.sm,
      marginBottom: spacing.sm
    },
    walletCopyKeyBtn: {
      ...buttons.tertiaryDanger.container,
      backgroundColor: colors.dangerSoft,
      borderWidth: 1,
      borderColor: colors.danger,
      borderRadius: radii.md
    },
    walletCopyKeyBtnText: {
      ...buttons.tertiaryDanger.label
    },
    walletFeedbackText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.success,
      marginTop: 8,
      marginBottom: 4
    },
    lastTxWrap: {
      marginTop: 10
    },
    walletSummaryAnchor: {
      marginBottom: spacing.md
    },
    balancesRow: {
      flexDirection: "row",
      alignItems: "stretch",
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: colors.border,
      paddingVertical: spacing.md
    },
    balanceCell: {
      flex: 1
    },
    balanceVerticalDivider: {
      width: 1,
      backgroundColor: colors.border,
      marginHorizontal: spacing.md,
      marginVertical: 2
    },
    balanceLabel: {
      ...typography.label,
      fontSize: 10,
      color: colors.textMuted,
      marginBottom: 4
    },
    balanceValue: {
      ...typography.h3,
      ...typography.weightExtraBold,
      ...typography.tabularNums,
      color: colors.textPrimary
    },
    mismatchBanner: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.danger,
      marginBottom: 10
    },
    mismatchTitle: {
      ...typography.caption,
      ...typography.weightExtraBold,
      color: colors.danger,
      marginBottom: 4
    },
    mismatchBody: {
      ...typography.caption,
      ...typography.weightRegular,
      fontSize: 11,
      color: colors.textPrimary,
      lineHeight: 16,
      marginBottom: spacing.sm
    },
    mismatchBtn: {
      ...buttons.secondaryOutlined.container,
      borderColor: colors.danger,
      backgroundColor: colors.surface
    },
    mismatchBtnText: {
      ...buttons.secondaryOutlined.label,
      color: colors.danger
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
      ...typography.caption,
      ...typography.weightBold,
      color: colors.warning
    },
    lowGasBody: {
      ...typography.caption,
      ...typography.weightRegular,
      fontSize: 11,
      color: colors.textSecondary,
      lineHeight: 16
    },
    walletKeyMaskedText: {
      ...typography.mono,
      color: colors.textMuted,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 10,
      borderRadius: radii.sm,
      marginBottom: 4
    },
    walletImportInput: {
      ...typography.mono,
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.textPrimary,
      minHeight: 46,
      paddingHorizontal: 14,
      paddingVertical: 10,
      marginBottom: 6
    },
    walletImportErrorText: {
      ...typography.caption,
      ...typography.weightSemiBold,
      color: colors.danger,
      marginBottom: 6
    },
    explorerLinkBtn: {
      ...buttons.tertiary.container,
      marginTop: spacing.xs
    },
    explorerLinkText: {
      ...buttons.tertiary.label,
      textDecorationLine: "underline"
    },
    governanceBtn: {
      ...buttons.secondaryTonal.container,
      flexDirection: "row",
      gap: spacing.sm
    },
    governanceBtnText: {
      ...buttons.secondaryTonal.label
    },
    quickGuideBtn: {
      ...buttons.secondaryOutlined.container,
      flexDirection: "row",
      justifyContent: "space-between",
      borderWidth: 1,
      borderColor: colors.border
    },
    quickGuideBtnSpaced: {
      marginBottom: 10
    },
    quickGuideLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm
    },
    quickGuideBtnText: {
      ...buttons.secondaryOutlined.label
    },
    signOutBtn: {
      ...buttons.tertiaryDanger.container,
      flexDirection: "row",
      gap: spacing.sm,
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      paddingHorizontal: 14
    },
    signOutBtnText: {
      ...buttons.tertiaryDanger.label,
      fontSize: 13
    }
  });
}
