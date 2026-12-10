import {
  AdaptivePlanCycle,
  Address,
  AnonymizedFeedRecord,
  AuthSessionMetadata,
  Bytes32,
  DailyPlan,
  DEFAULT_BASELINE_BIOMETRICS,
  SignedWorkoutClaimPayload,
  UserBiometrics,
  UserProfile,
  WeightLogEntry
} from "@dehealth/shared";
import {
  concat,
  getBytes,
  keccak256,
  Signer,
  toUtf8Bytes,
  Wallet
} from "ethers";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Dimensions,
  LayoutChangeEvent,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View
} from "react-native";
import { AppIcon, AppIconName } from "./src/components/AppIcon";
import {
  AppWalkthroughModal,
  createSpotlightTargetRegistry,
  markWalkthroughSeen,
  readWalkthroughSeenState,
  shouldAutoOpenWalkthrough,
  WalkthroughSeenState
} from "./src/components/AppWalkthroughModal";
import {
  ErrorNoticeModal,
  ErrorNoticePayload,
  toErrorNoticePayload
} from "./src/components/ErrorNoticeModal";
import {
  GooglePinRecoveryModal,
  GooglePinRecoveryMode
} from "./src/components/GooglePinRecoveryModal";
import { RewardPerksDrawer } from "./src/components/RewardPerksDrawer";
import { SkeletonBlock } from "./src/components/SkeletonBlock";
import { StreakFlameHeader } from "./src/components/StreakFlameHeader";
import { AnonymizedFeedScreen } from "./src/screens/AnonymizedFeedScreen";
import { DashboardScreen } from "./src/screens/DashboardScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import {
  DispatchSignedClaimOptions,
  MicroCheckInScreen
} from "./src/screens/MicroCheckInScreen";
import { OnboardingWizardScreen } from "./src/screens/OnboardingWizardScreen";
import {
  appendCycleToHistory,
  calculateAdherencePct,
  calculateLiveStreak,
  generate14DayPlan,
  getActiveDayIndex
} from "./src/services/adaptivePlanEngine";
import {
  AuthError,
  AuthSignInResult,
  cancelActiveExternalWalletRpc,
  cancelActiveWalletConnectPairing,
  clearPersistedAuthSession,
  getGoogleBoundWalletAddress,
  getPersistedAuthSession,
  getWalletConnectProjectId,
  handleIncomingOAuthRedirectUrl,
  openConnectedExternalWalletApp,
  purgeAuthSessionStorageKey,
  restoreExternalWalletSignerOnBoot,
  savePersistedAuthSession,
  signInWithGoogle,
  signInWithWalletConnect,
  signOutSession,
  startLocalSession,
  syncGoogleBoundWalletAddress
} from "./src/services/authService";
import {
  claimStreakReward,
  DEMO_VERIFYING_CONTRACT,
  fetchNativeEthBalance,
  fetchOnChainNonce,
  fetchTokenBalance,
  getRewardGateAddress,
  L2ServiceMode
} from "./src/services/l2ContractService";
import {
  decryptEmbeddedWalletWithPin,
  decryptVaultSnapshot,
  deriveE2eeVaultKey,
  encryptEmbeddedWalletWithPin,
  EncryptedVaultSnapshotPayload,
  encryptVaultSnapshot
} from "./src/services/cryptoService";
import {
  deleteAnonymizedFeedPost,
  EncryptedVaultBackupRecord,
  EncryptedVaultBackupResult,
  EncryptedVaultBackupUpsertInput,
  fetchAnonymizedFeed,
  fetchCheeredFeedIdsForUser,
  GoogleEmbeddedWalletBackupRecord,
  isDuplicateCheerError,
  isSupabaseConfigured,
  publishProofMilestone,
  pullEncryptedVaultBackup,
  pullGoogleEmbeddedWalletBackup,
  pushEncryptedVaultBackup,
  pushGoogleEmbeddedWalletBackup,
  sendPeerCheer
} from "./src/services/supabaseService";
import { evaluateDailyTarget } from "./src/services/profileEngine";
import {
  clearCachedE2eeVaultKey,
  DailyEphemeralLogBuffer,
  EphemeralBufferRolloverResult,
  formatLocalCalendarDateKey,
  getActivePlanCycle,
  getCachedE2eeVaultKey,
  getDailyProofSignedMap,
  getE2eeSyncUpdatedAtMs,
  getOnboardingCompletedAccounts,
  getPlanHistory,
  getUserBiometrics,
  getWeightLogs,
  makeDailyProofSignedKey,
  markOnboardingCompletedForAccount,
  purgeAdaptiveStorageKeys,
  purgeDailyEphemeralLogBuffer,
  replaceWeightLogs,
  rolloverStaleDailyEphemeralLogBuffer,
  saveActivePlanCycle,
  saveCachedE2eeVaultKey,
  saveDailyProofSigned,
  saveDailyProofSignedMap,
  saveE2eeSyncUpdatedAtMs,
  savePlanHistory,
  saveUserBiometrics,
  saveWeightLog,
  setActiveAdaptiveWalletAddress
} from "./src/storage/adaptiveStorage";
import {
  DEFAULT_GOVERNANCE_CONFIG,
  getGovernanceConfig,
  GovernanceConfig,
  purgeGovernanceStorageKey
} from "./src/storage/governanceStorage";
import { clearVaultSecret, SecureKeyStore } from "./src/storage/vaultKeyProvider";
import {
  clearStoredWallet,
  DEFAULT_LOCAL_WALLET_ACCOUNT_ID,
  exportWalletPrivateKey,
  getOrCreatePersistentWallet,
  importPersistentWallet
} from "./src/storage/walletStorage";
import {
  FONT_FAMILIES,
  ThemeProvider,
  ThemeTokens,
  useTheme,
  useThemeController
} from "./src/theme";

type ActiveTab = "checkin" | "dashboard" | "feed";

const INITIAL_FEED_ITEMS: readonly AnonymizedFeedRecord[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    user_pseudonym: "zephyr_runner",
    proof_hash:
      "0x8a3f2b1c9d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcd",
    streak_count: 14,
    created_at: "2026-11-11T08:15:00Z"
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    user_pseudonym: "iron_pulse_42",
    proof_hash:
      "0x4c9e1d2a7b8f03456789abcdef0123456789abcdef0123456789abcdef012345",
    streak_count: 7,
    created_at: "2026-11-11T06:40:00Z"
  }
];

const INITIAL_CHEERS: Readonly<Record<string, number>> = {
  "00000000-0000-4000-8000-000000000001": 12,
  "00000000-0000-4000-8000-000000000002": 5
};

const TAB_ITEMS: ReadonlyArray<{
  readonly id: ActiveTab;
  readonly label: string;
  readonly icon: AppIconName;
}> = [
  { id: "checkin", label: "Check-In", icon: "zap" },
  { id: "dashboard", label: "Dashboard", icon: "bar-chart-2" },
  { id: "feed", label: "Feed", icon: "users" }
];

function biometricsToUserProfile(bio: UserBiometrics): UserProfile {
  const bodyFatPct = bio.bodyFatPct ?? 18.5;
  const estimatedLbm = Number(
    (bio.weightKg * (1 - bodyFatPct / 100) * 0.55).toFixed(1)
  );
  return {
    age: bio.age,
    gender: bio.gender,
    bodyFatPct,
    muscleMassKg: Math.min(150, Math.max(10, estimatedLbm))
  };
}

/**
 * Selects the signer for an on-chain claim in a strict two-track architecture.
 * External wallet sessions (`metamask` / `walletconnect`) must use their external
 * EIP-1193 signer and never fall back to the embedded wallet. Google and local
 * sessions always sign in-app using their embedded wallet (`localWallet`).
 */
export function resolveClaimSigner(
  session: AuthSessionMetadata | null,
  externalSigner: Signer | null,
  localWallet: Signer | null
): Signer | undefined {
  const isExternalSession =
    session?.authMethod === "metamask" ||
    session?.authMethod === "walletconnect";
  if (isExternalSession) {
    if (!externalSigner) {
      throw new AuthError(
        "External wallet signer is disconnected. Please sign in again before signing."
      );
    }
    return externalSigner;
  }
  return localWallet ?? undefined;
}

/**
 * Selects the render-time signer for interactive UI screens with strict mutual
 * exclusivity: external sessions receive `externalSigner`, while `"google"` and
 * `"local"` sessions receive `localWallet` (never `externalSigner`).
 */
export function resolveRenderSigner(
  session: AuthSessionMetadata | null,
  externalSigner: Signer | null,
  localWallet: Signer | null
): Signer | null {
  const authMethod = session?.authMethod;
  if (authMethod === "metamask" || authMethod === "walletconnect") {
    return externalSigner;
  }
  if (authMethod === "google" || authMethod === "local") {
    return localWallet;
  }
  return null;
}

/**
 * Determines whether onboarding has been completed for the active session.
 * Any fresh sign-in without an explicit persisted completion record for its
 * `accountId` must complete OnboardingWizardScreen -> PlanPreviewModal first.
 */
export function isOnboardingCompleteForSession(params: {
  readonly session: AuthSessionMetadata | null;
  readonly storedBio: UserBiometrics | null;
  readonly storedCycle: AdaptivePlanCycle | null;
  readonly completedAccounts: Readonly<Record<string, number>>;
  readonly isFreshSignIn?: boolean;
}): boolean {
  if (!params.session || !params.storedBio || !params.storedCycle) {
    return false;
  }
  const accountKey = params.session.accountId.trim().toLowerCase();
  const recordedAt = params.completedAccounts[accountKey];
  if (typeof recordedAt === "number" && Number.isFinite(recordedAt) && recordedAt > 0) {
    return true;
  }
  if (params.isFreshSignIn) {
    return false;
  }
  return Object.keys(params.completedAccounts).length === 0;
}

export interface DerivedVaultMetrics {
  readonly streakCount: number;
  readonly fallbackBalanceDht: string;
  readonly lastLogTimestampMs: number | null;
}

export function deriveLiveMetricsFromVault(
  cycle: AdaptivePlanCycle,
  proofSignedMap: Readonly<Record<string, boolean>>,
  nowMs: number = Date.now()
): DerivedVaultMetrics {
  const streakCount = calculateLiveStreak(cycle, proofSignedMap, nowMs);
  const signedDaysCount = cycle.dailyPlans.reduce((count, plan, idx) => {
    const key =
      cycle.id.trim().length > 0
        ? makeDailyProofSignedKey(cycle.id, idx)
        : "";
    const isSigned =
      plan.completed || (key.length > 0 && proofSignedMap[key] === true);
    return isSigned ? count + 1 : count;
  }, 0);
  const fallbackBalanceDht = (
    Math.max(streakCount, signedDaysCount) * 10
  ).toFixed(1);

  let latestLogMs: number | null = null;
  for (let idx = 0; idx < cycle.dailyPlans.length; idx += 1) {
    const plan = cycle.dailyPlans[idx];
    if (!plan) continue;
    const key =
      cycle.id.trim().length > 0
        ? makeDailyProofSignedKey(cycle.id, idx)
        : "";
    const isSigned =
      plan.completed || (key.length > 0 && proofSignedMap[key] === true);
    if (!isSigned) continue;
    const parsedMs = Date.parse(`${plan.date}T00:00:00.000Z`);
    const dayMs = Number.isFinite(parsedMs)
      ? parsedMs
      : cycle.startDateMs + idx * 24 * 60 * 60 * 1000;
    if (latestLogMs === null || dayMs > latestLogMs) {
      latestLogMs = dayMs;
    }
  }

  return {
    streakCount,
    fallbackBalanceDht,
    lastLogTimestampMs: latestLogMs
  };
}

export interface HydratedVaultState {
  readonly storedBio: UserBiometrics | null;
  readonly storedCycle: AdaptivePlanCycle | null;
  readonly storedLogs: readonly WeightLogEntry[];
  readonly persistentWallet: Wallet;
  readonly proofSignedMap: Readonly<Record<string, boolean>>;
  readonly governanceConfig: GovernanceConfig;
  readonly storedAuthSession: AuthSessionMetadata | null;
  readonly externalSigner?: Signer | null;
  readonly activeEphemeralBuffer?: DailyEphemeralLogBuffer | null;
  readonly onboardingCompletedAccounts?: Readonly<Record<string, number>>;
  readonly boundWalletAddress?: Address | null;
  readonly hasWalletMismatch?: boolean;
  readonly restoreError?: string | null;
}

export interface VaultHydrationDeps {
  readonly getUserBiometrics: () => Promise<UserBiometrics | null>;
  readonly getActivePlanCycle: () => Promise<AdaptivePlanCycle | null>;
  readonly getWeightLogs: () => Promise<WeightLogEntry[]>;
  readonly getOrCreatePersistentWallet: (accountId?: string) => Promise<Wallet>;
  readonly getDailyProofSignedMap: () => Promise<Record<string, boolean>>;
  readonly getGovernanceConfig?: () => Promise<GovernanceConfig>;
  readonly getPersistedAuthSession?: () => Promise<AuthSessionMetadata | null>;
  readonly getOnboardingCompletedAccounts?: () => Promise<Record<string, number>>;
  readonly getGoogleBoundWalletAddress?: () => Promise<Address | null>;
  readonly restoreExternalSigner?: (
    session: AuthSessionMetadata
  ) => Promise<Signer | null>;
  readonly clearPersistedAuthSession?: () => Promise<void>;
  readonly rolloverStaleDailyEphemeralLogBuffer?: (
    todayDateKey?: string
  ) => Promise<EphemeralBufferRolloverResult>;
  readonly clearStoredWallet: (accountId?: string) => Promise<void>;
  readonly clearVaultSecret: () => Promise<void>;
  readonly purgeAdaptiveStorageKeys: () => Promise<void>;
  readonly purgeGovernanceStorageKey?: () => Promise<void>;
  readonly purgeAuthSessionStorageKey?: () => Promise<void>;
  readonly setActiveWalletAddress?: (walletAddress: string | null) => void;
  readonly getE2eeSyncUpdatedAtMs?: () => Promise<number | null>;
  readonly saveUserBiometrics?: (biometrics: UserBiometrics) => Promise<void>;
  readonly saveActivePlanCycle?: (cycle: AdaptivePlanCycle) => Promise<void>;
  readonly replaceWeightLogs?: (entries: readonly WeightLogEntry[]) => Promise<void>;
  readonly saveDailyProofSignedMap?: (
    map: Readonly<Record<string, boolean>>
  ) => Promise<void>;
  readonly saveE2eeSyncUpdatedAtMs?: (updatedAtMs: number) => Promise<void>;
  readonly markOnboardingCompletedForAccount?: (
    accountId: string,
    completedAtMs?: number
  ) => Promise<void>;
  readonly getCachedE2eeVaultKey?: (
    walletAddress: string
  ) => Promise<Bytes32 | null>;
  readonly saveCachedE2eeVaultKey?: (
    walletAddress: string,
    keyHex: Bytes32
  ) => Promise<void>;
  readonly clearCachedE2eeVaultKey?: (walletAddress: string) => Promise<void>;
  readonly pullEncryptedVaultBackup?: (
    walletAddress: Address
  ) => Promise<EncryptedVaultBackupRecord | null>;
}

const DEFAULT_VAULT_HYDRATION_DEPS: VaultHydrationDeps = {
  getUserBiometrics,
  getActivePlanCycle,
  getWeightLogs,
  getOrCreatePersistentWallet: (accountId?: string) =>
    getOrCreatePersistentWallet(undefined, accountId),
  getDailyProofSignedMap,
  getGovernanceConfig,
  getPersistedAuthSession,
  getOnboardingCompletedAccounts,
  getGoogleBoundWalletAddress,
  restoreExternalSigner: restoreExternalWalletSignerOnBoot,
  clearPersistedAuthSession,
  rolloverStaleDailyEphemeralLogBuffer,
  clearStoredWallet: (accountId?: string) =>
    clearStoredWallet(undefined, accountId),
  clearVaultSecret,
  purgeAdaptiveStorageKeys,
  purgeGovernanceStorageKey,
  purgeAuthSessionStorageKey,
  setActiveWalletAddress: setActiveAdaptiveWalletAddress,
  getE2eeSyncUpdatedAtMs,
  saveUserBiometrics,
  saveActivePlanCycle,
  replaceWeightLogs,
  saveDailyProofSignedMap,
  saveE2eeSyncUpdatedAtMs,
  markOnboardingCompletedForAccount,
  getCachedE2eeVaultKey,
  saveCachedE2eeVaultKey,
  clearCachedE2eeVaultKey,
  pullEncryptedVaultBackup
};

export function isEmbeddedAuthMethod(
  authMethod: AuthSessionMetadata["authMethod"]
): boolean {
  return authMethod === "google" || authMethod === "local";
}

function computeLegacyMismatchedE2eeKeyHex(
  walletAddress: Address,
  localPrivateKey: string | null | undefined
): Bytes32 | null {
  if (
    typeof localPrivateKey !== "string" ||
    !/^0x[0-9a-fA-F]{64}$/.test(localPrivateKey.trim())
  ) {
    return null;
  }
  const normalizedAddr = walletAddress.trim().toLowerCase();
  return keccak256(
    concat([
      getBytes(localPrivateKey.trim()),
      toUtf8Bytes(`dehealth.e2ee.aes256gcm.v1:${normalizedAddr}`)
    ])
  ) as Bytes32;
}

async function evictLegacyMismatchedCachedKeyIfNeeded(
  params: {
    readonly session: AuthSessionMetadata;
    readonly walletAddress: Address;
    readonly localPrivateKey?: string | null;
  },
  deps: {
    readonly getCachedE2eeVaultKey?: (
      walletAddress: string
    ) => Promise<Bytes32 | null>;
    readonly clearCachedE2eeVaultKey?: (walletAddress: string) => Promise<void>;
  } = {}
): Promise<void> {
  if (isEmbeddedAuthMethod(params.session.authMethod)) {
    return;
  }
  const legacyWrongKey = computeLegacyMismatchedE2eeKeyHex(
    params.walletAddress,
    params.localPrivateKey
  );
  if (!legacyWrongKey) {
    return;
  }
  const resolveGetCached = deps.getCachedE2eeVaultKey ?? getCachedE2eeVaultKey;
  const resolveClearCached =
    deps.clearCachedE2eeVaultKey ?? clearCachedE2eeVaultKey;
  const cachedKey = await resolveGetCached(params.walletAddress).catch(
    () => null
  );
  if (
    cachedKey &&
    cachedKey.toLowerCase() === legacyWrongKey.toLowerCase()
  ) {
    await resolveClearCached(params.walletAddress).catch(() => undefined);
  }
}

export async function hydrateVaultData(
  deps: VaultHydrationDeps = DEFAULT_VAULT_HYDRATION_DEPS
): Promise<HydratedVaultState> {
  const resolveGov = deps.getGovernanceConfig ?? getGovernanceConfig;
  const resolveAuth = deps.getPersistedAuthSession ?? getPersistedAuthSession;
  const resolveOnboardingAccounts =
    deps.getOnboardingCompletedAccounts ?? getOnboardingCompletedAccounts;
  const resolveBoundWallet =
    deps.getGoogleBoundWalletAddress ?? getGoogleBoundWalletAddress;
  const resolveRestoreSigner =
    deps.restoreExternalSigner ?? restoreExternalWalletSignerOnBoot;
  const resolveClearAuth =
    deps.clearPersistedAuthSession ?? clearPersistedAuthSession;
  const resolveRollover =
    deps.rolloverStaleDailyEphemeralLogBuffer ??
    rolloverStaleDailyEphemeralLogBuffer;

  // Hydrate governance and auth session first so per-account wallet slot and
  // per-wallet storage namespace are resolved before reading biometric state.
  const governanceConfig = await resolveGov();
  const storedAuthSession = await resolveAuth();

  const walletAccountId =
    storedAuthSession?.authMethod === "google"
      ? storedAuthSession.accountId
      : DEFAULT_LOCAL_WALLET_ACCOUNT_ID;
  const persistentWallet = await deps.getOrCreatePersistentWallet(
    walletAccountId
  );

  let effectiveAuthSession: AuthSessionMetadata | null = storedAuthSession;
  let externalSigner: Signer | null = null;
  let boundWalletAddress: Address | null =
    storedAuthSession?.authMethod === "local"
      ? (persistentWallet.address as Address)
      : null;
  let hasWalletMismatch = false;

  if (storedAuthSession?.authMethod === "google") {
    const remoteBound = await resolveBoundWallet().catch(() => null);
    boundWalletAddress = remoteBound ?? storedAuthSession.walletAddress;
    hasWalletMismatch = Boolean(
      remoteBound &&
        remoteBound.toLowerCase() !== persistentWallet.address.toLowerCase()
    );
  } else if (
    storedAuthSession &&
    (storedAuthSession.authMethod === "metamask" ||
      storedAuthSession.authMethod === "walletconnect")
  ) {
    try {
      externalSigner = await resolveRestoreSigner(storedAuthSession);
    } catch {
      externalSigner = null;
    }
    if (!externalSigner) {
      await resolveClearAuth();
      effectiveAuthSession = null;
    }
  }

  deps.setActiveWalletAddress?.(effectiveAuthSession?.walletAddress ?? null);

  let [storedBio, storedCycle, storedLogs, proofSignedMap] =
    await Promise.all([
      deps.getUserBiometrics(),
      deps.getActivePlanCycle(),
      deps.getWeightLogs(),
      deps.getDailyProofSignedMap()
    ]);

  // Read onboarding accounts after deps.getUserBiometrics() so injected test
  // backends initialize defaultAdaptiveStorage before fallback helpers run.
  let onboardingCompletedAccounts = await resolveOnboardingAccounts().catch(
    () => ({})
  );

  const rolloverResult = await resolveRollover(formatLocalCalendarDateKey());
  let restoreError: string | null = null;

  if (effectiveAuthSession) {
    await evictLegacyMismatchedCachedKeyIfNeeded(
      {
        session: effectiveAuthSession,
        walletAddress: effectiveAuthSession.walletAddress,
        localPrivateKey: persistentWallet.privateKey
      },
      deps
    );
    const resolvePull = deps.pullEncryptedVaultBackup ?? pullEncryptedVaultBackup;
    const remoteBackup = await resolvePull(
      effectiveAuthSession.walletAddress
    ).catch(() => null);

    if (remoteBackup) {
      const resolveGetUpdatedAt =
        deps.getE2eeSyncUpdatedAtMs ?? getE2eeSyncUpdatedAtMs;
      const localUpdatedAtMs = await resolveGetUpdatedAt().catch(() => null);
      const remoteUpdatedAtRaw = Date.parse(remoteBackup.updated_at);
      const remoteUpdatedAtMs = Number.isFinite(remoteUpdatedAtRaw)
        ? remoteUpdatedAtRaw
        : 0;
      const hasCompleteLocalVault = Boolean(storedBio && storedCycle);
      const shouldAttemptCloudDecrypt =
        !hasCompleteLocalVault || remoteUpdatedAtMs > (localUpdatedAtMs ?? 0);

      if (shouldAttemptCloudDecrypt) {
        const isEmbeddedSession =
          effectiveAuthSession.authMethod === "google" ||
          effectiveAuthSession.authMethod === "local";
        const syncDeps: E2eeVaultSyncDeps = {
          getCachedE2eeVaultKey: deps.getCachedE2eeVaultKey,
          saveCachedE2eeVaultKey: deps.saveCachedE2eeVaultKey,
          clearCachedE2eeVaultKey: deps.clearCachedE2eeVaultKey,
          saveUserBiometrics: deps.saveUserBiometrics,
          saveActivePlanCycle: deps.saveActivePlanCycle,
          replaceWeightLogs: deps.replaceWeightLogs,
          saveDailyProofSignedMap: deps.saveDailyProofSignedMap,
          saveE2eeSyncUpdatedAtMs: deps.saveE2eeSyncUpdatedAtMs,
          markOnboardingCompletedForAccount:
            deps.markOnboardingCompletedForAccount
        };
        try {
          const decrypted = await decryptRemoteBackupAndApplyToLocal(
            {
              session: effectiveAuthSession,
              walletAddress: effectiveAuthSession.walletAddress,
              embeddedPrivateKey: isEmbeddedSession
                ? persistentWallet.privateKey
                : null,
              signer: externalSigner,
              remoteBackup,
              remoteUpdatedAtMs,
              localUpdatedAtMs,
              hasCompleteLocalVault,
              existingOnboardingAccounts: onboardingCompletedAccounts
            },
            syncDeps
          );
          if (decrypted) {
            storedBio = decrypted.storedBio;
            storedCycle = decrypted.storedCycle;
            storedLogs = decrypted.storedLogs;
            proofSignedMap = decrypted.proofSignedMap;
            onboardingCompletedAccounts = decrypted.onboardingCompletedAccounts;
          }
        } catch (err: unknown) {
          restoreError =
            err instanceof CloudBackupDecryptionMismatchError
              ? err.message
              : toVaultUnlockNoticeMessage(err);
        }
      }
    }
  }

  return {
    storedBio,
    storedCycle,
    storedLogs,
    persistentWallet,
    proofSignedMap,
    governanceConfig,
    storedAuthSession: effectiveAuthSession,
    externalSigner,
    activeEphemeralBuffer: rolloverResult.activeBuffer,
    onboardingCompletedAccounts,
    boundWalletAddress,
    hasWalletMismatch,
    restoreError
  };
}

export async function resetVaultAndRecover(
  deps: VaultHydrationDeps = DEFAULT_VAULT_HYDRATION_DEPS
): Promise<HydratedVaultState> {
  const resolveAuth = deps.getPersistedAuthSession ?? getPersistedAuthSession;
  const currentSession = await resolveAuth().catch(() => null);
  if (currentSession?.authMethod === "google") {
    await deps.clearStoredWallet(currentSession.accountId);
  }
  await deps.clearStoredWallet(DEFAULT_LOCAL_WALLET_ACCOUNT_ID);
  await deps.clearVaultSecret();
  await deps.purgeAdaptiveStorageKeys();
  const purgeGov = deps.purgeGovernanceStorageKey ?? purgeGovernanceStorageKey;
  await purgeGov();
  const purgeAuth = deps.purgeAuthSessionStorageKey ?? purgeAuthSessionStorageKey;
  await purgeAuth();
  return hydrateVaultData(deps);
}

export interface E2eeVaultSyncDeps {
  readonly getUserBiometrics?: () => Promise<UserBiometrics | null>;
  readonly getActivePlanCycle?: () => Promise<AdaptivePlanCycle | null>;
  readonly getWeightLogs?: () => Promise<WeightLogEntry[]>;
  readonly getDailyProofSignedMap?: () => Promise<Record<string, boolean>>;
  readonly getE2eeSyncUpdatedAtMs?: () => Promise<number | null>;
  readonly getOnboardingCompletedAccounts?: () => Promise<Record<string, number>>;
  readonly rolloverStaleDailyEphemeralLogBuffer?: (
    todayDateKey?: string
  ) => Promise<EphemeralBufferRolloverResult>;
  readonly saveUserBiometrics?: (biometrics: UserBiometrics) => Promise<void>;
  readonly saveActivePlanCycle?: (cycle: AdaptivePlanCycle) => Promise<void>;
  readonly replaceWeightLogs?: (entries: readonly WeightLogEntry[]) => Promise<void>;
  readonly saveDailyProofSignedMap?: (
    map: Readonly<Record<string, boolean>>
  ) => Promise<void>;
  readonly saveE2eeSyncUpdatedAtMs?: (updatedAtMs: number) => Promise<void>;
  readonly markOnboardingCompletedForAccount?: (
    accountId: string,
    completedAtMs?: number
  ) => Promise<void>;
  readonly getCachedE2eeVaultKey?: (
    walletAddress: string
  ) => Promise<Bytes32 | null>;
  readonly saveCachedE2eeVaultKey?: (
    walletAddress: string,
    keyHex: Bytes32
  ) => Promise<void>;
  readonly clearCachedE2eeVaultKey?: (walletAddress: string) => Promise<void>;
  readonly pullEncryptedVaultBackup?: (
    walletAddress: Address
  ) => Promise<EncryptedVaultBackupRecord | null>;
  readonly pushEncryptedVaultBackup?: (
    input: EncryptedVaultBackupUpsertInput
  ) => Promise<EncryptedVaultBackupResult>;
  readonly setActiveWalletAddress?: (walletAddress: string | null) => void;
  readonly onUnlockingStateChange?: (unlocking: boolean) => void;
}

export interface ScopedVaultRestoreResult {
  readonly storedBio: UserBiometrics | null;
  readonly storedCycle: AdaptivePlanCycle | null;
  readonly storedLogs: WeightLogEntry[];
  readonly proofSignedMap: Record<string, boolean>;
  readonly onboardingCompletedAccounts: Record<string, number>;
  readonly activeEphemeralBuffer: DailyEphemeralLogBuffer | null;
  readonly restoredFromCloud: boolean;
  readonly restoreError?: string | null;
}

function toVaultUnlockNoticeMessage(err: unknown): string {
  const detail = err instanceof Error && err.message.trim().length > 0
    ? ` (${err.message.trim()})`
    : "";
  return `Sign the DeHealth vault unlock message in your connected wallet to restore your cross-device encrypted data.${detail}`;
}

class CloudBackupDecryptionMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CloudBackupDecryptionMismatchError";
  }
}

interface AppliedCloudBackupResult {
  readonly storedBio: UserBiometrics;
  readonly storedCycle: AdaptivePlanCycle;
  readonly storedLogs: WeightLogEntry[];
  readonly proofSignedMap: Record<string, boolean>;
  readonly onboardingCompletedAccounts: Record<string, number>;
}

async function decryptRemoteBackupAndApplyToLocal(
  params: {
    readonly session: AuthSessionMetadata;
    readonly walletAddress: Address;
    readonly embeddedPrivateKey?: string | null;
    readonly signer?: Signer | null;
    readonly silentOnly?: boolean;
    readonly remoteBackup: EncryptedVaultBackupRecord;
    readonly remoteUpdatedAtMs: number;
    readonly localUpdatedAtMs: number | null;
    readonly hasCompleteLocalVault: boolean;
    readonly existingOnboardingAccounts: Record<string, number>;
  },
  deps: E2eeVaultSyncDeps
): Promise<AppliedCloudBackupResult | null> {
  const resolveGetCached = deps.getCachedE2eeVaultKey ?? getCachedE2eeVaultKey;
  const resolveSaveCached = deps.saveCachedE2eeVaultKey ?? saveCachedE2eeVaultKey;
  const resolveClearCached =
    deps.clearCachedE2eeVaultKey ?? clearCachedE2eeVaultKey;

  const bundle = {
    ciphertext: params.remoteBackup.ciphertext,
    iv: params.remoteBackup.iv,
    schemaVersion: params.remoteBackup.schema_version
  };

  let decrypted: EncryptedVaultSnapshotPayload;
  const cachedKey = await resolveGetCached(params.walletAddress).catch(() => null);

  if (cachedKey) {
    try {
      decrypted = decryptVaultSnapshot(bundle, cachedKey, params.walletAddress);
    } catch {
      // Cached key failed authentication (e.g. stale or non-canonical prior signature).
      // Evict it immediately and fall back to fresh wallet signature derivation.
      await resolveClearCached(params.walletAddress).catch(() => undefined);
      if (params.silentOnly) {
        return null;
      }
      if (!params.embeddedPrivateKey && !params.signer) {
        throw new Error(
          "Cached vault key failed decryption and no active signer is available to re-derive it."
        );
      }
      const freshKey = await resolveOrDeriveE2eeVaultKey(
        {
          walletAddress: params.walletAddress,
          embeddedPrivateKey: params.embeddedPrivateKey,
          signer: params.signer,
          bypassCache: true,
          deferCacheSave: true
        },
        deps
      );
      if (!freshKey) {
        throw new Error(
          "Encrypted vault key is unavailable without an active signer."
        );
      }
      try {
        decrypted = decryptVaultSnapshot(bundle, freshKey, params.walletAddress);
      } catch (decryptErr: unknown) {
        const reason =
          decryptErr instanceof Error ? decryptErr.message : "decryption mismatch";
        throw new CloudBackupDecryptionMismatchError(
          `The remote encrypted backup could not be decrypted with this wallet's current signature (${reason}). It may have been created by an older app build or a non-deterministic wallet signer. Re-sync from your other device after updating, or complete onboarding to start a fresh encrypted backup.`
        );
      }
      await resolveSaveCached(params.walletAddress, freshKey).catch(() => undefined);
    }
  } else {
    const keyHex = await resolveOrDeriveE2eeVaultKey(
      {
        walletAddress: params.walletAddress,
        embeddedPrivateKey: params.embeddedPrivateKey,
        signer: params.silentOnly ? null : params.signer,
        deferCacheSave: true
      },
      deps
    );
    if (!keyHex) {
      if (!params.silentOnly) {
        throw new Error("Encrypted vault key is unavailable without an active signer.");
      }
      return null;
    }
    try {
      decrypted = decryptVaultSnapshot(bundle, keyHex, params.walletAddress);
    } catch (decryptErr: unknown) {
      const reason =
        decryptErr instanceof Error ? decryptErr.message : "decryption mismatch";
      throw new CloudBackupDecryptionMismatchError(
        `The remote encrypted backup could not be decrypted with this wallet's current signature (${reason}). It may have been created by an older app build or a non-deterministic wallet signer. Re-sync from your other device after updating, or complete onboarding to start a fresh encrypted backup.`
      );
    }
    await resolveSaveCached(params.walletAddress, keyHex).catch(() => undefined);
  }

  const effectiveRemoteUpdatedAtMs = Math.max(
    decrypted.updatedAtMs,
    params.remoteUpdatedAtMs
  );
  if (
    params.hasCompleteLocalVault &&
    effectiveRemoteUpdatedAtMs <= (params.localUpdatedAtMs ?? 0)
  ) {
    return null;
  }

  const resolveSaveBio = deps.saveUserBiometrics ?? saveUserBiometrics;
  const resolveSaveCycle = deps.saveActivePlanCycle ?? saveActivePlanCycle;
  const resolveReplaceLogs = deps.replaceWeightLogs ?? replaceWeightLogs;
  const resolveSaveProofMap =
    deps.saveDailyProofSignedMap ?? saveDailyProofSignedMap;
  const resolveSaveUpdatedAt =
    deps.saveE2eeSyncUpdatedAtMs ?? saveE2eeSyncUpdatedAtMs;
  const resolveMarkOnboarding =
    deps.markOnboardingCompletedForAccount ?? markOnboardingCompletedForAccount;

  await Promise.all([
    resolveSaveBio(decrypted.profile),
    resolveSaveCycle(decrypted.activeCycle),
    resolveReplaceLogs(decrypted.weightLogs),
    resolveSaveProofMap(decrypted.proofSignedMap),
    resolveSaveUpdatedAt(effectiveRemoteUpdatedAtMs),
    resolveMarkOnboarding(
      params.session.accountId,
      effectiveRemoteUpdatedAtMs
    )
  ]);

  const accountKey = params.session.accountId.trim().toLowerCase();
  return {
    storedBio: decrypted.profile,
    storedCycle: decrypted.activeCycle,
    storedLogs: [...decrypted.weightLogs],
    proofSignedMap: { ...decrypted.proofSignedMap },
    onboardingCompletedAccounts: {
      ...params.existingOnboardingAccounts,
      [accountKey]: effectiveRemoteUpdatedAtMs
    }
  };
}

const inFlightKeyDerivationByWallet = new Map<string, Promise<Bytes32>>();

/**
 * Clears tracked in-flight E2EE vault key derivation promises (e.g. during sign-out)
 * so a quick reconnect immediately triggers a fresh wallet signature request.
 */
export function clearInFlightE2eeKeyDerivations(): void {
  inFlightKeyDerivationByWallet.clear();
}

async function resolveOrDeriveE2eeVaultKey(
  params: {
    readonly walletAddress: Address;
    readonly embeddedPrivateKey?: string | null;
    readonly signer?: Signer | null;
    readonly bypassCache?: boolean;
    readonly deferCacheSave?: boolean;
  },
  deps: E2eeVaultSyncDeps
): Promise<Bytes32 | null> {
  const resolveGetCached = deps.getCachedE2eeVaultKey ?? getCachedE2eeVaultKey;
  const resolveSaveCached = deps.saveCachedE2eeVaultKey ?? saveCachedE2eeVaultKey;

  if (!params.bypassCache) {
    const cachedKey = await resolveGetCached(params.walletAddress).catch(
      () => null
    );
    if (cachedKey) {
      return cachedKey;
    }
  }

  if (!params.embeddedPrivateKey && !params.signer) {
    return null;
  }

  const normalizedWallet = params.walletAddress.toLowerCase();
  const existingPromise = inFlightKeyDerivationByWallet.get(normalizedWallet);
  if (existingPromise) {
    return existingPromise;
  }

  const derivationPromise = (async (): Promise<Bytes32> => {
    const derived = await deriveE2eeVaultKey({
      walletAddress: params.walletAddress,
      embeddedPrivateKey: params.embeddedPrivateKey,
      signer: params.signer
    });
    if (!params.deferCacheSave) {
      await resolveSaveCached(params.walletAddress, derived).catch(
        () => undefined
      );
    }
    return derived;
  })();

  inFlightKeyDerivationByWallet.set(normalizedWallet, derivationPromise);
  try {
    return await derivationPromise;
  } finally {
    if (inFlightKeyDerivationByWallet.get(normalizedWallet) === derivationPromise) {
      inFlightKeyDerivationByWallet.delete(normalizedWallet);
    }
  }
}

/**
 * Encrypts the wallet's longitudinal snapshot client-side with AES-256-GCM
 * and pushes the opaque ciphertext bundle to Supabase. Stamps `E2EE_SYNC_UPDATED_AT_MS`
 * only after a live push succeeds so failed/offline pushes never mask newer cloud backups.
 */
export async function syncEncryptedVaultSnapshotToCloud(
  params: {
    readonly walletAddress: Address;
    readonly snapshot: EncryptedVaultSnapshotPayload;
    readonly embeddedPrivateKey?: string | null;
    readonly signer?: Signer | null;
  },
  deps: E2eeVaultSyncDeps = {}
): Promise<EncryptedVaultBackupResult | null> {
  const resolveSaveUpdatedAt = deps.saveE2eeSyncUpdatedAtMs ?? saveE2eeSyncUpdatedAtMs;
  const resolvePush = deps.pushEncryptedVaultBackup ?? pushEncryptedVaultBackup;

  const keyHex = await resolveOrDeriveE2eeVaultKey(
    {
      walletAddress: params.walletAddress,
      embeddedPrivateKey: params.embeddedPrivateKey,
      signer: params.signer
    },
    deps
  );
  if (!keyHex) {
    return null;
  }

  const effectiveUpdatedAtMs = Math.max(params.snapshot.updatedAtMs, Date.now());
  const snapshotToEncrypt: EncryptedVaultSnapshotPayload = {
    ...params.snapshot,
    updatedAtMs: effectiveUpdatedAtMs
  };
  const bundle = encryptVaultSnapshot(
    snapshotToEncrypt,
    keyHex,
    params.walletAddress
  );
  const pushResult = await resolvePush({
    walletAddress: params.walletAddress,
    ciphertext: bundle.ciphertext,
    iv: bundle.iv,
    schemaVersion: bundle.schemaVersion
  });

  if (pushResult.mode === "live") {
    const serverUpdatedAtMs = Date.parse(pushResult.record.updated_at);
    const syncedTimestampMs = Number.isFinite(serverUpdatedAtMs)
      ? Math.max(effectiveUpdatedAtMs, serverUpdatedAtMs)
      : effectiveUpdatedAtMs;
    await resolveSaveUpdatedAt(syncedTimestampMs).catch(() => undefined);
  }

  return pushResult;
}

/**
 * Activates the wallet-specific storage namespace and hydrates local encrypted records.
 * When local state is absent (e.g., new device login) or stale relative to Supabase's
 * encrypted backup for `walletAddress`, pulls & decrypts the remote E2EE backup client-side
 * and restores it into local encrypted storage.
 */
export async function restoreOrHydrateScopedVaultOnSignIn(
  params: {
    readonly session: AuthSessionMetadata;
    readonly walletAddress: Address;
    readonly embeddedPrivateKey?: string | null;
    readonly signer?: Signer | null;
    readonly dateKey?: string;
    readonly silentOnly?: boolean;
  },
  deps: E2eeVaultSyncDeps = {}
): Promise<ScopedVaultRestoreResult> {
  const resolveSetWallet = deps.setActiveWalletAddress ?? setActiveAdaptiveWalletAddress;
  const resolveGetBio = deps.getUserBiometrics ?? getUserBiometrics;
  const resolveGetCycle = deps.getActivePlanCycle ?? getActivePlanCycle;
  const resolveGetLogs = deps.getWeightLogs ?? getWeightLogs;
  const resolveGetProofMap = deps.getDailyProofSignedMap ?? getDailyProofSignedMap;
  const resolveGetUpdatedAt = deps.getE2eeSyncUpdatedAtMs ?? getE2eeSyncUpdatedAtMs;
  const resolveGetOnboarding =
    deps.getOnboardingCompletedAccounts ?? getOnboardingCompletedAccounts;
  const resolveRollover =
    deps.rolloverStaleDailyEphemeralLogBuffer ??
    rolloverStaleDailyEphemeralLogBuffer;
  const resolvePull = deps.pullEncryptedVaultBackup ?? pullEncryptedVaultBackup;

  resolveSetWallet(params.walletAddress);
  deps.onUnlockingStateChange?.(true);

  try {
    const [
      localBio,
      localCycle,
      localLogs,
      localProofMap,
      localUpdatedAtMs,
      onboardingCompletedAccounts,
      rolloverResult,
      remoteBackup
    ] = await Promise.all([
      resolveGetBio(),
      resolveGetCycle(),
      resolveGetLogs(),
      resolveGetProofMap(),
      resolveGetUpdatedAt().catch(() => null),
      resolveGetOnboarding().catch(() => ({})),
      resolveRollover(params.dateKey ?? formatLocalCalendarDateKey()),
      resolvePull(params.walletAddress).catch(() => null)
    ]);

    const hasCompleteLocalVault = Boolean(localBio && localCycle);
    const remoteUpdatedAtRaw = remoteBackup
      ? Date.parse(remoteBackup.updated_at)
      : Number.NaN;
    const remoteUpdatedAtMs = Number.isFinite(remoteUpdatedAtRaw)
      ? remoteUpdatedAtRaw
      : 0;
    const shouldAttemptCloudDecrypt =
      Boolean(remoteBackup) &&
      (!hasCompleteLocalVault || remoteUpdatedAtMs > (localUpdatedAtMs ?? 0));

    let restoreError: string | null = null;
    if (shouldAttemptCloudDecrypt && remoteBackup) {
      try {
        const applied = await decryptRemoteBackupAndApplyToLocal(
          {
            session: params.session,
            walletAddress: params.walletAddress,
            embeddedPrivateKey: params.embeddedPrivateKey,
            signer: params.signer,
            silentOnly: params.silentOnly,
            remoteBackup,
            remoteUpdatedAtMs,
            localUpdatedAtMs,
            hasCompleteLocalVault,
            existingOnboardingAccounts: onboardingCompletedAccounts
          },
          deps
        );
        if (applied) {
          return {
            ...applied,
            activeEphemeralBuffer: rolloverResult.activeBuffer,
            restoredFromCloud: true,
            restoreError: null
          };
        }
      } catch (err: unknown) {
        restoreError =
          err instanceof CloudBackupDecryptionMismatchError
            ? err.message
            : toVaultUnlockNoticeMessage(err);
      }
    }

    return {
      storedBio: localBio,
      storedCycle: localCycle,
      storedLogs: localLogs,
      proofSignedMap: localProofMap,
      onboardingCompletedAccounts,
      activeEphemeralBuffer: rolloverResult.activeBuffer,
      restoredFromCloud: false,
      restoreError
    };
  } finally {
    deps.onUnlockingStateChange?.(false);
  }
}

export type AuthenticatedRouteMode =
  | "login"
  | "unlocking-vault"
  | "onboarding"
  | "app";

export function resolveAuthenticatedRouteMode(params: {
  readonly authSession: AuthSessionMetadata | null;
  readonly hasCompletedOnboarding: boolean;
  readonly hasStoredBio: boolean;
  readonly isUnlockingRemoteVault: boolean;
}): AuthenticatedRouteMode {
  if (!params.authSession) {
    return "login";
  }
  if (!params.hasStoredBio && params.isUnlockingRemoteVault) {
    return "unlocking-vault";
  }
  if (!params.hasCompletedOnboarding) {
    return "onboarding";
  }
  return "app";
}

export interface GooglePinActionResolution {
  readonly mode: GooglePinRecoveryMode | null;
  readonly remoteBackup: GoogleEmbeddedWalletBackupRecord | null;
}

export async function resolveGooglePinActionOnSignIn(
  params: {
    readonly session: AuthSessionMetadata;
    readonly walletAddress: Address;
  },
  deps: {
    readonly pullGoogleEmbeddedWalletBackup?: (
      googleUserId: string
    ) => Promise<GoogleEmbeddedWalletBackupRecord | null>;
    readonly isSupabaseConfigured?: () => boolean;
  } = {}
): Promise<GooglePinActionResolution> {
  if (params.session.authMethod !== "google") {
    return { mode: null, remoteBackup: null };
  }
  const hasSupabase =
    (deps.isSupabaseConfigured ?? isSupabaseConfigured)() ||
    deps.pullGoogleEmbeddedWalletBackup !== undefined;
  if (!hasSupabase) {
    return { mode: null, remoteBackup: null };
  }
  const resolvePull =
    deps.pullGoogleEmbeddedWalletBackup ?? pullGoogleEmbeddedWalletBackup;
  const remoteBackup = await resolvePull(params.session.accountId);
  if (!remoteBackup) {
    return { mode: "create", remoteBackup: null };
  }
  if (
    remoteBackup.wallet_address.toLowerCase() !==
    params.walletAddress.toLowerCase()
  ) {
    return { mode: "unlock", remoteBackup };
  }
  return { mode: null, remoteBackup };
}

export async function completeGooglePinUnlockAndRestore(
  params: {
    readonly session: AuthSessionMetadata;
    readonly pin: string;
    readonly remoteBackup: GoogleEmbeddedWalletBackupRecord;
    readonly keyStore?: SecureKeyStore;
  },
  deps?: E2eeVaultSyncDeps & {
    readonly importPersistentWallet?: (
      privateKey: string,
      keyStore?: SecureKeyStore,
      accountId?: string
    ) => Promise<Wallet>;
    readonly savePersistedAuthSession?: (
      session: AuthSessionMetadata
    ) => Promise<AuthSessionMetadata>;
    readonly syncGoogleBoundWalletAddress?: (
      walletAddress: Address
    ) => Promise<boolean>;
  }
): Promise<{
  readonly restoredWallet: Wallet;
  readonly updatedSession: AuthSessionMetadata;
  readonly scopedVault: ScopedVaultRestoreResult;
}> {
  const decrypted = await decryptEmbeddedWalletWithPin({
    bundle: {
      walletAddress: params.remoteBackup.wallet_address,
      encryptedPrivateKey: params.remoteBackup.encrypted_private_key,
      iv: params.remoteBackup.iv,
      schemaVersion: params.remoteBackup.schema_version
    },
    googleUserId: params.session.accountId,
    pin: params.pin
  });

  const resolveImportWallet =
    deps?.importPersistentWallet ?? importPersistentWallet;
  const restoredWallet = await resolveImportWallet(
    decrypted.privateKey,
    params.keyStore,
    params.session.accountId
  );

  const restoredAddress = restoredWallet.address as Address;
  const resolveSaveSession =
    deps?.savePersistedAuthSession ?? savePersistedAuthSession;
  const updatedSession = await resolveSaveSession({
    ...params.session,
    walletAddress: restoredAddress
  });

  const resolveSyncBound =
    deps?.syncGoogleBoundWalletAddress ?? syncGoogleBoundWalletAddress;
  await resolveSyncBound(restoredAddress).catch(() => false);

  const scopedVault = await restoreOrHydrateScopedVaultOnSignIn(
    {
      session: updatedSession,
      walletAddress: restoredAddress,
      embeddedPrivateKey: restoredWallet.privateKey
    },
    deps
  );

  return {
    restoredWallet,
    updatedSession,
    scopedVault
  };
}

export interface VaultUnlockPendingViewProps {
  readonly walletAddress: Address;
  readonly onOpenWalletApp: () => void;
  readonly onRetryUnlock: () => void;
  readonly onBackToSignIn?: () => void;
}

export const VaultUnlockPendingView: React.FC<VaultUnlockPendingViewProps> = ({
  walletAddress,
  onOpenWalletApp,
  onRetryUnlock,
  onBackToSignIn
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  return (
    <View
      testID="vault-unlock-pending-view"
      style={[styles.screenArea, styles.bootErrorContainer]}
    >
      <View style={styles.unlockWaitCard}>
        <ActivityIndicator size="large" color={theme.colors.accent} />
        <Text style={styles.unlockWaitBadge}>ZERO-KNOWLEDGE VAULT SYNC</Text>
        <Text style={styles.unlockWaitTitle}>Unlocking Cross-Device Vault</Text>
        <Text style={styles.unlockWaitBody}>
          Checking encrypted cloud backups for your connected wallet. Approve the
          signature prompt in your connected wallet app to restore your profile
          and progress.
        </Text>
        <Text style={styles.unlockWaitAddress}>{walletAddress}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Wallet App"
          testID="unlock-open-wallet-button"
          style={({ pressed }) => [
            styles.unlockPrimaryBtn,
            pressed ? styles.bootRetryButtonDisabled : null
          ]}
          onPress={onOpenWalletApp}
        >
          <Text style={styles.unlockPrimaryBtnText}>Open Wallet App</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry Unlock"
          testID="unlock-retry-button"
          style={({ pressed }) => [
            styles.unlockSecondaryBtn,
            pressed ? styles.bootRetryButtonDisabled : null
          ]}
          onPress={onRetryUnlock}
        >
          <Text style={styles.unlockSecondaryBtnText}>Retry Unlock</Text>
        </Pressable>
        {onBackToSignIn ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Sign In"
            testID="unlock-back-to-signin-button"
            style={({ pressed }) => [
              styles.unlockBackToSignInBtn,
              pressed ? styles.bootRetryButtonDisabled : null
            ]}
            onPress={onBackToSignIn}
          >
            <Text style={styles.unlockBackToSignInBtnText}>
              Back to Sign In
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
};

export interface VaultBootGateProps {
  readonly initError: string | null;
  readonly isRetrying?: boolean;
  readonly isResetting?: boolean;
  readonly onRetry: () => void;
  readonly onResetVault: () => void;
  readonly initialConfirmReset?: boolean;
}

export const VaultBootGate: React.FC<VaultBootGateProps> = ({
  initError,
  isRetrying = false,
  isResetting = false,
  onRetry,
  onResetVault,
  initialConfirmReset = false
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [confirmReset, setConfirmReset] = useState<boolean>(initialConfirmReset);

  useEffect(() => {
    setConfirmReset(initialConfirmReset);
  }, [initError, initialConfirmReset]);

  const isBusy = isRetrying || isResetting;

  if (initError !== null) {
    return (
      <View
        style={[
          styles.phoneFrame,
          styles.bootErrorContainer
        ]}
      >
        <View style={styles.bootErrorBanner}>
          <Text style={styles.bootErrorTitle}>
            Cryptographic Enclave Error
          </Text>
          <Text style={styles.bootErrorText}>{initError}</Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry"
            disabled={isBusy}
            style={({ pressed }) => [
              styles.bootRetryPrimaryButton,
              isBusy ? styles.bootRetryButtonDisabled : null,
              pressed ? styles.tabButtonPressed : null
            ]}
            onPress={onRetry}
          >
            <Text style={styles.bootRetryPrimaryButtonText}>
              {isRetrying ? "Retrying..." : "Retry"}
            </Text>
          </Pressable>

          {!confirmReset ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reset Vault (Erases Wallet)"
              disabled={isBusy}
              style={({ pressed }) => [
                styles.bootResetSecondaryButton,
                isBusy ? styles.bootRetryButtonDisabled : null,
                pressed ? styles.tabButtonPressed : null
              ]}
              onPress={() => {
                setConfirmReset(true);
              }}
            >
              <Text style={styles.bootResetSecondaryButtonText}>
                Reset Vault (Erases Wallet)
              </Text>
            </Pressable>
          ) : (
            <View style={styles.bootConfirmBox}>
              <Text style={styles.bootConfirmWarningText}>
                Warning: Resetting the vault permanently erases any unbacked-up
                private key and all locally encrypted biometric, plan, and
                governance records.
              </Text>
              <View style={styles.bootConfirmBtnRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Confirm Reset Vault"
                  disabled={isBusy}
                  style={({ pressed }) => [
                    styles.bootConfirmResetButton,
                    isBusy ? styles.bootRetryButtonDisabled : null,
                    pressed ? styles.tabButtonPressed : null
                  ]}
                  onPress={onResetVault}
                >
                  <Text style={styles.bootRetryButtonText}>
                    {isResetting ? "Resetting Vault..." : "Confirm Reset Vault"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel"
                  disabled={isBusy}
                  style={({ pressed }) => [
                    styles.bootCancelResetButton,
                    isBusy ? styles.bootRetryButtonDisabled : null,
                    pressed ? styles.tabButtonPressed : null
                  ]}
                  onPress={() => {
                    setConfirmReset(false);
                  }}
                >
                  <Text style={styles.bootCancelResetButtonText}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </View>
    );
  }

  return (
    <View
      testID="vault-boot-skeleton"
      style={[styles.phoneFrame, styles.bootSkeletonFrame]}
    >
      {/* Header silhouette */}
      <View style={styles.bootSkeletonHeader}>
        <SkeletonBlock width={112} height={28} borderRadius={theme.radii.pill} />
        <View style={styles.bootSkeletonHeaderRight}>
          <SkeletonBlock width={72} height={28} borderRadius={theme.radii.pill} />
          <SkeletonBlock width={32} height={32} borderRadius={16} />
        </View>
      </View>

      {/* Primary card silhouette */}
      <View style={styles.bootSkeletonCard}>
        <View style={styles.bootSkeletonHeroRow}>
          <SkeletonBlock width={86} height={86} borderRadius={43} />
          <View style={styles.bootSkeletonHeroCol}>
            <SkeletonBlock width="68%" height={16} borderRadius={6} />
            <SkeletonBlock width="90%" height={12} borderRadius={6} />
            <View style={styles.bootSkeletonPillRow}>
              <SkeletonBlock width={68} height={24} borderRadius={theme.radii.pill} />
              <SkeletonBlock width={78} height={24} borderRadius={theme.radii.pill} />
            </View>
          </View>
        </View>
      </View>

      {/* Secondary card silhouette */}
      <View style={styles.bootSkeletonCard}>
        <SkeletonBlock width="42%" height={13} borderRadius={6} />
        <SkeletonBlock
          width="100%"
          height={44}
          borderRadius={theme.radii.md}
          style={styles.bootSkeletonRowGap}
        />
        <SkeletonBlock
          width="84%"
          height={12}
          borderRadius={6}
          style={styles.bootSkeletonRowGap}
        />
      </View>

      {/* Enclave hydration status pill */}
      <View style={styles.bootStatusPill}>
        <ActivityIndicator size="small" color={theme.colors.accent} />
        <Text style={styles.bootLoadingText}>
          Securing Cryptographic Enclave...
        </Text>
      </View>
    </View>
  );
};

function isVitestRuntime(): boolean {
  try {
    return (
      typeof process !== "undefined" &&
      typeof process.env === "object" &&
      process.env !== null &&
      Boolean(process.env.VITEST)
    );
  } catch {
    return false;
  }
}

type ExpoFontLoadAsyncFn = (
  fontMap: Readonly<Record<string, unknown>>
) => Promise<void>;

function extractExpoFontLoadAsync(
  candidate: unknown,
  depth: number = 0
): ExpoFontLoadAsyncFn | null {
  if (depth > 3 || candidate === null || candidate === undefined) {
    return null;
  }
  if (typeof candidate === "object") {
    const record = candidate as Record<string, unknown>;
    if (typeof record.loadAsync === "function") {
      return record.loadAsync as ExpoFontLoadAsyncFn;
    }
    if (record.default !== undefined && record.default !== candidate) {
      return extractExpoFontLoadAsync(record.default, depth + 1);
    }
  }
  return null;
}

function extractFontFaceAsset(
  candidate: unknown,
  exportName: string
): unknown {
  if (typeof candidate !== "object" || candidate === null) {
    return undefined;
  }
  const record = candidate as Record<string, unknown>;
  if (record[exportName] !== undefined) {
    return record[exportName];
  }
  if (typeof record.default === "object" && record.default !== null) {
    return (record.default as Record<string, unknown>)[exportName];
  }
  return undefined;
}

async function loadDeHealthFonts(): Promise<boolean> {
  if (isVitestRuntime() || typeof require !== "function") {
    return false;
  }
  try {
    const expoFontModule: unknown = require("expo-font") as unknown;
    const loadAsync = extractExpoFontLoadAsync(expoFontModule);
    if (!loadAsync) {
      return false;
    }
    const fontMap: Record<string, unknown> = {
      [FONT_FAMILIES.sansRegular]: extractFontFaceAsset(
        require("@expo-google-fonts/plus-jakarta-sans/400Regular") as unknown,
        FONT_FAMILIES.sansRegular
      ),
      [FONT_FAMILIES.sansMedium]: extractFontFaceAsset(
        require("@expo-google-fonts/plus-jakarta-sans/500Medium") as unknown,
        FONT_FAMILIES.sansMedium
      ),
      [FONT_FAMILIES.sansSemiBold]: extractFontFaceAsset(
        require("@expo-google-fonts/plus-jakarta-sans/600SemiBold") as unknown,
        FONT_FAMILIES.sansSemiBold
      ),
      [FONT_FAMILIES.sansBold]: extractFontFaceAsset(
        require("@expo-google-fonts/plus-jakarta-sans/700Bold") as unknown,
        FONT_FAMILIES.sansBold
      ),
      [FONT_FAMILIES.sansExtraBold]: extractFontFaceAsset(
        require("@expo-google-fonts/plus-jakarta-sans/800ExtraBold") as unknown,
        FONT_FAMILIES.sansExtraBold
      ),
      [FONT_FAMILIES.monoRegular]: extractFontFaceAsset(
        require("@expo-google-fonts/jetbrains-mono/400Regular") as unknown,
        FONT_FAMILIES.monoRegular
      ),
      [FONT_FAMILIES.monoMedium]: extractFontFaceAsset(
        require("@expo-google-fonts/jetbrains-mono/500Medium") as unknown,
        FONT_FAMILIES.monoMedium
      )
    };
    const hasAllFaces = Object.values(fontMap).every(
      (asset) => asset !== undefined && asset !== null
    );
    if (!hasAllFaces) {
      return false;
    }
    await loadAsync(fontMap);
    return true;
  } catch {
    return false;
  }
}

export default function App(): React.ReactElement {
  const [fontsLoaded, setFontsLoaded] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void loadDeHealthFonts().then((loaded) => {
      if (active && loaded) {
        setFontsLoaded(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const themeController = useThemeController("light", undefined, fontsLoaded);
  const { theme } = themeController;
  const styles = useMemo(() => createStyles(theme), [theme]);
  const [activeTab, setActiveTab] = useState<ActiveTab>("checkin");
  const [visitedTabs, setVisitedTabs] = useState<
    Readonly<Record<ActiveTab, boolean>>
  >({
    checkin: true,
    dashboard: false,
    feed: false
  });
  useEffect(() => {
    setVisitedTabs((prev) =>
      prev[activeTab] ? prev : { ...prev, [activeTab]: true }
    );
  }, [activeTab]);
  const [hasCompletedOnboarding, setHasCompletedOnboarding] =
    useState<boolean>(false);
  const [userBiometrics, setUserBiometrics] = useState<UserBiometrics>(
    DEFAULT_BASELINE_BIOMETRICS
  );
  const [activeCycle, setActiveCycle] = useState<AdaptivePlanCycle>(() =>
    generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now())
  );
  const [weightLogs, setWeightLogs] = useState<readonly WeightLogEntry[]>([]);

  const [streakCount, setStreakCount] = useState<number>(0);
  const [tokenBalanceDht, setTokenBalanceDht] = useState<string>("0.0");
  const [currentNonce, setCurrentNonce] = useState<bigint>(0n);
  const [lastProofHash, setLastProofHash] = useState<Bytes32 | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  const [lastExplorerUrl, setLastExplorerUrl] = useState<string | null>(null);
  const [lastClaimMode, setLastClaimMode] = useState<L2ServiceMode | null>(null);
  const [proofSignedMap, setProofSignedMap] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const [lastLogTimestampMs, setLastLogTimestampMs] = useState<number | null>(
    null
  );
  const [feedItems, setFeedItems] = useState<readonly AnonymizedFeedRecord[]>(
    () => (isSupabaseConfigured() ? [] : INITIAL_FEED_ITEMS)
  );
  const [cheerCounts, setCheerCounts] = useState<
    Readonly<Record<string, number>>
  >(() => (isSupabaseConfigured() ? {} : INITIAL_CHEERS));
  const [isLoadingFeed, setIsLoadingFeed] = useState<boolean>(() =>
    isSupabaseConfigured()
  );
  const [walkthroughSeenState, setWalkthroughSeenState] =
    useState<WalkthroughSeenState>("hydrating");
  const [isWalkthroughReplayOpen, setIsWalkthroughReplayOpen] =
    useState<boolean>(false);
  const walkthroughReturnTabRef = useRef<ActiveTab | null>(null);
  const wasWalkthroughVisibleRef = useRef<boolean>(false);
  const spotlightRegistry = useMemo(() => createSpotlightTargetRegistry(), []);
  const [androidScreenMetrics, setAndroidScreenMetrics] = useState<{
    readonly screenHeight?: number;
    readonly windowHeight?: number;
  }>(() => readAndroidScreenMetrics());
  const [rootLayoutHeight, setRootLayoutHeight] = useState<number | null>(null);
  const [isPerksDrawerOpen, setIsPerksDrawerOpen] = useState<boolean>(false);
  const [errorNotice, setErrorNotice] = useState<ErrorNoticePayload | null>(
    null
  );
  // Wall clock for day-index and adherence; ticks each minute so the active day
  // rolls over at midnight even if the app stays open.
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (Platform.OS !== "android") {
      return;
    }
    try {
      if (
        typeof Dimensions !== "object" ||
        Dimensions === null ||
        typeof Dimensions.addEventListener !== "function"
      ) {
        return;
      }
      const subscription = Dimensions.addEventListener("change", () => {
        setAndroidScreenMetrics(readAndroidScreenMetrics());
      });
      return () => {
        if (subscription && typeof subscription.remove === "function") {
          subscription.remove();
        }
      };
    } catch {
      return undefined;
    }
  }, []);

  const androidBottomInset = useMemo(
    () =>
      resolveBottomSafeAreaInset({
        platformOs: Platform.OS,
        screenHeight: androidScreenMetrics.screenHeight,
        windowHeight: androidScreenMetrics.windowHeight,
        statusBarCurrentHeight: readAndroidStatusBarHeight(),
        rootLayoutHeight
      }),
    [
      androidScreenMetrics.screenHeight,
      androidScreenMetrics.windowHeight,
      rootLayoutHeight
    ]
  );

  const handleRootViewportLayout = (event: LayoutChangeEvent): void => {
    if (Platform.OS !== "android") {
      return;
    }
    const nextHeight = event?.nativeEvent?.layout?.height;
    if (
      typeof nextHeight === "number" &&
      Number.isFinite(nextHeight) &&
      nextHeight > 0
    ) {
      const rounded = Math.round(nextHeight);
      setRootLayoutHeight((prev) => (prev === rounded ? prev : rounded));
    }
  };

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let mounted = true;
    void readWalkthroughSeenState()
      .then((resolved) => {
        if (mounted) {
          setWalkthroughSeenState(resolved);
        }
      })
      .catch(() => {
        if (mounted) {
          setWalkthroughSeenState("unavailable");
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    void fetchAnonymizedFeed()
      .then((res) => {
        if (!mounted) return;
        if (res.mode === "live" || (res.items && res.items.length > 0)) {
          setFeedItems(res.items);
          setCheerCounts(res.cheerCounts);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) {
          setIsLoadingFeed(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [externalSigner, setExternalSigner] = useState<Signer | null>(null);
  const [nativeEthBalance, setNativeEthBalance] = useState<string | null>(null);
  const [boundWalletAddress, setBoundWalletAddress] = useState<Address | null>(
    null
  );
  const [hasWalletMismatch, setHasWalletMismatch] = useState<boolean>(false);
  const [wcPairingUri, setWcPairingUri] = useState<string | null>(null);
  const [authSession, setAuthSession] = useState<AuthSessionMetadata | null>(
    null
  );
  const authSessionEpochRef = useRef<number>(0);
  const isAppMountedRef = useRef<boolean>(true);
  useEffect(() => {
    isAppMountedRef.current = true;
    return () => {
      isAppMountedRef.current = false;
    };
  }, []);
  const [hasStoredBio, setHasStoredBio] = useState<boolean>(false);
  const [isUnlockingRemoteVault, setIsUnlockingRemoteVault] =
    useState<boolean>(false);
  const [vaultUnlockRetryAvailable, setVaultUnlockRetryAvailable] =
    useState<boolean>(false);
  const [googlePinModalMode, setGooglePinModalMode] =
    useState<GooglePinRecoveryMode | null>(null);
  const [pendingGoogleBackupRecord, setPendingGoogleBackupRecord] =
    useState<GoogleEmbeddedWalletBackupRecord | null>(null);
  const [googlePinError, setGooglePinError] = useState<string | null>(null);
  const [isSubmittingGooglePin, setIsSubmittingGooglePin] =
    useState<boolean>(false);
  const [cheeredFeedIds, setCheeredFeedIds] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const [initError, setInitError] = useState<string | null>(null);
  const [isRetryingVault, setIsRetryingVault] = useState<boolean>(false);
  const [isResettingVault, setIsResettingVault] = useState<boolean>(false);
  const [governanceConfig, setGovernanceConfig] = useState<GovernanceConfig>(
    DEFAULT_GOVERNANCE_CONFIG
  );

  const activeDateKey = useMemo<string>(
    () => formatLocalCalendarDateKey(nowMs),
    [nowMs]
  );

  const activeWalletAccountId =
    authSession?.authMethod === "google"
      ? authSession.accountId
      : DEFAULT_LOCAL_WALLET_ACCOUNT_ID;

  const activeWalletAddress = (
    authSession?.walletAddress ??
    (wallet ? wallet.address : "0x0000000000000000000000000000000000000000")
  ) as Address;

  useEffect(() => {
    if (!wallet) {
      return;
    }
    let mounted = true;
    const senderPseudonym = `athlete_${activeWalletAddress.slice(2, 8).toLowerCase()}`;
    void fetchCheeredFeedIdsForUser(senderPseudonym)
      .then((cheeredMap) => {
        if (mounted) {
          setCheeredFeedIds(cheeredMap);
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [wallet, authSession, activeWalletAddress]);

  useEffect(() => {
    if (!wallet) {
      return;
    }
    void rolloverStaleDailyEphemeralLogBuffer(activeDateKey).catch(
      () => undefined
    );
  }, [wallet, activeDateKey]);

  const applyHydratedState = (
    hydrated: HydratedVaultState,
    isMounted: () => boolean
  ): void => {
    if (!isMounted()) return;
    const epoch = authSessionEpochRef.current;
    const {
      storedBio,
      storedCycle,
      storedLogs,
      persistentWallet,
      proofSignedMap: hydratedProofMap,
      governanceConfig: hydratedGovernance,
      storedAuthSession
    } = hydrated;
    const currentNowMs = Date.now();
    const effectiveHydratedCycle =
      storedCycle ??
      generate14DayPlan(
        storedBio ?? DEFAULT_BASELINE_BIOMETRICS,
        currentNowMs
      );
    const derived = deriveLiveMetricsFromVault(
      effectiveHydratedCycle,
      hydratedProofMap,
      currentNowMs
    );

    setInitError(null);
    setWallet(persistentWallet);
    setExternalSigner(hydrated.externalSigner ?? null);
    setBoundWalletAddress(hydrated.boundWalletAddress ?? null);
    setHasWalletMismatch(Boolean(hydrated.hasWalletMismatch));
    setWcPairingUri(null);
    setAuthSession(storedAuthSession);
    const completedAccounts = hydrated.onboardingCompletedAccounts ?? {};
    setHasStoredBio(Boolean(storedBio));
    setProofSignedMap(hydratedProofMap);
    setGovernanceConfig(hydratedGovernance);
    setActiveCycle(effectiveHydratedCycle);
    setWeightLogs(storedLogs);
    setStreakCount(derived.streakCount);
    setTokenBalanceDht(derived.fallbackBalanceDht);
    setLastLogTimestampMs(derived.lastLogTimestampMs);

    const addr = (storedAuthSession?.walletAddress ??
      persistentWallet.address) as Address;
    void fetchOnChainNonce(addr, 0n)
      .then((nonce) => {
        if (
          isMounted() &&
          isAppMountedRef.current &&
          authSessionEpochRef.current === epoch
        ) {
          setCurrentNonce(nonce);
        }
      })
      .catch(() => undefined);
    void fetchTokenBalance(addr, derived.fallbackBalanceDht)
      .then((bal) => {
        if (
          isMounted() &&
          isAppMountedRef.current &&
          authSessionEpochRef.current === epoch
        ) {
          setTokenBalanceDht(bal);
        }
      })
      .catch(() => undefined);
    void fetchNativeEthBalance(addr)
      .then((ethBal) => {
        if (
          isMounted() &&
          isAppMountedRef.current &&
          authSessionEpochRef.current === epoch
        ) {
          setNativeEthBalance(ethBal);
        }
      })
      .catch(() => undefined);

    const isOnboarded = isOnboardingCompleteForSession({
      session: storedAuthSession,
      storedBio,
      storedCycle,
      completedAccounts,
      isFreshSignIn: false
    });
    if (
      isOnboarded &&
      storedAuthSession &&
      Object.keys(completedAccounts).length === 0
    ) {
      void markOnboardingCompletedForAccount(
        storedAuthSession.accountId,
        currentNowMs
      ).catch(() => undefined);
    }

    setUserBiometrics(storedBio ?? DEFAULT_BASELINE_BIOMETRICS);
    setHasCompletedOnboarding(isOnboarded);
    if (hydrated.restoreError) {
      setVaultUnlockRetryAvailable(true);
      showErrorNotice(
        new Error(hydrated.restoreError),
        "Cross-Device Vault Unlock Required"
      );
    } else {
      setVaultUnlockRetryAvailable(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    const bootEpoch = authSessionEpochRef.current;
    const hydrateFromVault = async (): Promise<void> => {
      try {
        const hydrated = await hydrateVaultData();
        applyHydratedState(
          hydrated,
          () => mounted && authSessionEpochRef.current === bootEpoch
        );
      } catch (err: unknown) {
        if (!mounted || authSessionEpochRef.current !== bootEpoch) return;
        const message =
          err instanceof Error
            ? err.message
            : "Failed to initialize local cryptographic enclave.";
        setInitError(message);
      }
    };
    void hydrateFromVault();
    return () => {
      mounted = false;
    };
  }, []);

  const handleRetryVaultBoot = async (): Promise<void> => {
    if (isRetryingVault || isResettingVault) return;
    const bootEpoch = authSessionEpochRef.current;
    setIsRetryingVault(true);
    try {
      const hydrated = await hydrateVaultData();
      applyHydratedState(
        hydrated,
        () => isAppMountedRef.current && authSessionEpochRef.current === bootEpoch
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to initialize local cryptographic enclave.";
      setInitError(message);
    } finally {
      setIsRetryingVault(false);
    }
  };

  const handleResetVaultAndRetry = async (): Promise<void> => {
    if (isResettingVault || isRetryingVault) return;
    setIsResettingVault(true);
    try {
      const resetEpoch = ++authSessionEpochRef.current;
      const recovered = await resetVaultAndRecover();
      setAuthSession(null);
      setExternalSigner(null);
      setNativeEthBalance(null);
      setBoundWalletAddress(null);
      setHasWalletMismatch(false);
      setWcPairingUri(null);
      setHasStoredBio(false);
      setCheeredFeedIds({});
      setLastProofHash(null);
      setLastTxHash(null);
      setLastExplorerUrl(null);
      setLastClaimMode(null);
      setErrorNotice(null);
      setGooglePinModalMode(null);
      setPendingGoogleBackupRecord(null);
      setGooglePinError(null);
      setIsSubmittingGooglePin(false);
      setCurrentNonce(0n);
      setVisitedTabs({ checkin: true, dashboard: false, feed: false });
      applyHydratedState(
        recovered,
        () => isAppMountedRef.current && authSessionEpochRef.current === resetEpoch
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Vault recovery failed. Please try again.";
      setInitError(message);
    } finally {
      setIsResettingVault(false);
    }
  };

  const embeddedWalletAddress = (
    wallet
      ? wallet.address
      : "0x0000000000000000000000000000000000000000"
  ) as Address;

  const showErrorNotice = (err: unknown, fallbackTitle: string): void => {
    setErrorNotice(toErrorNoticePayload(err, fallbackTitle, activeWalletAddress));
  };

  const clearErrorNotice = (): void => {
    setErrorNotice(null);
    setVaultUnlockRetryAvailable(false);
  };

  const userProfile = useMemo(
    () => biometricsToUserProfile(userBiometrics),
    [userBiometrics]
  );

  const targetAssessment = useMemo(
    () =>
      evaluateDailyTarget(userProfile, lastLogTimestampMs, Date.now(), {
        inactivityThresholdHours: governanceConfig.inactivityThresholdHours,
        fatigueScalingMultiplier: governanceConfig.fatigueScalingMultiplier
      }),
    [userProfile, lastLogTimestampMs, governanceConfig]
  );

  const activeDayIndex = useMemo<number>(
    () => getActiveDayIndex(activeCycle.startDateMs, nowMs),
    [activeCycle.startDateMs, nowMs]
  );

  const isTodayProofSigned = Boolean(
    proofSignedMap[makeDailyProofSignedKey(activeCycle.id, activeDayIndex)]
  );

  const todayPlan: DailyPlan = useMemo(() => {
    return (
      activeCycle.dailyPlans[activeDayIndex] ??
      generate14DayPlan(userBiometrics, nowMs).dailyPlans[0]!
    );
  }, [activeCycle, activeDayIndex, userBiometrics, nowMs]);

  const adherencePct = useMemo<number>(
    () => calculateAdherencePct(activeCycle, nowMs),
    [activeCycle, nowMs]
  );

  const scheduleBackgroundE2eePush = (params: {
    readonly walletAddress: Address;
    readonly profile: UserBiometrics;
    readonly activeCycle: AdaptivePlanCycle;
    readonly weightLogs: readonly WeightLogEntry[];
    readonly proofSignedMap: Readonly<Record<string, boolean>>;
    readonly updatedAtMs?: number;
    readonly embeddedPrivateKey?: string | null;
    readonly signer?: Signer | null;
  }): void => {
    const updatedAtMs = params.updatedAtMs ?? Date.now();
    const isEmbedded = authSession
      ? isEmbeddedAuthMethod(authSession.authMethod)
      : false;
    const effectiveEmbeddedKey = isEmbedded
      ? (params.embeddedPrivateKey ?? wallet?.privateKey ?? null)
      : null;
    void syncEncryptedVaultSnapshotToCloud({
      walletAddress: params.walletAddress,
      snapshot: {
        profile: params.profile,
        activeCycle: params.activeCycle,
        weightLogs: params.weightLogs,
        proofSignedMap: params.proofSignedMap,
        updatedAtMs
      },
      embeddedPrivateKey: effectiveEmbeddedKey,
      signer: params.signer ?? externalSigner
    }).catch(() => undefined);
  };

  const handleOnboardingComplete = (
    bio: UserBiometrics,
    plan: AdaptivePlanCycle
  ): void => {
    const onboardingNowMs = Date.now();
    const initialWeightLog: WeightLogEntry = {
      id: `wlog_${onboardingNowMs}`,
      timestampMs: onboardingNowMs,
      weightKg: bio.weightKg,
      ...(bio.bodyFatPct !== undefined ? { bodyFatPct: bio.bodyFatPct } : {}),
      note: "Onboarding baseline"
    };
    const nextLogs = [initialWeightLog];
    setUserBiometrics(bio);
    setActiveCycle(plan);
    setWeightLogs(nextLogs);
    void saveWeightLog(initialWeightLog).catch(() => undefined);
    setStreakCount(calculateLiveStreak(plan, proofSignedMap, onboardingNowMs));
    setLastLogTimestampMs(null);
    setHasStoredBio(true);
    if (authSession) {
      void markOnboardingCompletedForAccount(
        authSession.accountId,
        onboardingNowMs
      ).catch(() => undefined);
      scheduleBackgroundE2eePush({
        walletAddress: activeWalletAddress,
        profile: bio,
        activeCycle: plan,
        weightLogs: nextLogs,
        proofSignedMap,
        updatedAtMs: onboardingNowMs
      });
    }
    setHasCompletedOnboarding(true);
    setActiveTab("dashboard");
  };

  const applyScopedVaultHydration = (
    session: AuthSessionMetadata,
    targetAddress: Address,
    scoped: ScopedVaultRestoreResult,
    isFreshSignIn: boolean,
    epoch: number = authSessionEpochRef.current
  ): void => {
    const nowTimestamp = Date.now();
    const effectiveBio = scoped.storedBio ?? DEFAULT_BASELINE_BIOMETRICS;
    const effectiveCycle =
      scoped.storedCycle ?? generate14DayPlan(effectiveBio, nowTimestamp);
    const derived = deriveLiveMetricsFromVault(
      effectiveCycle,
      scoped.proofSignedMap,
      nowTimestamp
    );

    setHasStoredBio(Boolean(scoped.storedBio));
    setUserBiometrics(effectiveBio);
    setActiveCycle(effectiveCycle);
    setWeightLogs(scoped.storedLogs);
    setProofSignedMap(scoped.proofSignedMap);
    setStreakCount(derived.streakCount);
    setTokenBalanceDht(derived.fallbackBalanceDht);
    setLastLogTimestampMs(derived.lastLogTimestampMs);

    const onboarded = isOnboardingCompleteForSession({
      session,
      storedBio: scoped.storedBio,
      storedCycle: scoped.storedCycle,
      completedAccounts: scoped.onboardingCompletedAccounts,
      isFreshSignIn
    });
    setHasCompletedOnboarding(onboarded);
    if (!scoped.restoreError) {
      setVaultUnlockRetryAvailable(false);
    }

    void fetchOnChainNonce(targetAddress, 0n)
      .then((nonce) => {
        if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
          setCurrentNonce(nonce);
        }
      })
      .catch(() => undefined);
    void fetchTokenBalance(targetAddress, derived.fallbackBalanceDht)
      .then((bal) => {
        if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
          setTokenBalanceDht(bal);
        }
      })
      .catch(() => undefined);
    void fetchNativeEthBalance(targetAddress)
      .then((ethBal) => {
        if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
          setNativeEthBalance(ethBal);
        }
      })
      .catch(() => undefined);
  };

  const runScopedVaultUnlockAttempt = async (params: {
    readonly session: AuthSessionMetadata;
    readonly walletAddress: Address;
    readonly embeddedPrivateKey: string | null;
    readonly signer: Signer | null;
    readonly epoch: number;
  }): Promise<void> => {
    setIsUnlockingRemoteVault(true);
    try {
      await evictLegacyMismatchedCachedKeyIfNeeded({
        session: params.session,
        walletAddress: params.walletAddress,
        localPrivateKey: wallet?.privateKey ?? null
      });
      const scoped = await restoreOrHydrateScopedVaultOnSignIn(
        {
          session: params.session,
          walletAddress: params.walletAddress,
          embeddedPrivateKey: params.embeddedPrivateKey,
          signer: params.signer
        },
        {
          onUnlockingStateChange: (unlocking) => {
            if (isAppMountedRef.current && authSessionEpochRef.current === params.epoch) {
              setIsUnlockingRemoteVault(unlocking);
            }
          }
        }
      );
      if (!isAppMountedRef.current || authSessionEpochRef.current !== params.epoch) {
        return;
      }
      applyScopedVaultHydration(
        params.session,
        params.walletAddress,
        scoped,
        !scoped.restoredFromCloud,
        params.epoch
      );
      if (scoped.restoreError) {
        setVaultUnlockRetryAvailable(true);
        showErrorNoticeRef.current(
          new Error(scoped.restoreError),
          "Cross-Device Vault Unlock Required"
        );
      } else {
        setVaultUnlockRetryAvailable(false);
        setErrorNotice(null);
      }
    } finally {
      if (isAppMountedRef.current && authSessionEpochRef.current === params.epoch) {
        setIsUnlockingRemoteVault(false);
      }
    }
  };

  const handleRetryVaultUnlock = (): void => {
    if (!authSession) {
      clearErrorNotice();
      return;
    }
    const epoch = authSessionEpochRef.current;
    const isEmbedded = isEmbeddedAuthMethod(authSession.authMethod);
    const targetAddress = authSession.walletAddress ?? activeWalletAddress;
    setErrorNotice(null);
    setVaultUnlockRetryAvailable(false);
    setIsUnlockingRemoteVault(true);
    void runScopedVaultUnlockAttempt({
      session: authSession,
      walletAddress: targetAddress,
      embeddedPrivateKey: isEmbedded ? (wallet?.privateKey ?? null) : null,
      signer: isEmbedded ? null : externalSigner,
      epoch
    }).catch((err: unknown) => {
      if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
        setVaultUnlockRetryAvailable(true);
        showErrorNoticeRef.current(err, "Vault Sync Failed");
      }
    });
  };

  const applyAuthenticatedResult = (authResult: AuthSignInResult): void => {
    const epoch = ++authSessionEpochRef.current;
    const nextAddress = authResult.walletAddress;
    const isExternal =
      authResult.session.authMethod === "metamask" ||
      authResult.session.authMethod === "walletconnect";
    const isEmbeddedSession = isEmbeddedAuthMethod(authResult.session.authMethod);
    const resolvedWallet = authResult.wallet ?? wallet;
    const nextExternalSigner = isExternal ? authResult.signer : null;

    setActiveAdaptiveWalletAddress(nextAddress);
    if (authResult.wallet) {
      setWallet(authResult.wallet);
    }
    setWcPairingUri(null);
    setExternalSigner(nextExternalSigner);
    setBoundWalletAddress(
      authResult.boundWalletAddress ??
        (isEmbeddedSession ? nextAddress : null)
    );
    setHasWalletMismatch(Boolean(authResult.hasWalletMismatch));

    // Reset transient UI state immediately so another wallet's cached biometrics never flash,
    // and keep Onboarding hidden behind VaultUnlockPendingView until remote restore finishes.
    setHasStoredBio(false);
    setHasCompletedOnboarding(false);
    setVaultUnlockRetryAvailable(false);
    setGooglePinModalMode(null);
    setPendingGoogleBackupRecord(null);
    setGooglePinError(null);
    setIsSubmittingGooglePin(false);
    setIsUnlockingRemoteVault(true);
    setAuthSession(authResult.session);
    setUserBiometrics(DEFAULT_BASELINE_BIOMETRICS);
    setActiveCycle(generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now()));
    setWeightLogs([]);
    setProofSignedMap({});
    setStreakCount(0);
    setTokenBalanceDht("0.0");
    setCurrentNonce(0n);
    setLastProofHash(null);
    setLastTxHash(null);
    setLastExplorerUrl(null);
    setLastClaimMode(null);
    setLastLogTimestampMs(null);
    setNativeEthBalance(null);

    const startScopedUnlock = (): void => {
      void runScopedVaultUnlockAttempt({
        session: authResult.session,
        walletAddress: nextAddress,
        embeddedPrivateKey: isEmbeddedSession
          ? (resolvedWallet?.privateKey ?? null)
          : null,
        signer: nextExternalSigner,
        epoch
      }).catch((err: unknown) => {
        if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
          setVaultUnlockRetryAvailable(true);
          showErrorNoticeRef.current(err, "Vault Sync Failed");
        }
      });
    };

    if (authResult.session.authMethod === "google" && isSupabaseConfigured()) {
      void resolveGooglePinActionOnSignIn({
        session: authResult.session,
        walletAddress: nextAddress
      })
        .then((resolution) => {
          if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
            return;
          }
          if (resolution.mode === "unlock" && resolution.remoteBackup) {
            setPendingGoogleBackupRecord(resolution.remoteBackup);
            setGooglePinError(null);
            setGooglePinModalMode("unlock");
            return;
          }
          if (resolution.mode === "create") {
            setPendingGoogleBackupRecord(null);
            setGooglePinError(null);
            setGooglePinModalMode("create");
          }
          startScopedUnlock();
        })
        .catch(() => {
          if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
            return;
          }
          startScopedUnlock();
        });
      return;
    }

    startScopedUnlock();
  };

  const authSessionRef = useRef<AuthSessionMetadata | null>(null);
  authSessionRef.current = authSession;
  const activeWalletAddressRef = useRef<Address>(activeWalletAddress);
  activeWalletAddressRef.current = activeWalletAddress;
  const embeddedPrivateKeyRef = useRef<string | null>(null);
  embeddedPrivateKeyRef.current = wallet?.privateKey ?? null;
  const applyScopedVaultHydrationRef = useRef<
    (
      session: AuthSessionMetadata,
      targetAddress: Address,
      scoped: ScopedVaultRestoreResult,
      isFreshSignIn: boolean,
      epoch?: number
    ) => void
  >(() => undefined);
  applyScopedVaultHydrationRef.current = applyScopedVaultHydration;

  useEffect(() => {
    if (typeof AppState?.addEventListener !== "function") {
      return;
    }
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active") {
        return;
      }
      const currentSession = authSessionRef.current;
      if (!currentSession) {
        return;
      }
      const epoch = authSessionEpochRef.current;
      const targetAddress = currentSession.walletAddress ?? activeWalletAddressRef.current;
      const isEmbedded =
        currentSession.authMethod === "google" ||
        currentSession.authMethod === "local";
      void restoreOrHydrateScopedVaultOnSignIn({
        session: currentSession,
        walletAddress: targetAddress,
        embeddedPrivateKey: isEmbedded ? embeddedPrivateKeyRef.current : null,
        silentOnly: !isEmbedded
      })
        .then((scoped) => {
          if (
            !isAppMountedRef.current ||
            authSessionEpochRef.current !== epoch ||
            !scoped.restoredFromCloud
          ) {
            return;
          }
          applyScopedVaultHydrationRef.current(
            currentSession,
            targetAddress,
            scoped,
            false,
            epoch
          );
        })
        .catch(() => undefined);
    });

    return () => {
      if (subscription && typeof subscription.remove === "function") {
        subscription.remove();
      }
    };
  }, []);

  const applyAuthenticatedResultRef = useRef<
    (authResult: AuthSignInResult) => void
  >(() => undefined);
  applyAuthenticatedResultRef.current = applyAuthenticatedResult;

  const showErrorNoticeRef = useRef<
    (err: unknown, fallbackTitle: string) => void
  >(() => undefined);
  showErrorNoticeRef.current = showErrorNotice;

  useEffect(() => {
    let mounted = true;
    const handledUrls = new Set<string>();

    try {
      if (typeof require === "function") {
        const wb = require("expo-web-browser") as {
          readonly maybeCompleteAuthSession?: () => unknown;
        };
        if (typeof wb.maybeCompleteAuthSession === "function") {
          wb.maybeCompleteAuthSession();
        }
      }
    } catch {
      // Non-fatal in headless / test environments
    }

    const processIncomingOAuthUrl = async (
      url: string | null | undefined
    ): Promise<void> => {
      if (typeof url !== "string" || url.trim().length === 0) {
        return;
      }
      const trimmed = url.trim();
      if (handledUrls.has(trimmed)) {
        return;
      }
      handledUrls.add(trimmed);
      try {
        const result = await handleIncomingOAuthRedirectUrl(trimmed);
        if (mounted && result) {
          applyAuthenticatedResultRef.current(result);
        }
      } catch (err: unknown) {
        if (mounted) {
          showErrorNoticeRef.current(err, "Google Authentication Failed");
        }
      }
    };

    if (typeof Linking?.getInitialURL === "function") {
      void Linking.getInitialURL()
        .then((initialUrl) => processIncomingOAuthUrl(initialUrl))
        .catch(() => undefined);
    }

    const subscription =
      typeof Linking?.addEventListener === "function"
        ? Linking.addEventListener("url", (event: { readonly url: string }) => {
            void processIncomingOAuthUrl(event?.url);
          })
        : null;

    return () => {
      mounted = false;
      if (subscription && typeof subscription.remove === "function") {
        subscription.remove();
      }
    };
  }, []);

  const handleSignInWithGoogle = async (): Promise<void> => {
    const authResult = isSupabaseConfigured()
      ? await signInWithGoogle()
      : await startLocalSession();
    applyAuthenticatedResult(authResult);
  };

  const handleSignInWithWalletConnect = async (
    onDisplayUri?: (uri: string) => void
  ): Promise<void> => {
    try {
      const authResult = await signInWithWalletConnect({
        onDisplayUri: (uri: string) => {
          setWcPairingUri(uri);
          onDisplayUri?.(uri);
        }
      });
      applyAuthenticatedResult(authResult);
    } finally {
      setWcPairingUri(null);
    }
  };

  const handleCancelWalletConnectPairing = (): void => {
    cancelActiveWalletConnectPairing();
    setWcPairingUri(null);
  };

  const handleImportEmbeddedPrivateKey = async (
    rawPrivateKey: string
  ): Promise<Address> => {
    const importedWallet = await importPersistentWallet(
      rawPrivateKey,
      undefined,
      activeWalletAccountId
    );
    const importedAddress = importedWallet.address as Address;
    setWallet(importedWallet);

    if (
      authSession &&
      (authSession.authMethod === "google" || authSession.authMethod === "local")
    ) {
      const updatedSession: AuthSessionMetadata =
        authSession.authMethod === "local"
          ? {
              ...authSession,
              accountId: `local:${importedAddress.toLowerCase()}`,
              displayLabel: `Local Session (${importedAddress.slice(0, 6)}\u2026${importedAddress.slice(-4)})`,
              walletAddress: importedAddress
            }
          : {
              ...authSession,
              walletAddress: importedAddress
            };
      const persisted = await savePersistedAuthSession(updatedSession);
      setAuthSession(persisted);

      if (authSession.authMethod === "google") {
        await syncGoogleBoundWalletAddress(importedAddress);
      }
      setBoundWalletAddress(importedAddress);
      setHasWalletMismatch(false);

      const epoch = ++authSessionEpochRef.current;
      const scoped = await restoreOrHydrateScopedVaultOnSignIn({
        session: persisted,
        walletAddress: importedAddress,
        embeddedPrivateKey: importedWallet.privateKey
      });
      if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
        applyScopedVaultHydration(
          persisted,
          importedAddress,
          scoped,
          !scoped.restoredFromCloud,
          epoch
        );
      }
      return importedAddress;
    }

    const fallbackEpoch = authSessionEpochRef.current;
    void fetchOnChainNonce(importedAddress, 0n)
      .then((nonce) => {
        if (
          isAppMountedRef.current &&
          authSessionEpochRef.current === fallbackEpoch
        ) {
          setCurrentNonce(nonce);
        }
      })
      .catch(() => undefined);
    void fetchTokenBalance(importedAddress, tokenBalanceDht)
      .then((bal) => {
        if (
          isAppMountedRef.current &&
          authSessionEpochRef.current === fallbackEpoch
        ) {
          setTokenBalanceDht(bal);
        }
      })
      .catch(() => undefined);
    void fetchNativeEthBalance(importedAddress)
      .then((ethBal) => {
        if (
          isAppMountedRef.current &&
          authSessionEpochRef.current === fallbackEpoch
        ) {
          setNativeEthBalance(ethBal);
        }
      })
      .catch(() => undefined);

    return importedAddress;
  };

  const handleSignOut = async (): Promise<void> => {
    authSessionEpochRef.current += 1;
    cancelActiveExternalWalletRpc("Sign-out cancelled pending wallet request.");
    cancelActiveWalletConnectPairing();
    clearInFlightE2eeKeyDerivations();
    if (hasCompletedOnboarding && authSession) {
      const completedAtMs = Date.now();
      await markOnboardingCompletedForAccount(
        authSession.accountId,
        completedAtMs
      ).catch(() => undefined);
    }
    await signOutSession();
    setActiveAdaptiveWalletAddress(null);
    setAuthSession(null);
    setExternalSigner(null);
    setNativeEthBalance(null);
    setBoundWalletAddress(null);
    setHasWalletMismatch(false);
    setWcPairingUri(null);
    setHasStoredBio(false);
    setHasCompletedOnboarding(false);
    setIsUnlockingRemoteVault(false);
    setVaultUnlockRetryAvailable(false);
    setGooglePinModalMode(null);
    setPendingGoogleBackupRecord(null);
    setGooglePinError(null);
    setIsSubmittingGooglePin(false);
    setUserBiometrics(DEFAULT_BASELINE_BIOMETRICS);
    setActiveCycle(generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now()));
    setWeightLogs([]);
    setProofSignedMap({});
    setStreakCount(0);
    setTokenBalanceDht("0.0");
    setCurrentNonce(0n);
    setLastProofHash(null);
    setLastTxHash(null);
    setLastExplorerUrl(null);
    setLastClaimMode(null);
    setLastLogTimestampMs(null);
    setCheeredFeedIds({});
    setIsWalkthroughReplayOpen(false);
    walkthroughReturnTabRef.current = null;
    setVisitedTabs({ checkin: false, dashboard: false, feed: false });
  };

  const handleSubmitGoogleRecoveryPin = async (pin: string): Promise<void> => {
    if (!authSession || !googlePinModalMode || isSubmittingGooglePin) {
      return;
    }
    const epoch = authSessionEpochRef.current;
    setIsSubmittingGooglePin(true);
    setGooglePinError(null);
    try {
      if (googlePinModalMode === "create") {
        if (!wallet) {
          throw new Error("Embedded wallet is not initialized.");
        }
        const bundle = await encryptEmbeddedWalletWithPin({
          privateKey: wallet.privateKey,
          googleUserId: authSession.accountId,
          pin
        });
        const backupResult = await pushGoogleEmbeddedWalletBackup({
          googleUserId: authSession.accountId,
          walletAddress: bundle.walletAddress,
          encryptedPrivateKey: bundle.encryptedPrivateKey,
          iv: bundle.iv,
          schemaVersion: bundle.schemaVersion
        });
        if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
          return;
        }
        if (isSupabaseConfigured() && backupResult.mode !== "live") {
          throw new Error(
            "Could not save your recovery PIN backup to cloud storage. Check your connection or sign in again and retry."
          );
        }
        setGooglePinModalMode(null);
        setPendingGoogleBackupRecord(null);
        setGooglePinError(null);
        return;
      }

      if (!pendingGoogleBackupRecord) {
        throw new Error("Missing remote embedded wallet backup.");
      }
      const unlocked = await completeGooglePinUnlockAndRestore({
        session: authSession,
        pin,
        remoteBackup: pendingGoogleBackupRecord
      });
      if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
        return;
      }
      const restoredAddress = unlocked.restoredWallet.address as Address;
      setWallet(unlocked.restoredWallet);
      setAuthSession(unlocked.updatedSession);
      setBoundWalletAddress(restoredAddress);
      setHasWalletMismatch(false);
      setActiveAdaptiveWalletAddress(restoredAddress);
      applyScopedVaultHydration(
        unlocked.updatedSession,
        restoredAddress,
        unlocked.scopedVault,
        !unlocked.scopedVault.restoredFromCloud,
        epoch
      );
      setGooglePinModalMode(null);
      setPendingGoogleBackupRecord(null);
      setGooglePinError(null);
      setIsUnlockingRemoteVault(false);
    } catch (err: unknown) {
      if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
        return;
      }
      if (googlePinModalMode === "unlock") {
        setGooglePinError("Incorrect 6-digit Recovery PIN. Please try again.");
      } else {
        setGooglePinError(
          err instanceof Error
            ? err.message
            : "Failed to save Recovery PIN. Please try again."
        );
      }
    } finally {
      if (isAppMountedRef.current) {
        setIsSubmittingGooglePin(false);
      }
    }
  };

  const handleLogWeightEntry = (entry: WeightLogEntry): void => {
    const nextLogs = [
      ...weightLogs.filter((item) => item.id !== entry.id),
      entry
    ].sort((a, b) => a.timestampMs - b.timestampMs);
    setWeightLogs(nextLogs);
    setNowMs((prev) => Math.max(Date.now(), entry.timestampMs + 1, prev + 1));
    if (authSession && hasStoredBio) {
      scheduleBackgroundE2eePush({
        walletAddress: activeWalletAddress,
        profile: userBiometrics,
        activeCycle,
        weightLogs: nextLogs,
        proofSignedMap,
        updatedAtMs: Math.max(Date.now(), entry.timestampMs)
      });
    }
  };

  const handleUpdateDailyPlan = (updatedPlan: DailyPlan): void => {
    const nextPlans = activeCycle.dailyPlans.map((p) =>
      p.dayNumber === updatedPlan.dayNumber ? updatedPlan : p
    );
    const nextCycle: AdaptivePlanCycle = {
      ...activeCycle,
      dailyPlans: nextPlans
    };
    setActiveCycle(nextCycle);
    void saveActivePlanCycle(nextCycle).catch((err: unknown) => {
      showErrorNotice(err, "Plan Persistence Failed");
    });
    if (authSession) {
      scheduleBackgroundE2eePush({
        walletAddress: activeWalletAddress,
        profile: userBiometrics,
        activeCycle: nextCycle,
        weightLogs,
        proofSignedMap
      });
    }
  };

  const handleApprovePlan = async (
    nextCycle: AdaptivePlanCycle,
    completedPreviousCycle?: AdaptivePlanCycle
  ): Promise<void> => {
    try {
      setActiveCycle(nextCycle);
      await saveActivePlanCycle(nextCycle);
      if (completedPreviousCycle) {
        // Archive the finished 14-day cycle so plan history survives approval.
        const history = await getPlanHistory();
        await savePlanHistory(
          appendCycleToHistory(history, completedPreviousCycle)
        );
      }
      if (authSession) {
        scheduleBackgroundE2eePush({
          walletAddress: activeWalletAddress,
          profile: userBiometrics,
          activeCycle: nextCycle,
          weightLogs,
          proofSignedMap
        });
      }
    } catch (err: unknown) {
      showErrorNotice(err, "Plan Approval Failed");
    }
  };

  const activeUserPseudonym = `athlete_${activeWalletAddress.slice(2, 8).toLowerCase()}`;
  const isExternalWalletSession =
    authSession?.authMethod === "metamask" ||
    authSession?.authMethod === "walletconnect";

  const handleShareSignedProofToFeed = async (
    payload: SignedWorkoutClaimPayload
  ): Promise<void> => {
    try {
      const nextStreak = Number(payload.proof.streakCount);
      const verifyingContract = getRewardGateAddress() || DEMO_VERIFYING_CONTRACT;
      const milestoneResult = await publishProofMilestone(
        {
          user_pseudonym: activeUserPseudonym,
          proof_hash: payload.proof.telemetryHash,
          streak_count: nextStreak
        },
        payload,
        verifyingContract
      );

      setFeedItems((prev) => [
        milestoneResult.data,
        ...prev.filter((i) => i.id !== milestoneResult.data.id)
      ]);
      setCheerCounts((prev) => ({
        ...prev,
        [milestoneResult.data.id]: 0
      }));
    } catch (err: unknown) {
      showErrorNotice(err, "Community Feed Share Failed");
      throw err;
    }
  };

  const handleDispatchSignedClaim = async (
    payload: SignedWorkoutClaimPayload,
    options?: DispatchSignedClaimOptions
  ): Promise<void> => {
    const epoch = authSessionEpochRef.current;
    try {
      // 1. Submit on-chain claim or fallback receipt (runs L2 gas pre-check first)
      const signingWallet = resolveClaimSigner(
        authSession,
        externalSigner,
        wallet
      );
      const claimResult = await claimStreakReward(payload, signingWallet);
      if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
        return;
      }
      setLastTxHash(claimResult.txHash);
      setLastExplorerUrl(
        claimResult.mode === "live" ? claimResult.explorerUrl : null
      );
      setLastClaimMode(claimResult.mode);

      const proofSignedKey = makeDailyProofSignedKey(
        activeCycle.id,
        activeDayIndex
      );
      const nextProofSignedMap: Record<string, boolean> = {
        ...proofSignedMap,
        [proofSignedKey]: true
      };
      setProofSignedMap(nextProofSignedMap);
      void saveDailyProofSigned(activeCycle.id, activeDayIndex, true).catch(
        () => undefined
      );
      await purgeDailyEphemeralLogBuffer().catch(() => undefined);
      if (authSession) {
        scheduleBackgroundE2eePush({
          walletAddress: activeWalletAddress,
          profile: userBiometrics,
          activeCycle,
          weightLogs,
          proofSignedMap: nextProofSignedMap
        });
      }

      const nextStreak = Number(payload.proof.streakCount);
      const expectedBalance = (Number.parseFloat(tokenBalanceDht) + 10).toFixed(
        1
      );

      setStreakCount(nextStreak);
      setLastProofHash(payload.proof.telemetryHash);
      setLastLogTimestampMs(Date.now());

      // 2. Opt-in publish milestone to Supabase (strict data sovereignty + EIP-712 proof gate)
      if (options?.shareToCommunityFeed === true) {
        await handleShareSignedProofToFeed(payload);
      }

      // 3. Update nonce and DHT token balance from L2 service
      const updatedNonce = await fetchOnChainNonce(
        activeWalletAddress,
        currentNonce + 1n
      );
      if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
        return;
      }
      setCurrentNonce(updatedNonce);

      const updatedBalance = await fetchTokenBalance(
        activeWalletAddress,
        expectedBalance
      );
      if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
        return;
      }
      setTokenBalanceDht(updatedBalance);

      void fetchNativeEthBalance(activeWalletAddress)
        .then((ethBal) => {
          if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
            setNativeEthBalance(ethBal);
          }
        })
        .catch(() => undefined);
    } catch (err: unknown) {
      if (isAppMountedRef.current && authSessionEpochRef.current === epoch) {
        showErrorNotice(err, "Check-In Proof Failed");
      }
      throw err;
    }
  };

  const handleDeleteFeedPost = async (feedId: string): Promise<void> => {
    const previousItems = feedItems;
    const previousCheerCounts = cheerCounts;
    const targetItem = previousItems.find((item) => item.id === feedId);
    if (
      targetItem &&
      targetItem.user_pseudonym.trim().toLowerCase() !==
        activeUserPseudonym.trim().toLowerCase()
    ) {
      const err = new Error("You can only delete your own feed posts.");
      showErrorNotice(err, "Delete Post Failed");
      throw err;
    }

    setFeedItems((prev) => prev.filter((item) => item.id !== feedId));
    setCheerCounts((prev) => {
      const next = { ...prev };
      delete next[feedId];
      return next;
    });

    try {
      const deleteResult = await deleteAnonymizedFeedPost(
        feedId,
        activeUserPseudonym
      );
      if (!deleteResult.success) {
        throw new Error(
          deleteResult.error ?? "Unable to delete community feed post."
        );
      }
    } catch (err: unknown) {
      setFeedItems(previousItems);
      setCheerCounts(previousCheerCounts);
      showErrorNotice(err, "Delete Post Failed");
      throw err;
    }
  };

  const handleCheer = async (feedId: string): Promise<void> => {
    if (cheeredFeedIds[feedId]) {
      return;
    }
    setCheerCounts((prev) => ({
      ...prev,
      [feedId]: (prev[feedId] ?? 0) + 1
    }));
    const senderPseudonym = `athlete_${activeWalletAddress.slice(2, 8).toLowerCase()}`;
    try {
      const cheerResult = await sendPeerCheer(feedId, senderPseudonym);
      if (!cheerResult.success) {
        throw new Error(cheerResult.error ?? "Unable to record peer cheer.");
      }
      setCheeredFeedIds((prev) => ({
        ...prev,
        [feedId]: true
      }));
    } catch (err: unknown) {
      setCheerCounts((prev) => ({
        ...prev,
        [feedId]: Math.max(0, (prev[feedId] ?? 1) - 1)
      }));
      if (isDuplicateCheerError(err)) {
        setCheeredFeedIds((prev) => ({
          ...prev,
          [feedId]: true
        }));
        showErrorNotice(err, "Already Cheered");
      } else {
        showErrorNotice(err, "Peer Cheer Failed");
      }
      throw err;
    }
  };

  const handleRedeemPerk = (costDht: number, _perkTitle: string): boolean => {
    const currentBalance = Number.parseFloat(tokenBalanceDht);
    if (currentBalance < costDht) {
      return false;
    }
    const nextBalance = (currentBalance - costDht).toFixed(1);
    setTokenBalanceDht(nextBalance);
    return true;
  };

  const handleRefreshVaultAndBalances = async (): Promise<void> => {
    const epoch = authSessionEpochRef.current;
    const targetAddress = activeWalletAddress;
    const currentSession = authSession;
    const refreshNowMs = Date.now();
    const todayKey = formatLocalCalendarDateKey(refreshNowMs);

    const [
      nonceRes,
      dhtRes,
      ethRes,
      bioRes,
      cycleRes,
      logsRes,
      proofMapRes
    ] = await Promise.allSettled([
      fetchOnChainNonce(targetAddress, currentNonce),
      fetchTokenBalance(targetAddress, tokenBalanceDht),
      fetchNativeEthBalance(targetAddress),
      getUserBiometrics(),
      getActivePlanCycle(),
      getWeightLogs(),
      getDailyProofSignedMap(),
      rolloverStaleDailyEphemeralLogBuffer(todayKey)
    ]);

    if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
      return;
    }

    setNowMs(refreshNowMs);

    if (nonceRes.status === "fulfilled") {
      setCurrentNonce(nonceRes.value);
    }
    if (dhtRes.status === "fulfilled") {
      setTokenBalanceDht(dhtRes.value);
    }
    if (ethRes.status === "fulfilled") {
      setNativeEthBalance(ethRes.value);
    }

    const refreshedBio =
      bioRes.status === "fulfilled" && bioRes.value ? bioRes.value : null;
    const refreshedCycle =
      cycleRes.status === "fulfilled" && cycleRes.value ? cycleRes.value : null;
    const refreshedLogs =
      logsRes.status === "fulfilled" ? logsRes.value : null;
    const refreshedProofMap =
      proofMapRes.status === "fulfilled" ? proofMapRes.value : null;

    if (refreshedBio) {
      setUserBiometrics(refreshedBio);
      setHasStoredBio(true);
    }
    if (refreshedCycle) {
      setActiveCycle(refreshedCycle);
    }
    if (refreshedLogs) {
      setWeightLogs(refreshedLogs);
    }
    if (refreshedProofMap) {
      setProofSignedMap(refreshedProofMap);
    }

    if (refreshedCycle || refreshedProofMap) {
      const derived = deriveLiveMetricsFromVault(
        refreshedCycle ?? activeCycle,
        refreshedProofMap ?? proofSignedMap,
        refreshNowMs
      );
      setStreakCount(derived.streakCount);
      setLastLogTimestampMs(derived.lastLogTimestampMs);
    }

    if (currentSession) {
      const isEmbedded = isEmbeddedAuthMethod(currentSession.authMethod);
      const scoped = await restoreOrHydrateScopedVaultOnSignIn({
        session: currentSession,
        walletAddress: targetAddress,
        embeddedPrivateKey: isEmbedded ? (wallet?.privateKey ?? null) : null,
        silentOnly: !isEmbedded
      }).catch(() => null);
      if (
        scoped?.restoredFromCloud &&
        isAppMountedRef.current &&
        authSessionEpochRef.current === epoch
      ) {
        applyScopedVaultHydration(
          currentSession,
          targetAddress,
          scoped,
          false,
          epoch
        );
      }
    }
  };

  const handleRefreshFeed = async (): Promise<void> => {
    const epoch = authSessionEpochRef.current;
    const senderPseudonym = activeUserPseudonym;
    const [feedRes, cheeredRes] = await Promise.allSettled([
      fetchAnonymizedFeed(),
      fetchCheeredFeedIdsForUser(senderPseudonym)
    ]);

    if (!isAppMountedRef.current || authSessionEpochRef.current !== epoch) {
      return;
    }

    if (feedRes.status === "fulfilled") {
      const res = feedRes.value;
      if (res.mode === "live" || (res.items && res.items.length > 0)) {
        setFeedItems(res.items);
        setCheerCounts(res.cheerCounts);
      }
    }

    if (cheeredRes.status === "fulfilled") {
      setCheeredFeedIds(cheeredRes.value);
    }
  };

  const renderStatusBar = (): React.ReactElement | null => {
    try {
      const StatusBarComponent = StatusBar;
      if (
        typeof StatusBarComponent !== "function" &&
        typeof StatusBarComponent !== "object"
      ) {
        return null;
      }
      return (
        <StatusBarComponent
          barStyle={theme.statusBarStyle}
          backgroundColor="transparent"
          translucent={true}
        />
      );
    } catch {
      return null;
    }
  };

  const routeMode = resolveAuthenticatedRouteMode({
    authSession,
    hasCompletedOnboarding,
    hasStoredBio,
    isUnlockingRemoteVault
  });

  const hasBlockingModalOpen =
    googlePinModalMode !== null || errorNotice !== null || isPerksDrawerOpen;
  const isWalkthroughVisible =
    Boolean(wallet) &&
    initError === null &&
    routeMode === "app" &&
    !hasBlockingModalOpen &&
    (isWalkthroughReplayOpen ||
      shouldAutoOpenWalkthrough({
        routeMode,
        seenState: walkthroughSeenState,
        hasBlockingModalOpen
      }));

  // Capture the origin tab when the 10-step cross-tab Spotlight Tour opens
  // and start on Check-In (Step 1) without fighting cross-tab transitions
  // while the tour steps through Dashboard (Steps 5-8) and Feed (Steps 9-10).
  useEffect(() => {
    if (isWalkthroughVisible && !wasWalkthroughVisibleRef.current) {
      if (walkthroughReturnTabRef.current === null) {
        walkthroughReturnTabRef.current = activeTab;
      }
      if (activeTab !== "checkin") {
        setActiveTab("checkin");
      }
    }
    wasWalkthroughVisibleRef.current = isWalkthroughVisible;
  }, [isWalkthroughVisible, activeTab]);

  if (!wallet || initError !== null) {
    return (
      <ThemeProvider fontsLoaded={fontsLoaded} value={themeController}>
        <SafeAreaView
          onLayout={handleRootViewportLayout}
          style={[
            styles.viewport,
            Platform.OS === "android" && androidBottomInset > 0
              ? { paddingBottom: androidBottomInset }
              : null
          ]}
        >
          {renderStatusBar()}
          <VaultBootGate
            initError={initError}
            isRetrying={isRetryingVault}
            isResetting={isResettingVault}
            onRetry={() => {
              void handleRetryVaultBoot();
            }}
            onResetVault={() => {
              void handleResetVaultAndRetry();
            }}
          />
        </SafeAreaView>
      </ThemeProvider>
    );
  }

  const activeSigner = resolveRenderSigner(authSession, externalSigner, wallet);

  const handleOpenWalkthrough = (): void => {
    walkthroughReturnTabRef.current = activeTab;
    setActiveTab("checkin");
    setIsWalkthroughReplayOpen(true);
  };

  const handleCompleteWalkthrough = (): void => {
    const returnTab = walkthroughReturnTabRef.current;
    walkthroughReturnTabRef.current = null;
    setIsWalkthroughReplayOpen(false);
    setWalkthroughSeenState("seen");
    if (returnTab && returnTab !== activeTab) {
      setActiveTab(returnTab);
    }
    void markWalkthroughSeen();
  };

  return (
    <ThemeProvider fontsLoaded={fontsLoaded} value={themeController}>
      <View style={styles.fullScreenRoot}>
        <SafeAreaView
          onLayout={handleRootViewportLayout}
          style={[
            styles.viewport,
            Platform.OS !== "web" && routeMode === "app"
              ? styles.viewportHeaderSurface
              : null,
            Platform.OS === "android" && androidBottomInset > 0
              ? { paddingBottom: androidBottomInset }
              : null
          ]}
        >
          {renderStatusBar()}
          <View collapsable={false} style={styles.phoneFrame}>
        {routeMode === "login" ? (
          <LoginScreen
            onSignInWithGoogle={handleSignInWithGoogle}
            onSignInWithWalletConnect={handleSignInWithWalletConnect}
            walletConnectUri={wcPairingUri}
            onCancelWalletConnect={handleCancelWalletConnectPairing}
            isSupabaseConfigured={isSupabaseConfigured()}
            isWalletConnectConfigured={getWalletConnectProjectId() !== null}
            existingWalletAddress={embeddedWalletAddress}
            onError={(err) => {
              showErrorNotice(err, "Authentication Failed");
            }}
          />
        ) : routeMode === "unlocking-vault" ? (
          <VaultUnlockPendingView
            walletAddress={activeWalletAddress}
            onOpenWalletApp={() => {
              void openConnectedExternalWalletApp();
            }}
            onRetryUnlock={handleRetryVaultUnlock}
            onBackToSignIn={() => {
              void handleSignOut();
            }}
          />
        ) : routeMode === "onboarding" ? (
          <OnboardingWizardScreen
            initialBiometrics={userBiometrics}
            onOnboardingComplete={handleOnboardingComplete}
            onSignOut={() => {
              void handleSignOut();
            }}
            onError={(err) => {
              showErrorNotice(err, "Onboarding Failed");
            }}
          />
        ) : (
          <>
            {/* Persistent Gamification Top Header */}
            <StreakFlameHeader
              userAddress={activeWalletAddress}
              streakCount={streakCount}
              tokenBalanceDht={tokenBalanceDht}
              isFatigueScaled={targetAssessment.isFatigueScaled}
              fitnessTier={targetAssessment.fitnessTier}
              onOpenPerksDrawer={() => setIsPerksDrawerOpen(true)}
              spotlightRegistry={spotlightRegistry}
            />

            {/* Screen Area (keeps visited tabs mounted to prevent unmount churn, layout shifts & pedometer re-subscribes) */}
            <View style={styles.screenArea}>
              {activeTab === "checkin" || visitedTabs.checkin ? (
                <View
                  testID="tab-panel-checkin"
                  style={
                    activeTab === "checkin"
                      ? styles.tabPanelVisible
                      : styles.tabPanelHidden
                  }
                >
                  <MicroCheckInScreen
                    userAddress={activeWalletAddress}
                    verifyingContract={getRewardGateAddress() || DEMO_VERIFYING_CONTRACT}
                    currentStreak={streakCount}
                    currentNonce={currentNonce}
                    signer={activeSigner}
                    isExternalWallet={isExternalWalletSession}
                    onOpenExternalWalletApp={() => {
                      void openConnectedExternalWalletApp();
                    }}
                    onCancelExternalSigning={() => {
                      cancelActiveExternalWalletRpc();
                    }}
                    userProfile={userProfile}
                    dailyPlan={todayPlan}
                    cycleId={activeCycle.id}
                    isProofSigned={isTodayProofSigned}
                    lastLogTimestampMs={lastLogTimestampMs}
                    dailyStepGoal={governanceConfig.dailyStepGoal}
                    inactivityThresholdHours={governanceConfig.inactivityThresholdHours}
                    fatigueScalingMultiplier={governanceConfig.fatigueScalingMultiplier}
                    currentDateKey={activeDateKey}
                    onUpdateDailyPlan={handleUpdateDailyPlan}
                    onDispatchSignedClaim={handleDispatchSignedClaim}
                    onShareSignedProofToFeed={handleShareSignedProofToFeed}
                    onRefresh={handleRefreshVaultAndBalances}
                    onError={(err) => {
                      showErrorNotice(err, "Check-In Proof Failed");
                    }}
                    lastTxHash={lastTxHash}
                    lastExplorerUrl={lastExplorerUrl}
                    lastClaimMode={lastClaimMode}
                    spotlightRegistry={spotlightRegistry}
                  />
                </View>
              ) : null}

              {activeTab === "dashboard" || visitedTabs.dashboard ? (
                <View
                  testID="tab-panel-dashboard"
                  style={
                    activeTab === "dashboard"
                      ? styles.tabPanelVisible
                      : styles.tabPanelHidden
                  }
                >
                  <DashboardScreen
                    userAddress={activeWalletAddress}
                    embeddedWalletAddress={embeddedWalletAddress}
                    nativeEthBalance={nativeEthBalance}
                    boundWalletAddress={boundWalletAddress}
                    isWalletMismatch={hasWalletMismatch}
                    onExportPrivateKey={() =>
                      exportWalletPrivateKey(undefined, activeWalletAccountId)
                    }
                    onImportPrivateKey={handleImportEmbeddedPrivateKey}
                    streakCount={streakCount}
                    tokenBalanceDht={tokenBalanceDht}
                    lastProofHash={lastProofHash}
                    lastTxHash={lastTxHash}
                    lastExplorerUrl={lastExplorerUrl}
                    lastClaimMode={lastClaimMode}
                    targetAssessment={targetAssessment}
                    activeCycle={activeCycle}
                    todayPlan={todayPlan}
                    weightLogs={weightLogs}
                    adherencePct={adherencePct}
                    currentTimestampMs={nowMs}
                    proofSignedMap={proofSignedMap}
                    governanceConfig={governanceConfig}
                    authSession={authSession}
                    onSignOut={handleSignOut}
                    onOpenWalkthrough={handleOpenWalkthrough}
                    onUpdateGovernanceConfig={setGovernanceConfig}
                    onLogWeightEntry={handleLogWeightEntry}
                    onUpdatePlanCycle={handleApprovePlan}
                    onOpenPerksDrawer={() => setIsPerksDrawerOpen(true)}
                    onRefresh={handleRefreshVaultAndBalances}
                    onError={(err) => {
                      showErrorNotice(err, "Dashboard Action Failed");
                    }}
                    spotlightRegistry={spotlightRegistry}
                  />
                </View>
              ) : null}

              {activeTab === "feed" || visitedTabs.feed ? (
                <View
                  testID="tab-panel-feed"
                  style={
                    activeTab === "feed"
                      ? styles.tabPanelVisible
                      : styles.tabPanelHidden
                  }
                >
                  <AnonymizedFeedScreen
                    items={feedItems}
                    cheerCountsByFeedId={cheerCounts}
                    cheeredFeedIds={cheeredFeedIds}
                    currentUserPseudonym={activeUserPseudonym}
                    isLoading={isLoadingFeed}
                    onCheer={handleCheer}
                    onDeletePost={handleDeleteFeedPost}
                    onRefresh={handleRefreshFeed}
                    onError={(err) => {
                      showErrorNotice(err, "Community Feed Action Failed");
                    }}
                    spotlightRegistry={spotlightRegistry}
                  />
                </View>
              ) : null}
            </View>

            {/* Bottom Navigation Bar */}
            <View style={styles.tabBar}>
              {TAB_ITEMS.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <View
                    key={tab.id}
                    style={styles.tabButtonSlot}
                  >
                    <Pressable
                      accessibilityRole="tab"
                      accessibilityLabel={`${tab.label} Tab`}
                      accessibilityState={{ selected: isActive }}
                      style={({ pressed }) => [
                        styles.tabButton,
                        isActive ? styles.tabButtonActive : null,
                        pressed ? styles.tabButtonPressed : null
                      ]}
                      onPress={() => {
                        setActiveTab(tab.id);
                      }}
                    >
                      <AppIcon
                        name={tab.icon}
                        size={18}
                        color={
                          isActive
                            ? theme.colors.accent
                            : theme.colors.textMuted
                        }
                      />
                      <Text
                        style={[
                          styles.tabLabel,
                          isActive ? styles.tabLabelActive : null
                        ]}
                      >
                        {tab.label}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>

            {/* Reward Perks Drawer / Modal */}
            <RewardPerksDrawer
              visible={isPerksDrawerOpen}
              tokenBalanceDht={tokenBalanceDht}
              onClose={() => setIsPerksDrawerOpen(false)}
              onRedeemPerk={handleRedeemPerk}
            />
          </>
        )}

        {/* Google Recovery PIN Modal */}
        <GooglePinRecoveryModal
          visible={googlePinModalMode !== null}
          mode={googlePinModalMode ?? "create"}
          googleDisplayLabel={authSession?.displayLabel ?? null}
          walletAddress={
            pendingGoogleBackupRecord?.wallet_address ?? activeWalletAddress
          }
          isSubmitting={isSubmittingGooglePin}
          errorMessage={googlePinError}
          onSubmitPin={(pin) => {
            void handleSubmitGoogleRecoveryPin(pin);
          }}
          onSignOut={() => {
            void handleSignOut();
          }}
          onSkipCreate={
            googlePinModalMode === "create"
              ? () => {
                  setGooglePinModalMode(null);
                  setGooglePinError(null);
                }
              : undefined
          }
        />

        {/* Global Error Pop-Up Modal */}
        <ErrorNoticeModal
          visible={errorNotice !== null}
          notice={errorNotice}
          onDismiss={clearErrorNotice}
          onRetryAction={vaultUnlockRetryAvailable ? handleRetryVaultUnlock : undefined}
          retryActionLabel="Retry Unlock"
        />
        </View>
        </SafeAreaView>

      {/* Post-Login Guided Spotlight Coach-Mark Tour (mounted at outermost full-screen root for edge-to-edge coverage) */}
      {routeMode === "app" ? (
        <AppWalkthroughModal
          visible={isWalkthroughVisible}
          onComplete={handleCompleteWalkthrough}
          activeTab={activeTab}
          onRequestTabChange={setActiveTab}
          targetRegistry={spotlightRegistry}
        />
      ) : null}
      </View>
    </ThemeProvider>
  );
}

/**
 * Resolves a single OS-adaptive top safe-area inset so Android, iOS, and Web
 * never stack double status-bar padding:
 * - Android (with translucent StatusBar): uses exact `StatusBar.currentHeight` (0 in headless/Vitest).
 * - iOS: 0 here because `<SafeAreaView>` handles the top notch/Dynamic Island natively.
 * - Web / headless: 0.
 */
export function resolveTopSafeAreaInset(
  platformOs: string,
  statusBarCurrentHeight?: number | null
): number {
  if (platformOs !== "android") {
    return 0;
  }
  if (
    typeof statusBarCurrentHeight === "number" &&
    Number.isFinite(statusBarCurrentHeight) &&
    statusBarCurrentHeight > 0
  ) {
    return statusBarCurrentHeight;
  }
  return 0;
}

function readAndroidStatusBarHeight(): number | undefined {
  if (Platform.OS !== "android") {
    return undefined;
  }
  try {
    return typeof StatusBar?.currentHeight === "number"
      ? StatusBar.currentHeight
      : undefined;
  } catch {
    return undefined;
  }
}

export interface AndroidBottomInsetParams {
  readonly platformOs: string;
  readonly screenHeight?: number | null;
  readonly windowHeight?: number | null;
  readonly statusBarCurrentHeight?: number | null;
  readonly rootLayoutHeight?: number | null;
}

const ANDROID_SINGLE_NAV_BAR_CEILING_PX = 48;
const ANDROID_MAX_NAV_BAR_HEIGHT_PX = 56;
const ANDROID_MIN_GESTURE_BAR_PX = 16;
const ANDROID_MIN_EDGE_TO_EDGE_BOTTOM_INSET_PX = 24;
const ANDROID_EDGE_TO_EDGE_TOLERANCE_PX = 4;

/**
 * Resolves the Android bottom safe-area inset so the bottom tab bar never sits
 * behind the Android gesture indicator or 3-button navigation bar (since
 * `react-native`'s built-in `SafeAreaView` is a no-op on Android).
 * - Non-Android (iOS / Web / headless): 0.
 * - Android: derives the system navigation bar height from `screen - window`
 *   (subtracting `statusBarCurrentHeight` when `screen - window` includes both
 *   system bars) and subtracts any height Android already reserved outside the
 *   root view (`screen - rootLayoutHeight`) so non-edge-to-edge devices never
 *   receive double padding.
 */
export function resolveBottomSafeAreaInset(
  params: AndroidBottomInsetParams
): number {
  if (params.platformOs !== "android") {
    return 0;
  }
  const screenH =
    typeof params.screenHeight === "number" &&
    Number.isFinite(params.screenHeight) &&
    params.screenHeight > 0
      ? params.screenHeight
      : 0;
  const windowH =
    typeof params.windowHeight === "number" &&
    Number.isFinite(params.windowHeight) &&
    params.windowHeight > 0
      ? params.windowHeight
      : 0;
  if (screenH <= 0 || windowH <= 0) {
    return 0;
  }

  const statusBarH =
    typeof params.statusBarCurrentHeight === "number" &&
    Number.isFinite(params.statusBarCurrentHeight) &&
    params.statusBarCurrentHeight > 0
      ? params.statusBarCurrentHeight
      : 0;

  const rawDiff = Math.max(0, screenH - windowH);
  let navBarHeight = 0;
  if (
    rawDiff > ANDROID_SINGLE_NAV_BAR_CEILING_PX &&
    statusBarH > 0 &&
    rawDiff - statusBarH >= ANDROID_MIN_GESTURE_BAR_PX
  ) {
    navBarHeight = rawDiff - statusBarH;
  } else if (rawDiff > 0) {
    navBarHeight = rawDiff;
  }
  navBarHeight = Math.min(ANDROID_MAX_NAV_BAR_HEIGHT_PX, Math.round(navBarHeight));

  const hasRootLayout =
    typeof params.rootLayoutHeight === "number" &&
    Number.isFinite(params.rootLayoutHeight) &&
    params.rootLayoutHeight > 0;
  if (!hasRootLayout) {
    return navBarHeight;
  }

  const osReservedBelow = Math.max(
    0,
    Math.round(screenH - params.rootLayoutHeight!)
  );
  const isEdgeToEdge = osReservedBelow <= ANDROID_EDGE_TO_EDGE_TOLERANCE_PX;

  if (navBarHeight > 0) {
    const uncovered = Math.max(0, navBarHeight - osReservedBelow);
    if (uncovered > 0) {
      return Math.min(
        ANDROID_MAX_NAV_BAR_HEIGHT_PX,
        isEdgeToEdge
          ? Math.max(ANDROID_MIN_EDGE_TO_EDGE_BOTTOM_INSET_PX, uncovered)
          : uncovered
      );
    }
    return 0;
  }

  return isEdgeToEdge ? ANDROID_MIN_EDGE_TO_EDGE_BOTTOM_INSET_PX : 0;
}

function readAndroidScreenMetrics(): {
  readonly screenHeight?: number;
  readonly windowHeight?: number;
} {
  if (Platform.OS !== "android") {
    return {};
  }
  try {
    if (
      typeof Dimensions !== "object" ||
      Dimensions === null ||
      typeof Dimensions.get !== "function"
    ) {
      return {};
    }
    const screen = Dimensions.get("screen");
    const win = Dimensions.get("window");
    return {
      screenHeight:
        typeof screen?.height === "number" && Number.isFinite(screen.height)
          ? screen.height
          : undefined,
      windowHeight:
        typeof win?.height === "number" && Number.isFinite(win.height)
          ? win.height
          : undefined
    };
  } catch {
    return {};
  }
}

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows } = theme;
  const androidTopInset = resolveTopSafeAreaInset(
    Platform.OS,
    readAndroidStatusBarHeight()
  );
  return StyleSheet.create({
    fullScreenRoot: {
      flex: 1,
      width: "100%"
    },
    viewport: {
      flex: 1,
      width: "100%",
      backgroundColor: Platform.OS === "web" ? colors.viewportBg : colors.bg,
      alignItems: "center",
      justifyContent: Platform.OS === "web" ? "center" : "flex-start",
      paddingTop: Platform.OS === "web" ? 16 : androidTopInset,
      paddingBottom: Platform.OS === "web" ? 16 : 0,
      paddingHorizontal: Platform.OS === "web" ? 12 : 0
    },
    viewportHeaderSurface: {
      backgroundColor: colors.surface
    },
    phoneFrame: {
      flex: 1,
      width: "100%",
      maxWidth: Platform.OS === "web" ? 420 : undefined,
      maxHeight: Platform.OS === "web" ? 844 : undefined,
      backgroundColor: colors.bg,
      borderRadius: Platform.OS === "web" ? 28 : 0,
      borderWidth: Platform.OS === "web" ? 1 : 0,
      borderColor: colors.border,
      overflow: "hidden",
      ...(Platform.OS === "web" ? shadows.elevated : {})
    },
    screenArea: {
      flex: 1,
      backgroundColor: colors.bg
    },
    tabPanelVisible: {
      flex: 1
    },
    tabPanelHidden: {
      display: "none"
    },
    tabBar: {
      flexDirection: "row",
      backgroundColor: colors.surface,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 6,
      paddingBottom: 8,
      paddingHorizontal: 10,
      gap: 6,
      ...shadows.card
    },
    tabButtonSlot: {
      flex: 1
    },
    tabButton: {
      width: "100%",
      minHeight: 50,
      paddingVertical: 6,
      borderRadius: radii.md,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "transparent",
      gap: 3
    },
    tabButtonActive: {
      backgroundColor: colors.accentSoft
    },
    tabButtonPressed: {
      opacity: 0.78
    },
    tabLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.textMuted
    },
    tabLabelActive: {
      color: colors.accent,
      fontWeight: "700"
    },
    bootSkeletonFrame: {
      padding: 16,
      justifyContent: "flex-start",
      gap: 14
    },
    bootSkeletonHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 6
    },
    bootSkeletonHeaderRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8
    },
    bootSkeletonCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      ...shadows.card
    },
    bootSkeletonHeroRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14
    },
    bootSkeletonHeroCol: {
      flex: 1,
      gap: 8
    },
    bootSkeletonPillRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 4
    },
    bootSkeletonRowGap: {
      marginTop: 10
    },
    bootStatusPill: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "center",
      gap: 8,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.pill,
      paddingHorizontal: 14,
      paddingVertical: 8,
      marginTop: 4
    },
    bootLoadingText: {
      color: colors.textSecondary,
      fontSize: 12,
      fontWeight: "600"
    },
    bootErrorContainer: {
      justifyContent: "center",
      alignItems: "center",
      padding: 24
    },
    bootErrorBanner: {
      width: "100%",
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.danger,
      borderRadius: radii.lg,
      padding: 20,
      ...shadows.card
    },
    bootErrorTitle: {
      fontSize: 17,
      fontWeight: "800",
      color: colors.danger,
      marginBottom: 8
    },
    bootErrorText: {
      fontSize: 13,
      color: colors.textSecondary,
      lineHeight: 19,
      marginBottom: 16
    },
    bootRetryPrimaryButton: {
      backgroundColor: colors.accent,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 10
    },
    bootRetryPrimaryButtonText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accentText
    },
    bootResetSecondaryButton: {
      backgroundColor: colors.dangerSoft,
      borderWidth: 1,
      borderColor: colors.danger,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center"
    },
    bootResetSecondaryButtonText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.danger
    },
    bootConfirmBox: {
      backgroundColor: colors.dangerSoft,
      borderWidth: 1,
      borderColor: colors.danger,
      borderRadius: radii.md,
      padding: 14,
      marginTop: 4
    },
    bootConfirmWarningText: {
      fontSize: 12,
      color: colors.danger,
      lineHeight: 17,
      marginBottom: 12
    },
    bootConfirmBtnRow: {
      flexDirection: "row",
      gap: 8
    },
    bootConfirmResetButton: {
      flex: 1,
      backgroundColor: colors.danger,
      borderRadius: radii.md,
      paddingVertical: 11,
      paddingHorizontal: 12,
      alignItems: "center"
    },
    bootCancelResetButton: {
      paddingVertical: 11,
      paddingHorizontal: 14,
      borderRadius: radii.md,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center"
    },
    bootCancelResetButtonText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    bootRetryButtonDisabled: {
      opacity: 0.55
    },
    bootRetryButtonText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#FFFFFF"
    },
    unlockWaitCard: {
      width: "100%",
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.xl,
      padding: 24,
      alignItems: "center",
      ...shadows.elevated
    },
    unlockWaitBadge: {
      marginTop: 14,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 0.8,
      color: colors.accent
    },
    unlockWaitTitle: {
      marginTop: 6,
      fontSize: 19,
      fontWeight: "800",
      color: colors.textPrimary,
      textAlign: "center"
    },
    unlockWaitBody: {
      marginTop: 8,
      fontSize: 13,
      lineHeight: 19,
      color: colors.textSecondary,
      textAlign: "center"
    },
    unlockWaitAddress: {
      marginTop: 12,
      marginBottom: 18,
      fontSize: 12,
      fontFamily: "monospace",
      color: colors.success,
      backgroundColor: colors.successSoft,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: radii.sm
    },
    unlockPrimaryBtn: {
      width: "100%",
      backgroundColor: colors.accent,
      borderRadius: radii.md,
      minHeight: 46,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 10
    },
    unlockPrimaryBtnText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.accentText
    },
    unlockSecondaryBtn: {
      width: "100%",
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radii.md,
      minHeight: 46,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center"
    },
    unlockSecondaryBtnText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.textPrimary
    },
    unlockBackToSignInBtn: {
      width: "100%",
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: "transparent",
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      paddingHorizontal: 16,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 10
    },
    unlockBackToSignInBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.textSecondary
    }
  });
}
