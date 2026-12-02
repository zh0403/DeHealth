import {
  Address,
  AuthSessionMetadata,
  DEFAULT_BASELINE_BIOMETRICS
} from "@dehealth/shared";
import { Wallet } from "ethers";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AuthSignInResult,
  UniversalProviderLike
} from "../services/authService";
import type {
  GoogleEmbeddedWalletBackupRecord,
  GoogleEmbeddedWalletBackupResult,
  GoogleEmbeddedWalletBackupUpsertInput
} from "../services/supabaseService";

interface HarnessState {
  active: boolean;
  slots: unknown[];
  refs: { current: unknown }[];
  effects: { deps?: readonly unknown[]; cleanup?: (() => void) | void }[];
  pendingEffects: (() => void)[];
  stateIndex: number;
  refIndex: number;
  effectIndex: number;
}

const harness = vi.hoisted<HarnessState>(() => ({
  active: false,
  slots: [],
  refs: [],
  effects: [],
  pendingEffects: [],
  stateIndex: 0,
  refIndex: 0,
  effectIndex: 0
}));

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const l2Overrides = vi.hoisted(() => ({
  fetchOnChainNonce: null as
    | ((address: Address, fallbackNonce?: bigint) => Promise<bigint>)
    | null,
  fetchTokenBalance: null as
    | ((address: Address, fallbackBalanceDht?: string) => Promise<string>)
    | null,
  fetchNativeEthBalance: null as ((address: Address) => Promise<string | null>) | null
}));

const supabaseOverrides = vi.hoisted(() => ({
  isSupabaseConfigured: null as (() => boolean) | null,
  pullGoogleEmbeddedWalletBackup: null as
    | ((googleUserId: string) => Promise<GoogleEmbeddedWalletBackupRecord | null>)
    | null,
  pushGoogleEmbeddedWalletBackup: null as
    | ((
        input: GoogleEmbeddedWalletBackupUpsertInput
      ) => Promise<GoogleEmbeddedWalletBackupResult>)
    | null
}));

const authOverrides = vi.hoisted(() => ({
  signInWithGoogle: null as (() => Promise<AuthSignInResult>) | null,
  onCancelRpc: null as ((reason?: string) => void) | null,
  onCancelPairing: null as (() => void) | null
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");

  const useState = <T,>(
    initial: T | (() => T)
  ): [T, (next: T | ((prev: T) => T)) => void] => {
    if (!harness.active) {
      return actual.useState(initial);
    }
    const idx = harness.stateIndex++;
    if (!(idx in harness.slots)) {
      harness.slots[idx] =
        typeof initial === "function" ? (initial as () => T)() : initial;
    }
    const setState = (next: T | ((prev: T) => T)): void => {
      const prev = harness.slots[idx] as T;
      const computed =
        typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      harness.slots[idx] = computed;
    };
    return [harness.slots[idx] as T, setState];
  };

  const useRef = <T,>(initial: T): { current: T } => {
    if (!harness.active) {
      return actual.useRef(initial);
    }
    const idx = harness.refIndex++;
    if (!(idx in harness.refs)) {
      harness.refs[idx] = { current: initial };
    }
    return harness.refs[idx] as { current: T };
  };

  const useEffect = (
    effect: () => void | (() => void),
    deps?: readonly unknown[]
  ): void => {
    if (!harness.active) {
      actual.useEffect(effect, deps);
      return;
    }
    const idx = harness.effectIndex++;
    const prev = harness.effects[idx];
    const shouldRun =
      !prev ||
      deps === undefined ||
      prev.deps === undefined ||
      deps.length !== prev.deps.length ||
      deps.some((d, i) => !Object.is(d, prev.deps![i]));
    if (shouldRun) {
      harness.pendingEffects.push(() => {
        if (typeof prev?.cleanup === "function") {
          prev.cleanup();
        }
        const cleanup = effect();
        harness.effects[idx] = { deps, cleanup };
      });
    }
  };

  const useMemo = <T,>(factory: () => T, deps: readonly unknown[]): T => {
    if (!harness.active) {
      return actual.useMemo(factory, deps);
    }
    return factory();
  };

  const useCallback = <T extends (...args: never[]) => unknown>(
    cb: T,
    _deps: readonly unknown[]
  ): T => {
    if (!harness.active) {
      return actual.useCallback(cb, _deps);
    }
    return cb;
  };

  return {
    ...actual,
    default: {
      ...actual,
      useState,
      useRef,
      useEffect,
      useMemo,
      useCallback
    },
    useState,
    useRef,
    useEffect,
    useMemo,
    useCallback
  };
});

const asyncStorageMap = vi.hoisted(() => new Map<string, string>());

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => asyncStorageMap.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      asyncStorageMap.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      asyncStorageMap.delete(key);
    }),
    clear: vi.fn(async () => {
      asyncStorageMap.clear();
    })
  }
}));

vi.mock("react-native", () => ({
  NativeModules: {},
  ActivityIndicator: (props: Record<string, unknown>) =>
    React.createElement("ActivityIndicator", props),
  SafeAreaView: (props: Record<string, unknown>) =>
    React.createElement("SafeAreaView", props, props.children as React.ReactNode),
  View: (props: Record<string, unknown>) =>
    React.createElement("View", props, props.children as React.ReactNode),
  Text: (props: Record<string, unknown>) =>
    React.createElement("Text", props, props.children as React.ReactNode),
  Modal: (props: Record<string, unknown>) =>
    React.createElement("Modal", props, props.children as React.ReactNode),
  Pressable: (props: Record<string, unknown>) =>
    React.createElement(
      "Pressable",
      props,
      typeof props.children === "function"
        ? (props.children as (state: { pressed: boolean }) => React.ReactNode)({
            pressed: false
          })
        : (props.children as React.ReactNode)
    ),
  ScrollView: (props: Record<string, unknown>) =>
    React.createElement("ScrollView", props, props.children as React.ReactNode),
  TextInput: (props: Record<string, unknown>) =>
    React.createElement("TextInput", props),
  Linking: {
    openURL: vi.fn().mockResolvedValue(true),
    getInitialURL: vi.fn().mockResolvedValue(null),
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  },
  AppState: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  },
  Platform: {
    OS: "ios"
  },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  }
}));

vi.mock("../services/l2ContractService", async () => {
  const actual = await vi.importActual<typeof import("../services/l2ContractService")>(
    "../services/l2ContractService"
  );
  return {
    ...actual,
    fetchOnChainNonce: (address: Address, fallbackNonce?: bigint) => {
      if (l2Overrides.fetchOnChainNonce) {
        return l2Overrides.fetchOnChainNonce(address, fallbackNonce);
      }
      return actual.fetchOnChainNonce(address, fallbackNonce);
    },
    fetchTokenBalance: (address: Address, fallbackBalanceDht?: string) => {
      if (l2Overrides.fetchTokenBalance) {
        return l2Overrides.fetchTokenBalance(address, fallbackBalanceDht);
      }
      return actual.fetchTokenBalance(address, fallbackBalanceDht);
    },
    fetchNativeEthBalance: (address: Address) => {
      if (l2Overrides.fetchNativeEthBalance) {
        return l2Overrides.fetchNativeEthBalance(address);
      }
      return actual.fetchNativeEthBalance(address);
    }
  };
});

vi.mock("../services/supabaseService", async () => {
  const actual = await vi.importActual<typeof import("../services/supabaseService")>(
    "../services/supabaseService"
  );
  return {
    ...actual,
    isSupabaseConfigured: () => {
      if (supabaseOverrides.isSupabaseConfigured) {
        return supabaseOverrides.isSupabaseConfigured();
      }
      return actual.isSupabaseConfigured();
    },
    pullGoogleEmbeddedWalletBackup: (googleUserId: string) => {
      if (supabaseOverrides.pullGoogleEmbeddedWalletBackup) {
        return supabaseOverrides.pullGoogleEmbeddedWalletBackup(googleUserId);
      }
      return actual.pullGoogleEmbeddedWalletBackup(googleUserId);
    },
    pushGoogleEmbeddedWalletBackup: (input: GoogleEmbeddedWalletBackupUpsertInput) => {
      if (supabaseOverrides.pushGoogleEmbeddedWalletBackup) {
        return supabaseOverrides.pushGoogleEmbeddedWalletBackup(input);
      }
      return actual.pushGoogleEmbeddedWalletBackup(input);
    }
  };
});

vi.mock("../services/authService", async () => {
  const actual = await vi.importActual<typeof import("../services/authService")>(
    "../services/authService"
  );
  return {
    ...actual,
    signInWithGoogle: (...args: Parameters<typeof actual.signInWithGoogle>) => {
      if (authOverrides.signInWithGoogle) {
        return authOverrides.signInWithGoogle();
      }
      return actual.signInWithGoogle(...args);
    },
    cancelActiveExternalWalletRpc: (reason?: string) => {
      authOverrides.onCancelRpc?.(reason);
      actual.cancelActiveExternalWalletRpc(reason);
    },
    cancelActiveWalletConnectPairing: () => {
      authOverrides.onCancelPairing?.();
      actual.cancelActiveWalletConnectPairing();
    }
  };
});

import App, {
  clearInFlightE2eeKeyDerivations,
  restoreOrHydrateScopedVaultOnSignIn
} from "../../App";
import { AppWalkthroughModal } from "../components/AppWalkthroughModal";
import { GooglePinRecoveryModal } from "../components/GooglePinRecoveryModal";
import { StreakFlameHeader } from "../components/StreakFlameHeader";
import { DashboardScreen } from "../screens/DashboardScreen";
import { LoginScreen } from "../screens/LoginScreen";
import { MicroCheckInScreen } from "../screens/MicroCheckInScreen";
import {
  resetDeepLinkOpenerForTesting,
  resetPlatformOsForTesting,
  resetUniversalProviderFactoryForTesting,
  resetWalletConnectAdapterForTesting,
  setDeepLinkOpenerForTesting,
  setPlatformOsForTesting,
  setUniversalProviderFactoryForTesting,
  signInWithWalletConnect,
  signOutSession
} from "../services/authService";
import {
  clearPersistedAuthSession,
  savePersistedAuthSession
} from "../services/authService";
import { generate14DayPlan } from "../services/adaptivePlanEngine";
import {
  deriveE2eeVaultKey,
  encryptVaultSnapshot
} from "../services/cryptoService";
import {
  markOnboardingCompletedForAccount,
  saveActivePlanCycle,
  saveUserBiometrics,
  setActiveAdaptiveWalletAddress
} from "../storage/adaptiveStorage";
import {
  clearStoredWallet,
  importPersistentWallet
} from "../storage/walletStorage";

function resetHarness(): void {
  for (const eff of harness.effects) {
    if (typeof eff?.cleanup === "function") {
      eff.cleanup();
    }
  }
  harness.active = false;
  harness.slots = [];
  harness.refs = [];
  harness.effects = [];
  harness.pendingEffects = [];
  harness.stateIndex = 0;
  harness.refIndex = 0;
  harness.effectIndex = 0;
}

function renderApp(): React.ReactNode {
  harness.active = true;
  harness.stateIndex = 0;
  harness.refIndex = 0;
  harness.effectIndex = 0;
  try {
    const tree = App();
    const toRun = harness.pendingEffects.splice(0, harness.pendingEffects.length);
    for (const fn of toRun) {
      fn();
    }
    return tree;
  } finally {
    harness.active = false;
  }
}

async function flushMicrotasks(rounds: number = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

async function waitForRender<T>(
  predicate: (tree: React.ReactNode) => T | null | false | undefined,
  timeoutMs: number = 10_000
): Promise<{ readonly tree: React.ReactNode; readonly value: T }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tree = renderApp();
    const matched = predicate(tree);
    if (matched) {
      return { tree, value: matched };
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const finalTree = renderApp();
  const finalMatch = predicate(finalTree);
  if (!finalMatch) {
    throw new Error("Timed out waiting for expected rendered component state.");
  }
  return { tree: finalTree, value: finalMatch };
}

function findElementByType(
  node: React.ReactNode,
  targetType: unknown
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByType(child, targetType);
      if (found) return found;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    if (node.type === targetType) {
      return node as React.ReactElement<Record<string, unknown>>;
    }
    const props = node.props as { children?: React.ReactNode };
    return findElementByType(props.children, targetType);
  }
  return null;
}

describe("Sign-Out RPC Cancellation, PIN Backup Errors & Session Epoch Hardening", () => {
  const originalWcProjectId = process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID;

  beforeEach(async () => {
    resetHarness();
    l2Overrides.fetchOnChainNonce = null;
    l2Overrides.fetchTokenBalance = null;
    l2Overrides.fetchNativeEthBalance = null;
    supabaseOverrides.isSupabaseConfigured = null;
    supabaseOverrides.pullGoogleEmbeddedWalletBackup = null;
    supabaseOverrides.pushGoogleEmbeddedWalletBackup = null;
    authOverrides.signInWithGoogle = null;
    authOverrides.onCancelRpc = null;
    authOverrides.onCancelPairing = null;
    clearInFlightE2eeKeyDerivations();
    asyncStorageMap.clear();
    setActiveAdaptiveWalletAddress(null);
    await clearPersistedAuthSession();
    await clearStoredWallet();
  });

  afterEach(async () => {
    resetHarness();
    clearInFlightE2eeKeyDerivations();
    resetWalletConnectAdapterForTesting();
    resetUniversalProviderFactoryForTesting();
    resetDeepLinkOpenerForTesting();
    resetPlatformOsForTesting();
    if (originalWcProjectId === undefined) {
      delete process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID;
    } else {
      process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID = originalWcProjectId;
    }
    setActiveAdaptiveWalletAddress(null);
    await clearPersistedAuthSession();
    await clearStoredWallet();
  });

  it("cancels in-flight WalletConnect personal_sign RPC and pairing on sign-out and clears inFlightKeyDerivationByWallet for fresh reconnect", async () => {
    const wcWallet = Wallet.createRandom();
    const wcAddress = wcWallet.address as Address;

    // Pre-encrypt a remote cloud snapshot so restoreOrHydrateScopedVaultOnSignIn triggers personal_sign
    const expectedKey = await deriveE2eeVaultKey({
      walletAddress: wcAddress,
      signer: wcWallet
    });
    const encryptedCloud = encryptVaultSnapshot(
      {
        updatedAtMs: 1_700_000_000_000,
        profile: DEFAULT_BASELINE_BIOMETRICS,
        activeCycle: generate14DayPlan(
          DEFAULT_BASELINE_BIOMETRICS,
          1_700_000_000_000
        ),
        weightLogs: [],
        proofSignedMap: {}
      },
      expectedKey,
      wcAddress
    );

    let signCallCount = 0;
    const firstSignStarted = createDeferred<void>();
    const requestMock = vi.fn(
      async (args: { readonly method: string; readonly params?: unknown[] }) => {
        if (args.method === "personal_sign") {
          signCallCount += 1;
          if (signCallCount === 1) {
            firstSignStarted.resolve();
            // Intentionally hang first personal_sign request until cancelled by sign-out
            return new Promise<string>(() => undefined);
          }
          const messageHexOrUtf8 = String(args.params?.[0] ?? "");
          const decoded = messageHexOrUtf8.startsWith("0x")
            ? Buffer.from(messageHexOrUtf8.slice(2), "hex").toString("utf8")
            : messageHexOrUtf8;
          return wcWallet.signMessage(decoded);
        }
        return "0x66eee";
      }
    );

    const providerDisconnectMock = vi.fn().mockResolvedValue(undefined);
    const liveProvider: UniversalProviderLike = {
      session: {
        namespaces: { eip155: { accounts: [`eip155:421614:${wcAddress}`] } }
      },
      on: vi.fn(),
      connect: vi.fn(),
      disconnect: providerDisconnectMock,
      request: requestMock
    };

    process.env.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID = "wc-test-project";
    setPlatformOsForTesting("ios");
    setDeepLinkOpenerForTesting(async () => undefined);
    setUniversalProviderFactoryForTesting(async () => liveProvider);

    const wcAuth = await signInWithWalletConnect();
    expect(wcAuth.signer).not.toBeNull();

    const pullBackupMock = vi.fn().mockResolvedValue({
      wallet_address: wcAddress.toLowerCase(),
      ciphertext: encryptedCloud.ciphertext,
      iv: encryptedCloud.iv,
      schema_version: 1,
      updated_at: new Date(1_700_000_000_000).toISOString()
    });

    // 1. Start vault unlock (parks in personal_sign #1 and inFlightKeyDerivationByWallet)
    const firstRestorePromise = restoreOrHydrateScopedVaultOnSignIn(
      {
        session: wcAuth.session,
        walletAddress: wcAddress,
        embeddedPrivateKey: null,
        signer: wcAuth.signer
      },
      {
        pullEncryptedVaultBackup: pullBackupMock,
        getCachedE2eeVaultKey: async () => null,
        saveCachedE2eeVaultKey: async () => undefined
      }
    );

    await firstSignStarted.promise;
    expect(signCallCount).toBe(1);

    // 2. Sign out mid-personal_sign: cancels active RPC immediately
    await signOutSession();
    clearInFlightE2eeKeyDerivations();

    const firstResult = await firstRestorePromise;
    expect(firstResult.restoredFromCloud).toBe(false);
    expect(firstResult.restoreError).toContain(
      "Sign-out cancelled pending wallet request."
    );

    // 3. Reconnect same wallet and verify a fresh personal_sign (#2) is issued and succeeds
    const reconnectedAuth = await signInWithWalletConnect();
    const secondResult = await restoreOrHydrateScopedVaultOnSignIn(
      {
        session: reconnectedAuth.session,
        walletAddress: wcAddress,
        embeddedPrivateKey: null,
        signer: reconnectedAuth.signer
      },
      {
        pullEncryptedVaultBackup: pullBackupMock,
        getCachedE2eeVaultKey: async () => null,
        saveCachedE2eeVaultKey: async () => undefined
      }
    );

    expect(signCallCount).toBe(2);
    expect(secondResult.restoredFromCloud).toBe(true);
    expect(secondResult.restoreError).toBeNull();

    // 4. Verify an in-flight WalletConnect pairing is also aborted by signOutSession()
    const abortMock = vi.fn();
    let emitUri: ((uri: string) => void) | null = null;
    const pairingProvider: UniversalProviderLike = {
      session: undefined,
      on: (event: string, listener: (payload: string) => void) => {
        if (event === "display_uri") {
          emitUri = (uri: string) => listener(uri);
        }
      },
      connect: vi.fn(async () => {
        emitUri?.("wc:signout-cancel-test@2?relay-protocol=irn&symKey=k");
        return new Promise<never>(() => undefined);
      }),
      abortPairingAttempt: abortMock,
      request: vi.fn()
    };
    setUniversalProviderFactoryForTesting(async () => pairingProvider);

    const pairingPromise = signInWithWalletConnect();
    await flushMicrotasks();
    await signOutSession();

    await expect(pairingPromise).rejects.toThrow(/cancelled/i);
    expect(abortMock).toHaveBeenCalledTimes(1);
  });

  it("keeps GooglePinRecoveryModal open and shows googlePinError when cloud PIN backup degrades to local-fallback", async () => {
    const googleWallet = Wallet.createRandom();
    const googleAddress = googleWallet.address as Address;
    const googleSession: AuthSessionMetadata = {
      authMethod: "google",
      accountId: "550e8400-e29b-41d4-a716-446655440099",
      displayLabel: "athlete@example.com",
      walletAddress: googleAddress,
      signedInAtMs: Date.now()
    };

    l2Overrides.fetchOnChainNonce = async () => 0n;
    l2Overrides.fetchTokenBalance = async () => "0.0";
    l2Overrides.fetchNativeEthBalance = async () => "0.1000";

    supabaseOverrides.isSupabaseConfigured = () => true;
    supabaseOverrides.pullGoogleEmbeddedWalletBackup = vi
      .fn()
      .mockResolvedValue(null);

    const pushMock = vi
      .fn<
        (
          input: GoogleEmbeddedWalletBackupUpsertInput
        ) => Promise<GoogleEmbeddedWalletBackupResult>
      >()
      .mockResolvedValueOnce({
        record: {
          google_user_id: googleSession.accountId,
          wallet_address: googleAddress.toLowerCase() as Address,
          encrypted_private_key: "ciphertext",
          iv: "0123456789abcdef01234567",
          schema_version: 1,
          updated_at: new Date().toISOString()
        },
        mode: "local-fallback"
      })
      .mockResolvedValueOnce({
        record: {
          google_user_id: googleSession.accountId,
          wallet_address: googleAddress.toLowerCase() as Address,
          encrypted_private_key: "ciphertext",
          iv: "0123456789abcdef01234567",
          schema_version: 1,
          updated_at: new Date().toISOString()
        },
        mode: "live"
      });
    supabaseOverrides.pushGoogleEmbeddedWalletBackup = pushMock;

    authOverrides.signInWithGoogle = vi.fn().mockResolvedValue({
      session: googleSession,
      wallet: googleWallet,
      signer: googleWallet,
      walletAddress: googleAddress,
      mode: "live",
      oauthUrl: null,
      boundWalletAddress: googleAddress,
      hasWalletMismatch: false
    });

    // Boot app into LoginScreen
    renderApp();
    const { value: loginEl } = await waitForRender((t) =>
      findElementByType(t, LoginScreen)
    );

    // Trigger Google Sign-In -> opens GooglePinRecoveryModal in "create" mode
    const onSignInWithGoogle = loginEl.props.onSignInWithGoogle as () => Promise<void>;
    await onSignInWithGoogle();
    const { value: openPinModal } = await waitForRender((t) => {
      const modal = findElementByType(t, GooglePinRecoveryModal);
      return modal && modal.props.visible === true ? modal : null;
    });
    expect(openPinModal.props.mode).toBe("create");

    // 1. Submit PIN when push degrades to local-fallback: modal MUST remain open with errorMessage
    const onSubmitPin = openPinModal.props.onSubmitPin as (pin: string) => void;
    onSubmitPin("123456");
    const { value: failedPinModal } = await waitForRender((t) => {
      const modal = findElementByType(t, GooglePinRecoveryModal);
      return modal &&
        typeof modal.props.errorMessage === "string" &&
        modal.props.isSubmitting === false
        ? modal
        : null;
    });

    expect(pushMock).toHaveBeenCalledTimes(1);
    expect(failedPinModal.props.visible).toBe(true);
    expect(failedPinModal.props.mode).toBe("create");
    expect(failedPinModal.props.isSubmitting).toBe(false);
    expect(String(failedPinModal.props.errorMessage)).toContain(
      "Could not save your recovery PIN backup to cloud storage."
    );

    // 2. Retry PIN when push succeeds in live mode: modal closes cleanly
    const onSubmitRetry = failedPinModal.props.onSubmitPin as (pin: string) => void;
    onSubmitRetry("123456");
    const { value: closedPinModal } = await waitForRender((t) => {
      const modal = findElementByType(t, GooglePinRecoveryModal);
      return modal && modal.props.visible === false ? modal : null;
    });

    expect(pushMock).toHaveBeenCalledTimes(2);
    expect(closedPinModal.props.visible).toBe(false);
    expect(closedPinModal.props.errorMessage).toBeNull();
  }, 20_000);

  it("ignores stale prior-epoch fetchOnChainNonce, fetchTokenBalance, and fetchNativeEthBalance resolutions after sign-out or account switch", async () => {
    const accountAWallet = Wallet.createRandom();
    const accountAAddress = accountAWallet.address as Address;
    const accountBWallet = Wallet.createRandom();
    const accountBAddress = accountBWallet.address as Address;

    const sessionA: AuthSessionMetadata = {
      authMethod: "google",
      accountId: "user-epoch-a",
      displayLabel: "userA@example.com",
      walletAddress: accountAAddress,
      signedInAtMs: Date.now()
    };
    const sessionB: AuthSessionMetadata = {
      authMethod: "google",
      accountId: "user-epoch-b",
      displayLabel: "userB@example.com",
      walletAddress: accountBAddress,
      signedInAtMs: Date.now() + 1_000
    };

    // Pre-seed onboarded state for both accounts so DashboardScreen renders directly
    await importPersistentWallet(accountAWallet.privateKey, undefined, sessionA.accountId);
    await importPersistentWallet(accountBWallet.privateKey, undefined, sessionB.accountId);
    await savePersistedAuthSession(sessionA);
    setActiveAdaptiveWalletAddress(accountAAddress);
    await saveUserBiometrics(DEFAULT_BASELINE_BIOMETRICS);
    await saveActivePlanCycle(
      generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now())
    );
    await markOnboardingCompletedForAccount(sessionA.accountId, Date.now());
    setActiveAdaptiveWalletAddress(accountBAddress);
    await saveUserBiometrics(DEFAULT_BASELINE_BIOMETRICS);
    await saveActivePlanCycle(
      generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now())
    );
    await markOnboardingCompletedForAccount(sessionB.accountId, Date.now());
    setActiveAdaptiveWalletAddress(accountAAddress);

    const staleNonceA = createDeferred<bigint>();
    const staleDhtA = createDeferred<string>();
    const staleEthA = createDeferred<string | null>();

    l2Overrides.fetchOnChainNonce = (address: Address) => {
      if (address.toLowerCase() === accountAAddress.toLowerCase()) {
        return staleNonceA.promise;
      }
      return Promise.resolve(2n);
    };
    l2Overrides.fetchTokenBalance = (address: Address) => {
      if (address.toLowerCase() === accountAAddress.toLowerCase()) {
        return staleDhtA.promise;
      }
      return Promise.resolve("20.0");
    };
    l2Overrides.fetchNativeEthBalance = (address: Address) => {
      if (address.toLowerCase() === accountAAddress.toLowerCase()) {
        return staleEthA.promise;
      }
      return Promise.resolve("0.0500");
    };
    supabaseOverrides.isSupabaseConfigured = () => true;
    supabaseOverrides.pullGoogleEmbeddedWalletBackup = vi
      .fn()
      .mockResolvedValue({
        google_user_id: sessionB.accountId,
        wallet_address: accountBAddress.toLowerCase() as Address,
        encrypted_private_key: "ciphertext",
        iv: "0123456789abcdef01234567",
        schema_version: 1,
        updated_at: new Date().toISOString()
      });

    const cancelRpcSpy = vi.fn();
    const cancelPairingSpy = vi.fn();
    authOverrides.onCancelRpc = cancelRpcSpy;
    authOverrides.onCancelPairing = cancelPairingSpy;

    // 1. Hydrate into Account A while its L2 RPC requests are still pending
    renderApp();
    const { tree: hydratedTreeA } = await waitForRender((t) =>
      findElementByType(t, MicroCheckInScreen)
    );
    const dashTabA = findTabButton(hydratedTreeA, "Dashboard Tab");
    expect(dashTabA).not.toBeNull();
    (dashTabA!.props.onPress as () => void)();
    const { value: dashboardA } = await waitForRender((t) =>
      findElementByType(t, DashboardScreen)
    );
    expect(dashboardA.props.userAddress).toBe(accountAAddress);

    // 2. Sign out from Account A (also asserts F-02 handleSignOut cancellation wiring)
    const onSignOutA = dashboardA.props.onSignOut as () => Promise<void>;
    await onSignOutA();
    const { value: loginEl } = await waitForRender((t) =>
      findElementByType(t, LoginScreen)
    );

    expect(cancelRpcSpy).toHaveBeenCalledWith(
      "Sign-out cancelled pending wallet request."
    );
    expect(cancelPairingSpy).toHaveBeenCalled();

    // 3. Sign in as Account B whose own RPCs resolve to (2n, "20.0", "0.0500")
    authOverrides.signInWithGoogle = vi.fn().mockResolvedValue({
      session: sessionB,
      wallet: accountBWallet,
      signer: accountBWallet,
      walletAddress: accountBAddress,
      mode: "live",
      oauthUrl: null,
      boundWalletAddress: accountBAddress,
      hasWalletMismatch: false
    });
    const onSignInB = loginEl.props.onSignInWithGoogle as () => Promise<void>;
    await onSignInB();
    const { tree: treeB, value: dashboardBInitial } = await waitForRender((t) => {
      const dash = findElementByType(t, DashboardScreen);
      return dash &&
        dash.props.userAddress === accountBAddress &&
        dash.props.tokenBalanceDht === "20.0" &&
        dash.props.nativeEthBalance === "0.0500"
        ? dash
        : null;
    });

    let headerB = findElementByType(treeB, StreakFlameHeader);
    expect(dashboardBInitial.props.userAddress).toBe(accountBAddress);
    expect(dashboardBInitial.props.tokenBalanceDht).toBe("20.0");
    expect(dashboardBInitial.props.nativeEthBalance).toBe("0.0500");
    expect(headerB!.props.tokenBalanceDht).toBe("20.0");

    // 4. Now resolve Account A's STALE prior-epoch RPC promises
    staleNonceA.resolve(99n);
    staleDhtA.resolve("999.0");
    staleEthA.resolve("9.8760");
    await new Promise((resolve) => setTimeout(resolve, 25));
    let tree = renderApp();

    const dashboardB = findElementByType(tree, DashboardScreen);
    headerB = findElementByType(tree, StreakFlameHeader);
    expect(dashboardB!.props.tokenBalanceDht).toBe("20.0");
    expect(dashboardB!.props.nativeEthBalance).toBe("0.0500");
    expect(headerB!.props.tokenBalanceDht).toBe("20.0");

    // Switch to check-in tab to also verify currentNonce was NOT overwritten by 99n
    const checkInTab = findTabButton(tree, "Check-In Tab");
    expect(checkInTab).not.toBeNull();
    (checkInTab!.props.onPress as () => void)();
    await flushMicrotasks(6);
    tree = renderApp();

    const checkInEl = findElementByType(tree, MicroCheckInScreen);
    expect(checkInEl).not.toBeNull();
    expect(checkInEl!.props.currentNonce).toBe(2n);

    // Verify persistent tab mounting + Dashboard Quick Guide replay switching cleanly to Check-In
    const dashTabB = findTabButton(tree, "Dashboard Tab");
    expect(dashTabB).not.toBeNull();
    (dashTabB!.props.onPress as () => void)();
    await flushMicrotasks(6);
    tree = renderApp();

    // Check-In stays mounted (hidden via display:none) while Dashboard is active
    const checkInPanelHidden = findElementByTestId(tree, "tab-panel-checkin");
    const dashPanelVisible = findElementByTestId(tree, "tab-panel-dashboard");
    expect(checkInPanelHidden).not.toBeNull();
    expect(
      (checkInPanelHidden!.props.style as { readonly display?: string })?.display
    ).toBe("none");
    expect(dashPanelVisible).not.toBeNull();
    expect(
      (dashPanelVisible!.props.style as { readonly display?: string })?.display
    ).toBeUndefined();

    // Replaying Quick Guide from Dashboard switches activeTab to checkin and opens Spotlight Tour
    const dashForReplay = findElementByType(tree, DashboardScreen);
    expect(dashForReplay).not.toBeNull();
    (dashForReplay!.props.onOpenWalkthrough as () => void)();
    await flushMicrotasks(6);
    tree = renderApp();

    const checkInPanelVisible = findElementByTestId(tree, "tab-panel-checkin");
    expect(
      (checkInPanelVisible!.props.style as { readonly display?: string })?.display
    ).toBeUndefined();
    const walkthroughModal = findElementByType(tree, AppWalkthroughModal);
    expect(walkthroughModal).not.toBeNull();
    expect(walkthroughModal!.props.visible).toBe(true);
    expect(walkthroughModal!.props.targetRegistry).toBeDefined();
  }, 20_000);
});

function findElementByTestId(
  node: React.ReactNode,
  testID: string
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElementByTestId(child, testID);
      if (found) return found;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const props = node.props as {
      testID?: string;
      children?: React.ReactNode;
    };
    if (props.testID === testID) {
      return node as React.ReactElement<Record<string, unknown>>;
    }
    return findElementByTestId(props.children, testID);
  }
  return null;
}

function findTabButton(
  node: React.ReactNode,
  accessibilityLabel: string
): React.ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findTabButton(child, accessibilityLabel);
      if (found) return found;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const props = node.props as {
      accessibilityLabel?: string;
      children?: React.ReactNode;
    };
    if (props.accessibilityLabel === accessibilityLabel) {
      return node as React.ReactElement<Record<string, unknown>>;
    }
    return findTabButton(props.children, accessibilityLabel);
  }
  return null;
}
