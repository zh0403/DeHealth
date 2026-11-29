import {
  AdaptivePlanCycle,
  Address,
  AnonymizedFeedRecord,
  AuthSessionMetadata,
  Bytes32,
  DailyPlan,
  DEFAULT_BASELINE_BIOMETRICS,
  UserBiometrics,
  UserBiometricsSchema,
  UserProfile,
  WeightLogEntry
} from "@dehealth/shared";
import { Wallet } from "ethers";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface HarnessState {
  active: boolean;
  slots: unknown[];
  refs: { current: unknown }[];
  effects: { deps?: readonly unknown[]; cleanup?: (() => void) | void }[];
  pending: (() => void)[];
  stateIndex: number;
  refIndex: number;
  effectIndex: number;
  dirty: boolean;
}

const harness = vi.hoisted<HarnessState>(() => ({
  active: false,
  slots: [],
  refs: [],
  effects: [],
  pending: [],
  stateIndex: 0,
  refIndex: 0,
  effectIndex: 0,
  dirty: false
}));

const sensorMocks = vi.hoisted(() => ({
  isPedometerAvailable: null as (() => Promise<boolean>) | null,
  getTodayStepCount: null as
    | ((fallbackSteps?: number) => Promise<{
        readonly steps: number;
        readonly source: "hardware" | "manual-fallback";
      }>)
    | null
}));

vi.mock("../services/sensorService", async () => {
  const actual = await vi.importActual<typeof import("../services/sensorService")>(
    "../services/sensorService"
  );
  return {
    ...actual,
    isPedometerAvailable: async (): Promise<boolean> => {
      if (sensorMocks.isPedometerAvailable) {
        return sensorMocks.isPedometerAvailable();
      }
      return actual.isPedometerAvailable();
    },
    getTodayStepCount: async (fallbackSteps?: number) => {
      if (sensorMocks.getTodayStepCount) {
        return sensorMocks.getTodayStepCount(fallbackSteps);
      }
      return actual.getTodayStepCount(fallbackSteps);
    }
  };
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");

  const useState = <T,>(
    initial: T | (() => T)
  ): [T, (next: T | ((prev: T) => T)) => void] => {
    if (!harness.active) {
      return actual.useState(initial);
    }
    const i = harness.stateIndex++;
    if (!(i in harness.slots)) {
      harness.slots[i] =
        typeof initial === "function" ? (initial as () => T)() : initial;
    }
    const setter = (next: T | ((prev: T) => T)): void => {
      const prev = harness.slots[i] as T;
      const value =
        typeof next === "function" ? (next as (p: T) => T)(prev) : next;
      if (!Object.is(prev, value)) {
        harness.slots[i] = value;
        harness.dirty = true;
      }
    };
    return [harness.slots[i] as T, setter];
  };

  const useEffect = (
    fn: () => void | (() => void),
    deps?: readonly unknown[]
  ): void => {
    if (!harness.active) {
      actual.useEffect(fn, deps);
      return;
    }
    const i = harness.effectIndex++;
    const prev = harness.effects[i];
    const changed =
      !prev ||
      !deps ||
      !prev.deps ||
      deps.some((d, k) => !Object.is(d, prev.deps?.[k]));
    if (changed) {
      harness.effects[i] = { deps, cleanup: prev?.cleanup };
      harness.pending.push(() => {
        if (typeof harness.effects[i]?.cleanup === "function") {
          harness.effects[i]!.cleanup!();
        }
        const cleanup = fn();
        harness.effects[i] = { deps, cleanup };
      });
    }
  };

  const useMemo = <T,>(factory: () => T, deps?: readonly unknown[]): T => {
    if (!harness.active) {
      return actual.useMemo(factory, deps ?? []);
    }
    return factory();
  };

  const useRef = <T,>(initialValue: T): { current: T } => {
    if (!harness.active) {
      return actual.useRef(initialValue);
    }
    const i = harness.refIndex++;
    if (!(i in harness.refs)) {
      harness.refs[i] = { current: initialValue };
    }
    return harness.refs[i] as { current: T };
  };

  return {
    ...actual,
    default: { ...actual, useState, useEffect, useMemo, useRef },
    useState,
    useEffect,
    useMemo,
    useRef
  };
});

function cleanProps(props: Record<string, unknown>): Record<string, unknown> {
  const domProps: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (key === "testID" && typeof value === "string") {
      domProps["data-testid"] = value;
      continue;
    }
    if (
      key.startsWith("accessibility") ||
      key === "contentContainerStyle" ||
      key === "keyboardType" ||
      key === "keyboardShouldPersistTaps" ||
      key === "placeholderTextColor" ||
      key === "numberOfLines" ||
      key === "ellipsizeMode" ||
      key === "style" ||
      key === "visible" ||
      key === "animationType" ||
      key === "transparent" ||
      key === "onRequestClose" ||
      key === "selectable" ||
      key === "secureTextEntry" ||
      key === "autoCapitalize" ||
      key === "autoCorrect" ||
      key === "editable" ||
      key === "onChangeText" ||
      key === "value" ||
      key === "data" ||
      key === "keyExtractor" ||
      key === "renderItem" ||
      key === "ListEmptyComponent"
    ) {
      continue;
    }
    domProps[key] = value;
  }
  return domProps;
}

vi.mock("react-native", () => ({
  ActivityIndicator: (props: Record<string, unknown>) =>
    React.createElement("div", { ...cleanProps(props), "data-spinner": "true" }),
  SafeAreaView: (props: Record<string, unknown>) =>
    React.createElement("div", cleanProps(props), props.children as React.ReactNode),
  View: (props: Record<string, unknown>) =>
    React.createElement("div", cleanProps(props), props.children as React.ReactNode),
  Text: (props: Record<string, unknown>) =>
    React.createElement("span", cleanProps(props), props.children as React.ReactNode),
  Modal: (props: Record<string, unknown>) =>
    props.visible === false
      ? null
      : React.createElement("div", cleanProps(props), props.children as React.ReactNode),
  Pressable: (props: Record<string, unknown>) => {
    const resolvedChildren =
      typeof props.children === "function"
        ? (props.children as (state: { pressed: boolean }) => React.ReactNode)({
            pressed: false
          })
        : (props.children as React.ReactNode);
    return React.createElement("button", cleanProps(props), resolvedChildren);
  },
  ScrollView: (props: Record<string, unknown>) =>
    React.createElement("div", cleanProps(props), props.children as React.ReactNode),
  TextInput: (props: Record<string, unknown>) =>
    React.createElement("input", cleanProps(props)),
  FlatList: (props: Record<string, unknown>) => {
    const data = Array.isArray(props.data) ? (props.data as readonly unknown[]) : [];
    const renderItem = props.renderItem as
      | ((info: { item: unknown; index: number }) => React.ReactNode)
      | undefined;
    const empty = props.ListEmptyComponent as React.ReactNode;
    if (data.length === 0) {
      return React.createElement("div", cleanProps(props), empty ?? null);
    }
    return React.createElement(
      "div",
      cleanProps(props),
      renderItem ? data.map((item, index) => renderItem({ item, index })) : null
    );
  },
  Linking: {
    openURL: vi.fn().mockResolvedValue(true)
  },
  Platform: {
    OS: "ios",
    select: <T,>(obj: { readonly ios?: T; readonly default?: T }): T | undefined =>
      obj.ios ?? obj.default
  },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  }
}));

import {
  buildWeeklyWorkoutSplit,
  PlanPreviewModal
} from "../components/PlanPreviewModal";
import { ErrorNoticeModal } from "../components/ErrorNoticeModal";
import { GooglePinRecoveryModal } from "../components/GooglePinRecoveryModal";
import { StreakFlameHeader } from "../components/StreakFlameHeader";
import { generateQrMatrix } from "../utils/qrMatrix";
import { AnonymizedFeedScreen } from "../screens/AnonymizedFeedScreen";
import { LoginScreen } from "../screens/LoginScreen";
import {
  formatShortWalletAddress,
  MicroCheckInScreen
} from "../screens/MicroCheckInScreen";
import { OnboardingWizardScreen } from "../screens/OnboardingWizardScreen";
import { generate14DayPlan } from "../services/adaptivePlanEngine";
import {
  cancelActiveExternalWalletRpc,
  createEip1193Signer,
  Eip1193Provider,
  getPersistedAuthSession,
  initializeAuthSessionStorage,
  openConnectedExternalWalletApp,
  resetAuthSessionStorage,
  resetDeepLinkOpenerForTesting,
  resetPlatformOsForTesting,
  resetWalletForegroundDelayMsForTesting,
  setCanOpenUrlForTesting,
  setDeepLinkOpenerForTesting,
  setPlatformOsForTesting,
  setWalletForegroundDelayMsForTesting,
  UniversalProviderLike,
  wrapUniversalProviderAsEip1193
} from "../services/authService";
import { encryptEmbeddedWalletWithPin } from "../services/cryptoService";
import {
  copyTextToClipboard,
  resetClipboardAdapterForTesting,
  setClipboardAdapterForTesting
} from "../services/clipboardService";
import {
  initializeAdaptiveStorage,
  makeDailyProofSignedKey,
  resetAdaptiveStorage,
  setActiveAdaptiveWalletAddress
} from "../storage/adaptiveStorage";
import { KeyValueStorageBackend } from "../storage/encryptedStorageAdapter";
import { InMemoryKeyStore } from "../storage/vaultKeyProvider";
import {
  getStoredWallet,
  resetWalletStorageForTesting
} from "../storage/walletStorage";
import {
  pullEncryptedVaultBackup,
  pullGoogleEmbeddedWalletBackup,
  pushEncryptedVaultBackup,
  pushGoogleEmbeddedWalletBackup,
  resetLocalFeedStore
} from "../services/supabaseService";
import {
  completeGooglePinUnlockAndRestore,
  isEmbeddedAuthMethod,
  resolveAuthenticatedRouteMode,
  resolveGooglePinActionOnSignIn,
  restoreOrHydrateScopedVaultOnSignIn,
  syncEncryptedVaultSnapshotToCloud,
  VaultUnlockPendingView
} from "../../App";

const TEST_PRIVATE_KEY =
  "0x0123456789012345678901234567890123456789012345678901234567890123";
const TEST_GATE_ADDRESS =
  "0x2222222222222222222222222222222222222222" as Address;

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
  harness.pending = [];
  harness.stateIndex = 0;
  harness.refIndex = 0;
  harness.effectIndex = 0;
  harness.dirty = false;
}

function unmountHarness(): void {
  for (const eff of harness.effects) {
    if (typeof eff?.cleanup === "function") {
      eff.cleanup();
    }
  }
}

function renderWithHarness<P>(
  component: React.FC<P>,
  props: P
): React.ReactNode {
  harness.active = true;
  harness.stateIndex = 0;
  harness.refIndex = 0;
  harness.effectIndex = 0;
  harness.pending = [];
  const tree = component(props);
  const effects = harness.pending;
  harness.pending = [];
  for (const run of effects) {
    run();
  }
  if (harness.dirty) {
    harness.dirty = false;
    return renderWithHarness(component, props);
  }
  return tree;
}

function expandFunctionNode(node: React.ReactElement): React.ReactNode {
  const fn = node.type as React.FC<Record<string, unknown>>;
  return fn(node.props as Record<string, unknown>);
}

function findElement(
  node: React.ReactNode,
  predicate: (elProps: Record<string, unknown>, elType: unknown) => boolean
): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (predicate(props, node.type)) {
      return props;
    }
    if (typeof node.type === "function") {
      return findElement(expandFunctionNode(node), predicate);
    }
    if (Array.isArray(props.data) && typeof props.renderItem === "function") {
      const renderItem = props.renderItem as (info: {
        item: unknown;
        index: number;
      }) => React.ReactNode;
      for (let i = 0; i < props.data.length; i++) {
        const rendered = renderItem({ item: props.data[i], index: i });
        const hit = findElement(rendered, predicate);
        if (hit) return hit;
      }
    }
    return findElement(props.children as React.ReactNode, predicate);
  }
  return null;
}

function findByTestId(
  node: React.ReactNode,
  testID: string
): Record<string, unknown> | null {
  return findElement(node, (elProps) => elProps.testID === testID);
}

function findByLabel(
  node: React.ReactNode,
  label: string
): Record<string, unknown> | null {
  return findElement(node, (elProps) => elProps.accessibilityLabel === label);
}

function extractText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (React.isValidElement(node)) {
    if (typeof node.type === "function") {
      return extractText(expandFunctionNode(node));
    }
    const props = node.props as {
      children?: React.ReactNode;
      data?: readonly unknown[];
      renderItem?: (info: { item: unknown; index: number }) => React.ReactNode;
      ListEmptyComponent?: React.ReactNode;
    };
    if (Array.isArray(props.data) && typeof props.renderItem === "function") {
      if (props.data.length === 0 && props.ListEmptyComponent) {
        return extractText(props.ListEmptyComponent);
      }
      return props.data
        .map((item, index) => extractText(props.renderItem!({ item, index })))
        .join("");
    }
    return extractText(props.children);
  }
  return "";
}

function hasText(node: React.ReactNode, needle: string): boolean {
  return extractText(node).includes(needle);
}

async function flushMicrotasks(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 10);
  });
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn!: (value: T) => void;
  let rejectFn!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

describe("UI, Clipboard, Login, Onboarding Preview & Single-Cheer Flows", () => {
  beforeEach(() => {
    resetHarness();
    resetAdaptiveStorage();
    resetClipboardAdapterForTesting();
    sensorMocks.isPedometerAvailable = null;
    sensorMocks.getTodayStepCount = null;
  });

  afterEach(() => {
    resetHarness();
    resetClipboardAdapterForTesting();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // ==========================================================================
  // 1. clipboardService (expo-clipboard + web fallback)
  // ==========================================================================
  describe("clipboardService", () => {
    it("uses injected native ClipboardAdapter.setStringAsync and trims text", async () => {
      const setStringAsync = vi.fn().mockResolvedValue(true);
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText } });
      setClipboardAdapterForTesting({ setStringAsync });

      expect(await copyTextToClipboard("  0xabc123  ")).toBe(true);
      expect(setStringAsync).toHaveBeenCalledTimes(1);
      expect(setStringAsync).toHaveBeenCalledWith("0xabc123");
      expect(writeText).not.toHaveBeenCalled();
    });

    it("falls through to navigator.clipboard.writeText when native adapter returns false, throws, or is null", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText } });

      // Returns false -> web fallback
      const falseAdapter = {
        setStringAsync: vi.fn().mockResolvedValue(false)
      };
      setClipboardAdapterForTesting(falseAdapter);
      expect(await copyTextToClipboard("hello")).toBe(true);
      expect(falseAdapter.setStringAsync).toHaveBeenCalledWith("hello");
      expect(writeText).toHaveBeenCalledWith("hello");

      // Rejects -> web fallback
      const throwingAdapter = {
        setStringAsync: vi.fn().mockRejectedValue(new Error("ExpoClipboard failed"))
      };
      setClipboardAdapterForTesting(throwingAdapter);
      expect(await copyTextToClipboard("world")).toBe(true);
      expect(writeText).toHaveBeenCalledWith("world");

      // Null -> skips native adapter straight to web fallback
      setClipboardAdapterForTesting(null);
      expect(await copyTextToClipboard("direct-web")).toBe(true);
      expect(writeText).toHaveBeenCalledWith("direct-web");
    });

    it("resetClipboardAdapterForTesting restores dynamic import fallback cleanly in Node/Vitest", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText } });

      setClipboardAdapterForTesting(null);
      resetClipboardAdapterForTesting();

      // Dynamic import of expo-clipboard catches unavailable native module in Node
      // and delegates cleanly to navigator.clipboard.writeText
      expect(await copyTextToClipboard("0xdeadbeef")).toBe(true);
      expect(writeText).toHaveBeenCalledWith("0xdeadbeef");
    });

    it("returns false for empty/whitespace text or when all clipboard transports fail", async () => {
      const setStringAsync = vi.fn().mockResolvedValue(true);
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText } });
      setClipboardAdapterForTesting({ setStringAsync });

      expect(await copyTextToClipboard("")).toBe(false);
      expect(await copyTextToClipboard("   \n\t ")).toBe(false);
      expect(setStringAsync).not.toHaveBeenCalled();
      expect(writeText).not.toHaveBeenCalled();

      setClipboardAdapterForTesting(null);
      writeText.mockRejectedValueOnce(new Error("Permission denied"));
      expect(await copyTextToClipboard("0x1234")).toBe(false);

      vi.stubGlobal("navigator", {});
      expect(await copyTextToClipboard("0x1234")).toBe(false);
    });
  });

  // ==========================================================================
  // 2. LoginScreen (2-Way Auth: Google Embedded Vault & WalletConnect; Zero PK Import)
  // ==========================================================================
  describe("LoginScreen", () => {
    it("renders ONLY Sign in with Google and Sign in with WalletConnect without MetaMask, Local Session, or manual private key import UI", () => {
      const existingAddr = "0x1234567890abcdef1234567890abcdef1234abcd" as Address;
      const fallbackMarkup = renderToStaticMarkup(
        React.createElement(LoginScreen, {
          onSignInWithGoogle: vi.fn(),
          onSignInWithWalletConnect: vi.fn(),
          isSupabaseConfigured: false,
          isWalletConnectConfigured: false,
          existingWalletAddress: existingAddr
        })
      );

      expect(fallbackMarkup).toContain("DeHealth Protocol");
      expect(fallbackMarkup).toContain("100% On-Device Biometric Vault");
      expect(fallbackMarkup).toContain("Sign in with Google");
      expect(fallbackMarkup).toContain("Sign in with WalletConnect");
      expect(fallbackMarkup).not.toContain("Sign in with MetaMask");
      expect(fallbackMarkup).not.toContain("Start Local Session");
      expect(fallbackMarkup).not.toContain("Local Wallet:");
      expect(fallbackMarkup).not.toContain("0x1234…abcd");
      expect(fallbackMarkup).not.toContain("Import Private Key");
      expect(fallbackMarkup).not.toContain("Import &amp; Continue");

      // Live Supabase + WalletConnect configured labels render cleanly
      const liveMarkup = renderToStaticMarkup(
        React.createElement(LoginScreen, {
          onSignInWithGoogle: vi.fn(),
          onSignInWithWalletConnect: vi.fn(),
          isSupabaseConfigured: true,
          isWalletConnectConfigured: true,
          existingWalletAddress:
            "0x0000000000000000000000000000000000000000" as Address
        })
      );
      expect(liveMarkup).not.toContain("Local Wallet:");
      expect(liveMarkup).not.toContain("Sign in with MetaMask");
      expect(liveMarkup).not.toContain("Start Local Session");
      expect(liveMarkup).toContain("Sign in with Google");
      expect(liveMarkup).toContain("Sign in with WalletConnect");
      expect(liveMarkup).toContain(
        "WalletConnect v2 Project ID configured and ready."
      );
    });

    it("blocks double-taps, resets loading state in finally on error, and surfaces inline error + onError across Google and WalletConnect", async () => {
      const googleDeferred = createDeferred<void>();
      const onSignInWithGoogle = vi
        .fn()
        .mockImplementation(() => googleDeferred.promise);
      const onSignInWithWalletConnect = vi.fn().mockResolvedValue(undefined);
      const onError = vi.fn();

      const props = {
        onSignInWithGoogle,
        onSignInWithWalletConnect,
        isSupabaseConfigured: true,
        isWalletConnectConfigured: true,
        onError
      };

      let tree = renderWithHarness(LoginScreen, props);
      expect(findByTestId(tree, "toggle-import-key-button")).toBeNull();
      expect(findByTestId(tree, "import-private-key-input")).toBeNull();
      expect(findByTestId(tree, "login-metamask-button")).toBeNull();
      expect(findByTestId(tree, "login-local-session-button")).toBeNull();

      const googleBtn = findByTestId(tree, "login-google-button");
      expect(googleBtn).not.toBeNull();
      expect(googleBtn!.disabled).toBe(false);

      // Same-frame double tap dispatches only once
      (googleBtn!.onPress as () => void)();
      (googleBtn!.onPress as () => void)();
      expect(onSignInWithGoogle).toHaveBeenCalledTimes(1);

      tree = renderWithHarness(LoginScreen, props);
      expect(findByTestId(tree, "login-google-button")!.disabled).toBe(true);
      expect(findByTestId(tree, "login-walletconnect-button")!.disabled).toBe(true);
      expect(hasText(tree, "Signing in with Google...")).toBe(true);

      const authErr = new Error("OAuth popup cancelled");
      googleDeferred.reject(authErr);
      await flushMicrotasks();

      tree = renderWithHarness(LoginScreen, props);
      expect(onError).toHaveBeenCalledWith(authErr);
      expect(findByTestId(tree, "login-google-button")!.disabled).toBe(false);
      expect(findByTestId(tree, "login-walletconnect-button")!.disabled).toBe(false);
      expect(hasText(tree, "OAuth popup cancelled")).toBe(true);
    });

    it("connects via Sign in with WalletConnect and resets loading spinner on failure", async () => {
      const wcDeferred = createDeferred<void>();
      const wcErr = new Error("WalletConnect Project ID missing");
      const onSignInWithGoogle = vi.fn().mockResolvedValue(undefined);
      const onSignInWithWalletConnect = vi
        .fn()
        .mockImplementationOnce(() => wcDeferred.promise)
        .mockRejectedValueOnce(wcErr);
      const onError = vi.fn();

      const props = {
        onSignInWithGoogle,
        onSignInWithWalletConnect,
        onError
      };

      let tree = renderWithHarness(LoginScreen, props);
      (findByTestId(tree, "login-walletconnect-button")!.onPress as () => void)();
      tree = renderWithHarness(LoginScreen, props);
      expect(hasText(tree, "Connecting WalletConnect...")).toBe(true);
      expect(findByTestId(tree, "login-google-button")!.disabled).toBe(true);

      wcDeferred.resolve(undefined);
      await flushMicrotasks();
      expect(onSignInWithWalletConnect).toHaveBeenCalledTimes(1);

      tree = renderWithHarness(LoginScreen, props);
      expect(findByTestId(tree, "login-walletconnect-button")!.disabled).toBe(false);
      expect(findByTestId(tree, "login-google-button")!.disabled).toBe(false);

      (findByTestId(tree, "login-walletconnect-button")!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(LoginScreen, props);
      expect(onSignInWithWalletConnect).toHaveBeenCalledTimes(2);
      expect(onError).toHaveBeenCalledWith(wcErr);
      expect(hasText(tree, "WalletConnect Project ID missing")).toBe(true);
      expect(findByTestId(tree, "login-walletconnect-button")!.disabled).toBe(false);
    });
  });

  // ==========================================================================
  // 3. OnboardingWizardScreen + PlanPreviewModal
  // ==========================================================================
  describe("OnboardingWizardScreen & PlanPreviewModal", () => {
    it("buildWeeklyWorkoutSplit extracts Days 1-7 workout split and handles rest days cleanly", () => {
      const plan = generate14DayPlan(
        DEFAULT_BASELINE_BIOMETRICS,
        1_700_000_000_000,
        null
      );
      const split = buildWeeklyWorkoutSplit(plan);

      expect(split).toHaveLength(7);
      expect(split[0]?.dayNumber).toBe(1);
      expect(split[0]?.dayLabel).toBe("Day 1");
      expect(split[0]?.exerciseCount).toBe(4);
      expect(split[0]?.focusTitle).toBe("Chest, Back, Shoulders, Core");
      expect(split[0]?.exerciseSummary).toBe(
        "Push-ups, Dumbbell Rows (+2 more)"
      );
      expect(split[6]?.dayLabel).toBe("Day 7");

      // Empty exercises day falls back to Rest & Recovery
      const restPlan: AdaptivePlanCycle = {
        ...plan,
        dailyPlans: plan.dailyPlans.map((d, idx) =>
          idx === 2 ? { ...d, exercises: [] } : d
        )
      };
      const restSplit = buildWeeklyWorkoutSplit(restPlan);
      expect(restSplit[2]?.focusTitle).toBe("Rest & Recovery");
      expect(restSplit[2]?.exerciseCount).toBe(0);
      expect(restSplit[2]?.exerciseSummary).toBe("Active recovery & mobility");
    });

    it("completely removes 'Skip for Now' across Steps 1-3", () => {
      const props = {
        onOnboardingComplete: vi.fn()
      };

      let tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(findByTestId(tree, "skip-button")).toBeNull();
      expect(hasText(tree, "Skip for Now")).toBe(false);
      expect(renderToStaticMarkup(tree as React.ReactElement)).not.toContain(
        "Skip for Now"
      );

      // Step 2
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(findByTestId(tree, "skip-button")).toBeNull();
      expect(hasText(tree, "Skip for Now")).toBe(false);

      // Step 3
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(findByTestId(tree, "skip-button")).toBeNull();
      expect(hasText(tree, "Skip for Now")).toBe(false);
    });

    it("opens PlanPreviewModal after Step 3 without saving, preserves edits on Adjust Goals, and persists on Approve & Start Plan", async () => {
      const saveUserBiometrics = vi.fn().mockResolvedValue(undefined);
      const saveActivePlanCycle = vi.fn().mockResolvedValue(undefined);
      const onOnboardingComplete = vi.fn().mockResolvedValue(undefined);
      const onError = vi.fn();

      const props = {
        onOnboardingComplete,
        onError,
        storage: {
          saveUserBiometrics,
          saveActivePlanCycle
        }
      };

      // Step 1 (ONB-03): Enter Biological Parameters first
      let tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(findByTestId(tree, "step-1-biometrics")).not.toBeNull();
      expect(hasText(tree, "Biological Parameters")).toBe(true);

      // Invalid age blocks advancing past Step 1
      (findByTestId(tree, "input-age")!.onChangeText as (v: string) => void)("10");
      tree = renderWithHarness(OnboardingWizardScreen, props);
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(hasText(tree, "Step 1 of 3")).toBe(true);
      expect(hasText(tree, "Age must be between 13 and 120")).toBe(true);

      // Enter valid custom female biometrics on Step 1
      (findByTestId(tree, "gender-female")!.onPress as () => void)();
      (findByTestId(tree, "input-age")!.onChangeText as (v: string) => void)(
        "31"
      );
      (findByTestId(tree, "input-weight")!.onChangeText as (v: string) => void)(
        "64"
      );
      (findByTestId(tree, "input-height")!.onChangeText as (v: string) => void)(
        "168"
      );
      (
        findByTestId(tree, "input-bodyfat")!.onChangeText as (
          v: string
        ) => void
      )("21");
      tree = renderWithHarness(OnboardingWizardScreen, props);

      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(hasText(tree, "Step 2 of 3")).toBe(true);
      expect(findByTestId(tree, "step-2-goals")).not.toBeNull();
      expect(hasText(tree, "What is your primary focus?")).toBe(true);

      // Step 2 (ONB-03): Select Cut goal
      (findByTestId(tree, "goal-cut")!.onPress as () => void)();
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(hasText(tree, "Step 3 of 3")).toBe(true);

      // Step 3: Select 4d/wk frequency and click Complete & Generate Plan
      (findByTestId(tree, "frequency-option-4")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);

      // PlanPreviewModal is visible with calories, macros, and Days 1-7 workout split respecting 4 d/wk (ONB-02)
      expect(hasText(tree, "Your Adaptive Plan Preview")).toBe(true);
      expect(hasText(tree, "INITIAL 14-DAY BLUEPRINT PREVIEW")).toBe(true);
      expect(hasText(tree, "kcal/day")).toBe(true);
      expect(hasText(tree, "Daily Macronutrient Targets")).toBe(true);
      expect(hasText(tree, "Weekly Workout Split (Days 1–7)")).toBe(true);
      expect(hasText(tree, "Day 1")).toBe(true);
      expect(hasText(tree, "Day 7")).toBe(true);
      expect(hasText(tree, "Rest & Recovery")).toBe(true);
      expect(hasText(tree, "Rest Day")).toBe(true);
      expect(hasText(tree, "Goal: cut • 31 yrs • 64 kg • 4 d/wk")).toBe(true);

      // Nothing persisted until user explicitly clicks Approve & Start Plan
      expect(saveUserBiometrics).not.toHaveBeenCalled();
      expect(saveActivePlanCycle).not.toHaveBeenCalled();
      expect(onOnboardingComplete).not.toHaveBeenCalled();

      // Click Adjust Goals -> hides modal, returns to Step 1 (Biometrics) with all custom inputs preserved
      const adjustBtn = findByTestId(tree, "adjust-goals-button");
      expect(adjustBtn).not.toBeNull();
      (adjustBtn!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);

      expect(hasText(tree, "Your Adaptive Plan Preview")).toBe(false);
      expect(hasText(tree, "Step 1 of 3")).toBe(true);
      expect(findByTestId(tree, "input-age")!.value).toBe("31");
      expect(findByTestId(tree, "input-weight")!.value).toBe("64");
      expect(findByTestId(tree, "input-height")!.value).toBe("168");
      expect(findByTestId(tree, "input-bodyfat")!.value).toBe("21");

      // Update weight to 66 on Step 1, change goal to bulk on Step 2, and advance to Step 3 -> preview updates
      (findByTestId(tree, "input-weight")!.onChangeText as (v: string) => void)(
        "66"
      );
      tree = renderWithHarness(OnboardingWizardScreen, props);
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(hasText(tree, "Step 2 of 3")).toBe(true);
      (findByTestId(tree, "goal-bulk")!.onPress as () => void)();
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);

      expect(hasText(tree, "Your Adaptive Plan Preview")).toBe(true);
      expect(hasText(tree, "Goal: bulk • 31 yrs • 66 kg • 4 d/wk")).toBe(true);

      // Approve & Start Plan -> persists biometrics & Cycle 1 and calls onOnboardingComplete
      const approveBtn = findByTestId(tree, "approve-start-plan-button");
      expect(approveBtn).not.toBeNull();
      (approveBtn!.onPress as () => void)();
      // Same-frame double-tap blocked
      (approveBtn!.onPress as () => void)();
      await flushMicrotasks();

      expect(saveUserBiometrics).toHaveBeenCalledTimes(1);
      expect(saveActivePlanCycle).toHaveBeenCalledTimes(1);
      expect(onOnboardingComplete).toHaveBeenCalledTimes(1);

      const savedBio = saveUserBiometrics.mock.calls[0]?.[0] as UserBiometrics;
      const savedCycle = saveActivePlanCycle.mock.calls[0]?.[0] as AdaptivePlanCycle;
      expect(savedBio.goal).toBe("bulk");
      expect(savedBio.gender).toBe("female");
      expect(savedBio.age).toBe(31);
      expect(savedBio.weightKg).toBe(66);
      expect(savedBio.weeklyWorkoutFrequency).toBe(4);
      expect(savedCycle.cycleNumber).toBe(1);
      expect(savedCycle.dailyPlans).toHaveLength(14);
      expect(
        savedCycle.dailyPlans.slice(0, 7).filter((d) => d.exercises.length > 0)
      ).toHaveLength(4);
      expect(onOnboardingComplete).toHaveBeenCalledWith(savedBio, savedCycle);

      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(hasText(tree, "Your Adaptive Plan Preview")).toBe(false);
    });

    it("PlanPreviewModal returns null when hidden or missing data and OnboardingWizardScreen handles persistence failure without losing state", async () => {
      const samplePlan = generate14DayPlan(
        DEFAULT_BASELINE_BIOMETRICS,
        1_700_000_000_000,
        null
      );
      expect(
        renderToStaticMarkup(
          React.createElement(PlanPreviewModal, {
            visible: false,
            biometrics: DEFAULT_BASELINE_BIOMETRICS,
            plan: samplePlan,
            onApproveAndStart: vi.fn(),
            onAdjustGoals: vi.fn()
          })
        )
      ).toBe("");
      expect(
        renderToStaticMarkup(
          React.createElement(PlanPreviewModal, {
            visible: true,
            biometrics: null,
            plan: null,
            onApproveAndStart: vi.fn(),
            onAdjustGoals: vi.fn()
          })
        )
      ).toBe("");

      const saveUserBiometrics = vi
        .fn()
        .mockRejectedValueOnce(new Error("Vault locked"))
        .mockResolvedValueOnce(undefined);
      const saveActivePlanCycle = vi.fn().mockResolvedValue(undefined);
      const onOnboardingComplete = vi.fn().mockResolvedValue(undefined);
      const onError = vi.fn();

      const props = {
        onOnboardingComplete,
        onError,
        storage: { saveUserBiometrics, saveActivePlanCycle }
      };

      let tree = renderWithHarness(OnboardingWizardScreen, props);
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);
      (findByTestId(tree, "next-button")!.onPress as () => void)();
      tree = renderWithHarness(OnboardingWizardScreen, props);

      (findByTestId(tree, "approve-start-plan-button")!.onPress as () => void)();
      await flushMicrotasks();

      tree = renderWithHarness(OnboardingWizardScreen, props);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(hasText(tree, "Vault locked")).toBe(true);
      // Modal stays open and retry succeeds after finally reset
      expect(hasText(tree, "Your Adaptive Plan Preview")).toBe(true);
      expect(
        findByTestId(tree, "approve-start-plan-button")!.disabled
      ).toBe(false);

      (findByTestId(tree, "approve-start-plan-button")!.onPress as () => void)();
      await flushMicrotasks();
      expect(onOnboardingComplete).toHaveBeenCalledTimes(1);
    });
  });

  // ==========================================================================
  // 4. StreakFlameHeader 1-tap copyable wallet pill (global top-right header)
  // ==========================================================================
  describe("StreakFlameHeader 1-tap copyable wallet pill", () => {
    const sampleAddress =
      "0x1234567890abcdef1234567890abcdef1234abcd" as Address;
    const sampleProfile: UserProfile = {
      age: 28,
      gender: "male",
      bodyFatPct: 16.0,
      muscleMassKg: 37.5
    };
    const sampleCycle = generate14DayPlan(
      DEFAULT_BASELINE_BIOMETRICS,
      1_700_000_000_000
    );
    const sampleDay: DailyPlan = sampleCycle.dailyPlans[0]!;

    it("formatShortWalletAddress shortens EVM addresses and preserves short strings", () => {
      expect(formatShortWalletAddress(`  ${sampleAddress}  `)).toBe(
        "0x1234…abcd"
      );
      expect(formatShortWalletAddress("0x1234")).toBe("0x1234");
    });

    it("renders top-right header copy pill, copies full userAddress in 1 tap, shows Copied ✓, removes duplicate check-in pill, and handles unavailable clipboard gracefully", async () => {
      const setStringAsync = vi.fn().mockResolvedValue(true);
      setClipboardAdapterForTesting({ setStringAsync });
      const onCopyWalletAddress = vi.fn();
      const wallet = new Wallet(TEST_PRIVATE_KEY);

      const headerProps = {
        userAddress: sampleAddress,
        streakCount: 4,
        tokenBalanceDht: "40.0",
        isFatigueScaled: false,
        fitnessTier: "Balanced",
        onCopyWalletAddress
      };

      let tree = renderWithHarness(StreakFlameHeader, headerProps);
      const copyPill = findByTestId(tree, "header-wallet-copy-pill");
      expect(copyPill).not.toBeNull();
      expect(copyPill!.accessibilityLabel).toBe("Copy Wallet Address");
      expect(hasText(tree, "0x1234…abcd")).toBe(true);
      expect(hasText(tree, "Copy")).toBe(true);

      (copyPill!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(StreakFlameHeader, headerProps);

      expect(setStringAsync).toHaveBeenCalledWith(sampleAddress);
      expect(onCopyWalletAddress).toHaveBeenCalledWith(sampleAddress);
      expect(hasText(tree, "Copied ✓")).toBe(true);

      // Clean unmount clears copy timer cleanly
      unmountHarness();

      // Unavailable clipboard clears Copied state gracefully without throwing
      resetHarness();
      setClipboardAdapterForTesting(null);
      vi.stubGlobal("navigator", {});
      const noCallbackProps = {
        ...headerProps,
        onCopyWalletAddress: undefined
      };
      tree = renderWithHarness(StreakFlameHeader, noCallbackProps);
      (
        findByTestId(tree, "header-wallet-copy-pill")!.onPress as () => void
      )();
      await flushMicrotasks();
      tree = renderWithHarness(StreakFlameHeader, noCallbackProps);
      expect(hasText(tree, "Copied ✓")).toBe(false);

      // Verify redundant duplicate copy pill is gone from MicroCheckInScreen
      resetHarness();
      const checkInTree = renderWithHarness(MicroCheckInScreen, {
        userAddress: sampleAddress,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        userProfile: sampleProfile,
        dailyPlan: sampleDay,
        cycleId: sampleCycle.id,
        initialStepCount: 0,
        initialStepSource: "manual-fallback" as const,
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      });
      expect(findByTestId(checkInTree, "checkin-wallet-copy-pill")).toBeNull();
    });

    it("clears the copied timer on unmount and never schedules one after unmount", async () => {
      vi.useFakeTimers();
      try {
        const flush = async (): Promise<void> => {
          for (let i = 0; i < 20; i++) {
            await Promise.resolve();
          }
        };
        const headerProps = {
          userAddress: sampleAddress,
          streakCount: 1,
          tokenBalanceDht: "10.0",
          isFatigueScaled: false,
          fitnessTier: "Balanced"
        };

        // 1. Copy completes, the Copied timer is armed, unmount clears it
        setClipboardAdapterForTesting({
          setStringAsync: vi.fn().mockResolvedValue(true)
        });
        resetHarness();
        let tree = renderWithHarness(StreakFlameHeader, headerProps);
        (findByTestId(tree, "header-wallet-copy-pill")!.onPress as () => void)();
        await flush();
        tree = renderWithHarness(StreakFlameHeader, headerProps);
        expect(hasText(tree, "Copied ✓")).toBe(true);
        expect(vi.getTimerCount()).toBe(1);
        unmountHarness();
        expect(vi.getTimerCount()).toBe(0);

        // 2. Unmount while the clipboard write is still pending: no timer afterwards
        let finishWrite!: (ok: boolean) => void;
        setClipboardAdapterForTesting({
          setStringAsync: vi.fn().mockImplementation(
            () =>
              new Promise<boolean>((resolve) => {
                finishWrite = resolve;
              })
          )
        });
        resetHarness();
        tree = renderWithHarness(StreakFlameHeader, headerProps);
        (findByTestId(tree, "header-wallet-copy-pill")!.onPress as () => void)();
        await flush();
        unmountHarness();
        finishWrite(true);
        await flush();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // ==========================================================================
  // 5. AnonymizedFeedScreen single-cheer lock & DuplicateCheerError handling
  // ==========================================================================
  describe("AnonymizedFeedScreen single-cheer lock", () => {
    const feedItems: readonly AnonymizedFeedRecord[] = [
      {
        id: "feed-alpha",
        user_pseudonym: "iron_fox",
        streak_count: 9,
        proof_hash:
          "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
        created_at: new Date("2026-11-19T08:00:00Z").toISOString()
      },
      {
        id: "feed-beta",
        user_pseudonym: "swift_hawk",
        streak_count: 15,
        proof_hash:
          "0xabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcdefabcd",
        created_at: new Date("2026-11-19T09:00:00Z").toISOString()
      }
    ];

    it("pre-locks items present in cheeredFeedIds as disabled 'Cheered ✓'", () => {
      const onCheer = vi.fn();
      const tree = renderWithHarness(AnonymizedFeedScreen, {
        items: feedItems,
        cheerCountsByFeedId: { "feed-alpha": 3, "feed-beta": 7 },
        cheeredFeedIds: { "feed-alpha": true },
        onCheer
      });

      const alphaBtn = findByLabel(tree, "Cheer for @iron_fox");
      const betaBtn = findByLabel(tree, "Cheer for @swift_hawk");

      expect(alphaBtn!.disabled).toBe(true);
      expect(alphaBtn!.accessibilityState).toEqual({ disabled: true });
      expect(hasText(tree, "Cheered ✓ (3)")).toBe(true);

      expect(betaBtn!.disabled).toBe(false);
      expect(hasText(tree, "Cheer (7)")).toBe(true);

      // Even direct invocation of onPress on a pre-cheered card is a no-op
      (alphaBtn!.onPress as () => void)();
      expect(onCheer).not.toHaveBeenCalled();
    });

    it("locks button as 'Cheered ✓' after 1 successful cheer and blocks second tap", async () => {
      const onCheer = vi.fn().mockResolvedValue(undefined);
      const props = {
        items: feedItems,
        cheerCountsByFeedId: { "feed-alpha": 5, "feed-beta": 2 },
        onCheer
      };

      let tree = renderWithHarness(AnonymizedFeedScreen, props);
      const btn = findByLabel(tree, "Cheer for @iron_fox");
      (btn!.onPress as () => void)();
      // Immediate second call before re-render is blocked by cheeredRef
      (btn!.onPress as () => void)();
      await flushMicrotasks();

      tree = renderWithHarness(AnonymizedFeedScreen, props);
      const lockedBtn = findByLabel(tree, "Cheer for @iron_fox");
      expect(onCheer).toHaveBeenCalledTimes(1);
      expect(lockedBtn!.disabled).toBe(true);
      expect(hasText(tree, "Cheered ✓ (5)")).toBe(true);

      // Subsequent press after re-render remains blocked
      (lockedBtn!.onPress as () => void)();
      await flushMicrotasks();
      expect(onCheer).toHaveBeenCalledTimes(1);
    });

    it("keeps 'Cheered ✓' locked when onCheer rejects with DuplicateCheerError or Postgres 23505", async () => {
      const dupErr = Object.assign(new Error("Already cheered"), {
        name: "DuplicateCheerError"
      });
      const pgDupErr = Object.assign(new Error("duplicate key value"), {
        code: "23505"
      });
      const onCheer = vi
        .fn()
        .mockRejectedValueOnce(dupErr)
        .mockRejectedValueOnce(pgDupErr);
      const onError = vi.fn();

      const props = {
        items: feedItems,
        cheerCountsByFeedId: { "feed-alpha": 4, "feed-beta": 8 },
        onCheer,
        onError
      };

      let tree = renderWithHarness(AnonymizedFeedScreen, props);
      (findByLabel(tree, "Cheer for @iron_fox")!.onPress as () => void)();
      (findByLabel(tree, "Cheer for @swift_hawk")!.onPress as () => void)();
      await flushMicrotasks();

      tree = renderWithHarness(AnonymizedFeedScreen, props);
      expect(onError).toHaveBeenCalledWith(dupErr);
      expect(onError).toHaveBeenCalledWith(pgDupErr);
      expect(findByLabel(tree, "Cheer for @iron_fox")!.disabled).toBe(true);
      expect(findByLabel(tree, "Cheer for @swift_hawk")!.disabled).toBe(true);
      expect(hasText(tree, "Cheered ✓ (4)")).toBe(true);
      expect(hasText(tree, "Cheered ✓ (8)")).toBe(true);
    });

    it("rolls back optimistic 'Cheered ✓' state and surfaces onError when remote cheer fails (e.g. 401 Unauthorized)", async () => {
      const onCheer = vi.fn().mockResolvedValueOnce({
        success: false,
        mode: "live",
        error: "401 Unauthorized"
      });
      const onError = vi.fn();

      const props = {
        items: feedItems,
        cheerCountsByFeedId: { "feed-alpha": 2, "feed-beta": 1 },
        onCheer,
        onError
      };

      let tree = renderWithHarness(AnonymizedFeedScreen, props);
      (findByLabel(tree, "Cheer for @iron_fox")!.onPress as () => void)();
      await flushMicrotasks();

      tree = renderWithHarness(AnonymizedFeedScreen, props);
      const alphaBtn = findByLabel(tree, "Cheer for @iron_fox");
      expect(onError).toHaveBeenCalledTimes(1);
      expect(alphaBtn!.disabled).toBe(false);
      expect(hasText(tree, "Cheer (2)")).toBe(true);
      expect(hasText(tree, "Cheered ✓ (2)")).toBe(false);
    });
  });

  // ==========================================================================
  // 6. WalletConnect QR Matrix & LoginScreen WalletConnectQrModal integration
  // ==========================================================================
  describe("WalletConnect QR Matrix & LoginScreen WalletConnectQrModal", () => {
    const sampleWcUri =
      "wc:7f6e5d4c3b2a109876543210fedcba9876543210@2?relay-protocol=irn&symKey=0123456789abcdef0123456789abcdef";

    it("generateQrMatrix produces a deterministic valid square boolean module grid for a realistic WalletConnect URI", () => {
      const m1 = generateQrMatrix(sampleWcUri);
      const m2 = generateQrMatrix(sampleWcUri);

      expect(m1).toEqual(m2);
      expect(m1.version).toBeGreaterThanOrEqual(1);
      expect(m1.version).toBeLessThanOrEqual(12);
      expect(m1.size).toBe(m1.version * 4 + 17);
      expect(m1.modules).toHaveLength(m1.size);
      for (const row of m1.modules) {
        expect(row).toHaveLength(m1.size);
        for (const cell of row) {
          expect(typeof cell).toBe("boolean");
        }
      }
      // Top-left 7x7 finder pattern outer ring is dark
      expect(m1.modules[0]?.[0]).toBe(true);
      expect(m1.modules[0]?.[6]).toBe(true);
      expect(m1.modules[6]?.[0]).toBe(true);
    });

    it("LoginScreen opens WalletConnectQrModal with matrix & URI, copies URI, and triggers onCancelWalletConnect on close", async () => {
      const setStringAsync = vi.fn().mockResolvedValue(true);
      setClipboardAdapterForTesting({ setStringAsync });

      let resolveWcSignIn!: () => void;
      const onSignInWithWalletConnect = vi.fn(
        (onDisplayUri?: (uri: string) => void) => {
          onDisplayUri?.(sampleWcUri);
          return new Promise<void>((resolve) => {
            resolveWcSignIn = resolve;
          });
        }
      );
      const onCancelWalletConnect = vi.fn(() => {
        resolveWcSignIn();
      });

      const props = {
        onSignInWithGoogle: vi.fn(),
        onSignInWithWalletConnect,
        isWalletConnectConfigured: true,
        onCancelWalletConnect
      };

      let tree = renderWithHarness(LoginScreen, props);
      expect(findByTestId(tree, "wc-qr-modal")).toBeNull();

      // Trigger WalletConnect sign-in -> emits display_uri -> renders QR modal
      const wcBtn = findByTestId(tree, "login-walletconnect-button");
      expect(wcBtn).not.toBeNull();
      (wcBtn!.onPress as () => void)();
      await flushMicrotasks();

      tree = renderWithHarness(LoginScreen, props);
      expect(findByTestId(tree, "wc-qr-modal")).not.toBeNull();
      expect(findByTestId(tree, "wc-qr-matrix")).not.toBeNull();
      const uriTextNode = findByTestId(tree, "wc-pairing-uri-text");
      expect(uriTextNode).not.toBeNull();
      expect(uriTextNode!.children).toBe(sampleWcUri);
      expect(hasText(tree, sampleWcUri)).toBe(true);

      // Copy URI button copies exact pairing URI
      const copyBtn = findByTestId(tree, "wc-copy-uri-button");
      expect(copyBtn).not.toBeNull();
      (copyBtn!.onPress as () => void)();
      await flushMicrotasks();

      expect(setStringAsync).toHaveBeenCalledWith(sampleWcUri);

      // Close button cancels pairing and hides modal
      const closeBtn = findByTestId(tree, "wc-qr-close-button");
      expect(closeBtn).not.toBeNull();
      (closeBtn!.onPress as () => void)();
      await flushMicrotasks();

      expect(onCancelWalletConnect).toHaveBeenCalledTimes(1);
      tree = renderWithHarness(LoginScreen, props);
      expect(findByTestId(tree, "wc-qr-modal")).toBeNull();
    });
  });

  describe("Cross-device Zero-Knowledge E2EE Vault Restore & Per-Wallet Isolation", () => {
    class LocalTestBackend implements KeyValueStorageBackend {
      readonly items = new Map<string, string>();
      async getItem(key: string): Promise<string | null> {
        return this.items.get(key) ?? null;
      }
      async setItem(key: string, value: string): Promise<void> {
        this.items.set(key, value);
      }
      async removeItem(key: string): Promise<void> {
        this.items.delete(key);
      }
    }

    it("restores encrypted profile, active cycle, weight logs, and proof map on a clean device on sign-in while keeping wallets isolated", async () => {
      resetLocalFeedStore();
      resetAdaptiveStorage();

      // Device A: User signs in with Wallet A, completes onboarding, logs weight, signs proof, and pushes E2EE backup
      const deviceAKeyStore = new InMemoryKeyStore();
      const deviceABackend = new LocalTestBackend();
      const deviceAStorage = await initializeAdaptiveStorage(
        deviceAKeyStore,
        deviceABackend
      );

      const walletA = Wallet.createRandom();
      const walletB = Wallet.createRandom();
      const walletAAddr = walletA.address as Address;
      const walletBAddr = walletB.address as Address;

      const bioA: UserBiometrics = UserBiometricsSchema.parse({
        ...DEFAULT_BASELINE_BIOMETRICS,
        age: 27,
        weightKg: 66.0,
        targetWeightKg: 62.5
      });
      const cycleA = generate14DayPlan(bioA, 1_700_000_000_000);
      const logsA: WeightLogEntry[] = [
        {
          id: "wlog_a_1",
          timestampMs: 1_700_000_050_000,
          weightKg: 66.0,
          note: "Onboarding baseline"
        }
      ];
      const proofKey0 = makeDailyProofSignedKey(cycleA.id, 0);
      const proofMapA: Record<string, boolean> = { [proofKey0]: true };

      deviceAStorage.setWalletAddress(walletAAddr);
      await deviceAStorage.appendEphemeralFoodLog({
        dateKey: "2026-11-26",
        cycleId: cycleA.id,
        dayNumber: 1,
        entry: {
          id: "secret-meal",
          presetId: "chicken-rice",
          name: "Private Meal Should Stay Local",
          grams: 350,
          caloriesKcal: 610,
          proteinGrams: 42,
          carbsGrams: 74,
          fatGrams: 12,
          loggedAtMs: 1_700_000_120_000
        }
      });

      const pushed = await syncEncryptedVaultSnapshotToCloud(
        {
          walletAddress: walletAAddr,
          snapshot: {
            profile: bioA,
            activeCycle: cycleA,
            weightLogs: logsA,
            proofSignedMap: proofMapA,
            updatedAtMs: 1_700_000_200_000
          },
          signer: walletA
        },
        {
          getCachedE2eeVaultKey: (addr) =>
            deviceAStorage.getCachedE2eeVaultKey(addr),
          saveCachedE2eeVaultKey: (addr, k) =>
            deviceAStorage.saveCachedE2eeVaultKey(addr, k),
          saveE2eeSyncUpdatedAtMs: (ts) =>
            deviceAStorage.saveE2eeSyncUpdatedAtMs(ts)
        }
      );

      expect(pushed).not.toBeNull();
      expect(pushed!.record.ciphertext).not.toContain("Private Meal");
      expect(pushed!.record.ciphertext).not.toContain("Onboarding baseline");
      expect(pushed!.record.ciphertext).not.toContain("weightKg");

      // Device B: Fresh empty local enclave signs into Wallet A -> auto-restores E2EE backup
      resetAdaptiveStorage();
      const deviceBKeyStore = new InMemoryKeyStore();
      const deviceBBackend = new LocalTestBackend();
      await initializeAdaptiveStorage(deviceBKeyStore, deviceBBackend);

      const sessionA: AuthSessionMetadata = {
        authMethod: "walletconnect",
        accountId: `walletconnect:${walletAAddr.toLowerCase()}`,
        displayLabel: `WalletConnect (${walletAAddr.slice(0, 6)}...${walletAAddr.slice(-4)})`,
        walletAddress: walletAAddr,
        signedInAtMs: 1_700_001_000_000
      };

      const restoredA = await restoreOrHydrateScopedVaultOnSignIn({
        session: sessionA,
        walletAddress: walletAAddr,
        signer: walletA,
        dateKey: "2026-11-26"
      });

      expect(restoredA.restoredFromCloud).toBe(true);
      expect(restoredA.storedBio).toEqual(bioA);
      expect(restoredA.storedCycle?.id).toBe(cycleA.id);
      expect(restoredA.storedLogs).toEqual(logsA);
      expect(restoredA.proofSignedMap).toEqual(proofMapA);
      expect(
        restoredA.onboardingCompletedAccounts[sessionA.accountId.toLowerCase()]
      ).toBeGreaterThanOrEqual(1_700_000_200_000);
      // Ephemeral raw daily buffer was strictly excluded from cloud sync
      expect(restoredA.activeEphemeralBuffer).toBeNull();

      // Now switch on Device B to Wallet B -> clean empty vault, zero Wallet A data leaked
      const sessionB: AuthSessionMetadata = {
        authMethod: "walletconnect",
        accountId: `walletconnect:${walletBAddr.toLowerCase()}`,
        displayLabel: `WalletConnect (${walletBAddr.slice(0, 6)}...${walletBAddr.slice(-4)})`,
        walletAddress: walletBAddr,
        signedInAtMs: 1_700_002_000_000
      };
      const hydratedB = await restoreOrHydrateScopedVaultOnSignIn({
        session: sessionB,
        walletAddress: walletBAddr,
        signer: walletB,
        dateKey: "2026-11-26"
      });
      expect(hydratedB.restoredFromCloud).toBe(false);
      expect(hydratedB.storedBio).toBeNull();
      expect(hydratedB.storedCycle).toBeNull();
      expect(hydratedB.storedLogs).toEqual([]);
      expect(hydratedB.proofSignedMap).toEqual({});

      setActiveAdaptiveWalletAddress(null);
    });

    it("overwrites an older local vault (65 kg) on Device B when Supabase holds a newer snapshot (70 kg), does not stamp local sync on offline push, and surfaces personal_sign unlock errors", async () => {
      resetLocalFeedStore();
      resetAdaptiveStorage();

      const wallet = Wallet.createRandom();
      const walletAddr = wallet.address as Address;

      const olderBio65 = UserBiometricsSchema.parse({
        ...DEFAULT_BASELINE_BIOMETRICS,
        age: 26,
        weightKg: 65.0,
        targetWeightKg: 63.0
      });
      const olderCycle65 = generate14DayPlan(olderBio65, 1_700_000_000_000);
      const olderLogs65: WeightLogEntry[] = [
        {
          id: "wlog_65",
          timestampMs: 1_700_000_010_000,
          weightKg: 65.0,
          note: "Older Poco F6 baseline"
        }
      ];

      const newerBio70 = UserBiometricsSchema.parse({
        ...DEFAULT_BASELINE_BIOMETRICS,
        age: 26,
        weightKg: 70.0,
        targetWeightKg: 63.0
      });
      const newerCycle70 = generate14DayPlan(newerBio70, 1_700_000_500_000);
      const newerLogs70: WeightLogEntry[] = [
        ...olderLogs65,
        {
          id: "wlog_70",
          timestampMs: 1_700_000_510_000,
          weightKg: 70.0,
          note: "Updated on Web"
        }
      ];

      // Device B has an older local vault (65 kg) populated locally before cloud sync
      const deviceBKeyStore = new InMemoryKeyStore();
      const deviceBBackend = new LocalTestBackend();
      const deviceBStorage = await initializeAdaptiveStorage(
        deviceBKeyStore,
        deviceBBackend
      );
      setActiveAdaptiveWalletAddress(walletAddr);
      await deviceBStorage.saveUserBiometrics(olderBio65);
      await deviceBStorage.saveActivePlanCycle(olderCycle65);
      await deviceBStorage.replaceWeightLogs(olderLogs65);
      await deviceBStorage.saveE2eeSyncUpdatedAtMs(1_700_000_020_000);

      // Offline/local-fallback push must NOT overwrite E2EE_SYNC_UPDATED_AT_MS
      await syncEncryptedVaultSnapshotToCloud({
        walletAddress: walletAddr,
        snapshot: {
          profile: olderBio65,
          activeCycle: olderCycle65,
          weightLogs: olderLogs65,
          proofSignedMap: {},
          updatedAtMs: 1_900_000_000_000
        },
        signer: wallet
      });
      expect(await deviceBStorage.getE2eeSyncUpdatedAtMs()).toBe(1_700_000_020_000);

      // Simulate Device A (Web) pushing the newer 70 kg encrypted row to Supabase
      resetLocalFeedStore();
      const deviceABackend = new LocalTestBackend();
      const deviceAStorage = await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        deviceABackend
      );
      resetAdaptiveStorage();
      await initializeAdaptiveStorage(deviceBKeyStore, deviceBBackend);
      setActiveAdaptiveWalletAddress(walletAddr);

      await syncEncryptedVaultSnapshotToCloud(
        {
          walletAddress: walletAddr,
          snapshot: {
            profile: newerBio70,
            activeCycle: newerCycle70,
            weightLogs: newerLogs70,
            proofSignedMap: {},
            updatedAtMs: 1_700_000_600_000
          },
          signer: wallet
        },
        {
          getCachedE2eeVaultKey: (addr) =>
            deviceAStorage.getCachedE2eeVaultKey(addr),
          saveCachedE2eeVaultKey: (addr, k) =>
            deviceAStorage.saveCachedE2eeVaultKey(addr, k),
          saveE2eeSyncUpdatedAtMs: async () => undefined,
          pushEncryptedVaultBackup: async (input) => ({
            record: {
              wallet_address: input.walletAddress.toLowerCase() as Address,
              ciphertext: input.ciphertext,
              iv: input.iv,
              schema_version: input.schemaVersion ?? 1,
              updated_at: "2026-11-26T17:20:00.000Z"
            },
            mode: "live"
          })
        }
      );

      // Device B (clear local key cache to simulate separate device without cached key)
      const session: AuthSessionMetadata = {
        authMethod: "walletconnect",
        accountId: `walletconnect:${walletAddr.toLowerCase()}`,
        displayLabel: `WalletConnect (${walletAddr.slice(0, 6)}...${walletAddr.slice(-4)})`,
        walletAddress: walletAddr,
        signedInAtMs: 1_700_001_000_000
      };

      // If personal_sign is rejected on Device B, surface explicit unlock notice and preserve local 65 kg safely
      const rejectingSigner = {
        signMessage: vi.fn().mockRejectedValue(new Error("User rejected request"))
      } as unknown as Wallet;
      const rejectedRestore = await restoreOrHydrateScopedVaultOnSignIn(
        {
          session,
          walletAddress: walletAddr,
          signer: rejectingSigner,
          dateKey: "2026-11-26"
        },
        {
          getCachedE2eeVaultKey: async () => null,
          pullEncryptedVaultBackup: async () => ({
            wallet_address: walletAddr.toLowerCase() as Address,
            ciphertext: "opaque==",
            iv: "MTIzNDU2Nzg5MDEyMzQ1Ng==",
            schema_version: 1,
            updated_at: "2026-11-26T17:20:00.000Z"
          })
        }
      );
      expect(rejectedRestore.restoredFromCloud).toBe(false);
      expect(rejectedRestore.restoreError).toMatch(/vault unlock message/i);
      expect(rejectedRestore.storedBio?.weightKg).toBe(65.0);

      // With valid signer and newer cloud ciphertext, Device B converges to 70 kg
      const cloudPush = await syncEncryptedVaultSnapshotToCloud(
        {
          walletAddress: walletAddr,
          snapshot: {
            profile: newerBio70,
            activeCycle: newerCycle70,
            weightLogs: newerLogs70,
            proofSignedMap: {},
            updatedAtMs: Date.UTC(2026, 10, 26, 17, 25, 0)
          },
          signer: wallet
        },
        {
          saveE2eeSyncUpdatedAtMs: async () => undefined
        }
      );
      const converged = await restoreOrHydrateScopedVaultOnSignIn(
        {
          session,
          walletAddress: walletAddr,
          signer: wallet,
          dateKey: "2026-11-26"
        },
        {
          pullEncryptedVaultBackup: async () => ({
            ...cloudPush!.record,
            updated_at: "2026-11-26T17:25:00.000Z"
          })
        }
      );
      expect(converged.restoredFromCloud).toBe(true);
      expect(converged.restoreError).toBeNull();
      expect(converged.storedBio?.weightKg).toBe(70.0);
      expect(converged.storedLogs.map((l) => l.weightKg)).toEqual([65.0, 70.0]);

      setActiveAdaptiveWalletAddress(null);
    });

    it("auto-evicts stale cached E2EE key on invalid ghash tag and re-prompts signer.signMessage to restore cleanly", async () => {
      resetLocalFeedStore();
      resetAdaptiveStorage();

      const wallet = Wallet.createRandom();
      const walletAddr = wallet.address as Address;

      const bio70 = UserBiometricsSchema.parse({
        ...DEFAULT_BASELINE_BIOMETRICS,
        age: 28,
        weightKg: 70.0,
        targetWeightKg: 66.0
      });
      const cycle70 = generate14DayPlan(bio70, 1_700_000_000_000);
      const logs70: WeightLogEntry[] = [
        {
          id: "w_stale_recovery",
          timestampMs: 1_700_000_020_000,
          weightKg: 70.0,
          note: "From mobile"
        }
      ];

      // Device A (Poco F6) pushes backup derived from canonical signer signature
      const deviceABackend = new LocalTestBackend();
      const deviceAStorage = await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        deviceABackend
      );
      const pushed = await syncEncryptedVaultSnapshotToCloud(
        {
          walletAddress: walletAddr,
          snapshot: {
            profile: bio70,
            activeCycle: cycle70,
            weightLogs: logs70,
            proofSignedMap: {},
            updatedAtMs: Date.UTC(2026, 10, 26, 17, 50, 0)
          },
          signer: wallet
        },
        {
          getCachedE2eeVaultKey: (a) => deviceAStorage.getCachedE2eeVaultKey(a),
          saveCachedE2eeVaultKey: (a, k) =>
            deviceAStorage.saveCachedE2eeVaultKey(a, k),
          saveE2eeSyncUpdatedAtMs: async () => undefined
        }
      );
      expect(pushed).not.toBeNull();

      // Device B (Browser) has a corrupted/stale cached E2EE key from an earlier session
      resetAdaptiveStorage();
      const deviceBStorage = await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        new LocalTestBackend()
      );
      const staleWrongKey =
        "0x9999999999999999999999999999999999999999999999999999999999999999" as const;
      await deviceBStorage.saveCachedE2eeVaultKey(walletAddr, staleWrongKey);

      const signMessageSpy = vi.spyOn(wallet, "signMessage");
      const session: AuthSessionMetadata = {
        authMethod: "walletconnect",
        accountId: `walletconnect:${walletAddr.toLowerCase()}`,
        displayLabel: `WalletConnect (${walletAddr.slice(0, 6)}...${walletAddr.slice(-4)})`,
        walletAddress: walletAddr,
        signedInAtMs: 1_700_001_000_000
      };

      const recovered = await restoreOrHydrateScopedVaultOnSignIn(
        {
          session,
          walletAddress: walletAddr,
          signer: wallet,
          dateKey: "2026-11-26"
        },
        {
          pullEncryptedVaultBackup: async () => ({
            ...pushed!.record,
            updated_at: "2026-11-26T17:50:00.000Z"
          })
        }
      );

      expect(signMessageSpy).toHaveBeenCalledTimes(1);
      expect(recovered.restoredFromCloud).toBe(true);
      expect(recovered.restoreError).toBeNull();
      expect(recovered.storedBio?.weightKg).toBe(70.0);
      expect(recovered.storedLogs.map((l) => l.weightKg)).toEqual([70.0]);

      // Cached key on Device B must now be replaced by the canonical key (not the stale one)
      const updatedCachedKey =
        await deviceBStorage.getCachedE2eeVaultKey(walletAddr);
      expect(updatedCachedKey).not.toBeNull();
      expect(updatedCachedKey).not.toBe(staleWrongKey);

      setActiveAdaptiveWalletAddress(null);
    });

    it("does not derive external WalletConnect E2EE keys from device-local embedded wallets across Android -> Web sign-in and exposes Retry Unlock on ErrorNoticeModal", async () => {
      expect(isEmbeddedAuthMethod("google")).toBe(true);
      expect(isEmbeddedAuthMethod("local")).toBe(true);
      expect(isEmbeddedAuthMethod("walletconnect")).toBe(false);
      expect(isEmbeddedAuthMethod("metamask")).toBe(false);

      resetLocalFeedStore();
      resetAdaptiveStorage();

      const androidDeviceWallet = Wallet.createRandom();
      const webDeviceWallet = Wallet.createRandom();
      const wcWallet = Wallet.createRandom();
      const wcAddress = wcWallet.address as Address;

      const bio = UserBiometricsSchema.parse({
        ...DEFAULT_BASELINE_BIOMETRICS,
        age: 30,
        weightKg: 70.0
      });
      const cycle = generate14DayPlan(bio, 1_700_000_000_000);
      const logs: WeightLogEntry[] = [
        {
          id: "w_wc_sync",
          timestampMs: 1_700_000_020_000,
          weightKg: 70.0,
          note: "Synced from Poco F6"
        }
      ];

      // Android pushes with its WalletConnect signer (even if device-local key is present, it must prompt signer)
      await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        new LocalTestBackend()
      );
      const androidSignSpy = vi.spyOn(wcWallet, "signMessage");
      const pushed = await syncEncryptedVaultSnapshotToCloud(
        {
          walletAddress: wcAddress,
          snapshot: {
            profile: bio,
            activeCycle: cycle,
            weightLogs: logs,
            proofSignedMap: {},
            updatedAtMs: Date.UTC(2026, 10, 26, 18, 0, 0)
          },
          embeddedPrivateKey: androidDeviceWallet.privateKey,
          signer: wcWallet
        },
        {
          saveE2eeSyncUpdatedAtMs: async () => undefined
        }
      );
      expect(androidSignSpy).toHaveBeenCalledTimes(1);
      expect(pushed).not.toBeNull();

      // Web signs in cleanly with a different device-local wallet -> must prompt signer and restore 70 kg
      resetAdaptiveStorage();
      await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        new LocalTestBackend()
      );
      androidSignSpy.mockClear();

      const session: AuthSessionMetadata = {
        authMethod: "walletconnect",
        accountId: wcAddress,
        displayLabel: `WalletConnect (${wcAddress.slice(0, 6)}...${wcAddress.slice(-4)})`,
        walletAddress: wcAddress,
        signedInAtMs: 1_700_001_000_000
      };
      const restored = await restoreOrHydrateScopedVaultOnSignIn(
        {
          session,
          walletAddress: wcAddress,
          embeddedPrivateKey: webDeviceWallet.privateKey,
          signer: wcWallet,
          dateKey: "2026-11-26"
        },
        {
          pullEncryptedVaultBackup: async () => ({
            ...pushed!.record,
            updated_at: "2026-11-26T18:00:00.000Z"
          })
        }
      );

      expect(androidSignSpy).toHaveBeenCalledTimes(1);
      expect(restored.restoredFromCloud).toBe(true);
      expect(restored.restoreError).toBeNull();
      expect(restored.storedBio?.weightKg).toBe(70.0);

      // Verify ErrorNoticeModal renders optional Retry Unlock action and invokes handler
      const onRetryAction = vi.fn();
      const onDismiss = vi.fn();
      const tree = renderWithHarness(ErrorNoticeModal, {
        visible: true,
        notice: {
          title: "Cross-Device Vault Unlock Required",
          message:
            "Sign the DeHealth vault unlock message in your connected wallet.",
          isInsufficientGas: false,
          walletAddress: wcAddress
        },
        onDismiss,
        onRetryAction,
        retryActionLabel: "Retry Unlock"
      });
      const retryBtn = findElement(
        tree,
        (p) => p.accessibilityLabel === "Retry Unlock"
      );
      expect(retryBtn).not.toBeNull();
      (retryBtn!.onPress as () => void)();
      expect(onRetryAction).toHaveBeenCalledTimes(1);

      setActiveAdaptiveWalletAddress(null);
    });

    it("renders Unlocking Cross-Device Vault instead of OnboardingWizardScreen while awaiting pending remote vault unlock, then routes cleanly on resolution", async () => {
      resetLocalFeedStore();
      resetAdaptiveStorage();

      const wcWallet = Wallet.createRandom();
      const wcAddress = wcWallet.address as Address;
      const session: AuthSessionMetadata = {
        authMethod: "walletconnect",
        accountId: wcAddress,
        displayLabel: `WalletConnect (${wcAddress.slice(0, 6)}...${wcAddress.slice(-4)})`,
        walletAddress: wcAddress,
        signedInAtMs: 1_700_005_000_000
      };

      const bio = UserBiometricsSchema.parse({
        ...DEFAULT_BASELINE_BIOMETRICS,
        age: 29,
        weightKg: 70.0
      });
      const cycle = generate14DayPlan(bio, 1_700_000_000_000);

      await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        new LocalTestBackend()
      );
      const pushed = await syncEncryptedVaultSnapshotToCloud(
        {
          walletAddress: wcAddress,
          snapshot: {
            profile: bio,
            activeCycle: cycle,
            weightLogs: [],
            proofSignedMap: {},
            updatedAtMs: Date.UTC(2026, 10, 27, 0, 30, 0)
          },
          signer: wcWallet
        },
        {
          saveE2eeSyncUpdatedAtMs: async () => undefined
        }
      );

      // Fresh clean Device B (localProfile === null) with pending WalletConnect signMessage
      resetAdaptiveStorage();
      await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        new LocalTestBackend()
      );

      let resolveRemotePull!: (value: typeof pushed extends infer R ? (R extends { record: infer Rec } ? Rec : never) | null : null) => void;
      const pendingPullPromise = new Promise<NonNullable<typeof pushed>["record"] | null>(
        (resolve) => {
          resolveRemotePull = resolve;
        }
      );

      let isUnlockingRemoteVault = false;
      const unlockingHistory: boolean[] = [];

      const unlockTask = restoreOrHydrateScopedVaultOnSignIn(
        {
          session,
          walletAddress: wcAddress,
          signer: wcWallet,
          dateKey: "2026-11-27"
        },
        {
          pullEncryptedVaultBackup: async () => pendingPullPromise,
          onUnlockingStateChange: (unlocking) => {
            isUnlockingRemoteVault = unlocking;
            unlockingHistory.push(unlocking);
          }
        }
      );

      // Wait one microtask so onUnlockingStateChange(true) has fired while remote backup check is pending
      await Promise.resolve();
      expect(isUnlockingRemoteVault).toBe(true);

      // Route mode MUST be "unlocking-vault" (NOT "onboarding") while localProfile is null & unlock is pending
      const pendingRoute = resolveAuthenticatedRouteMode({
        authSession: session,
        hasCompletedOnboarding: false,
        hasStoredBio: false,
        isUnlockingRemoteVault
      });
      expect(pendingRoute).toBe("unlocking-vault");

      // Render VaultUnlockPendingView and verify UI text + "Open Wallet App" & "Retry Unlock" controls
      const onOpenWalletApp = vi.fn();
      const onRetryUnlock = vi.fn();
      const pendingTree = renderWithHarness(VaultUnlockPendingView, {
        walletAddress: wcAddress,
        onOpenWalletApp,
        onRetryUnlock
      });
      expect(hasText(pendingTree, "Unlocking Cross-Device Vault")).toBe(true);
      expect(hasText(pendingTree, "Open Wallet App")).toBe(true);
      expect(hasText(pendingTree, "Retry Unlock")).toBe(true);
      expect(hasText(pendingTree, "Health Profile Setup")).toBe(false);

      const openBtn = findElement(
        pendingTree,
        (p) => p.accessibilityLabel === "Open Wallet App"
      );
      const retryBtn = findElement(
        pendingTree,
        (p) => p.accessibilityLabel === "Retry Unlock"
      );
      expect(openBtn).not.toBeNull();
      expect(retryBtn).not.toBeNull();
      (openBtn!.onPress as () => void)();
      (retryBtn!.onPress as () => void)();
      expect(onOpenWalletApp).toHaveBeenCalledTimes(1);
      expect(onRetryUnlock).toHaveBeenCalledTimes(1);

      // Now resolve the pending remote backup -> restores vault & transitions straight to "app" (skipping Onboarding)
      resolveRemotePull({
        ...pushed!.record,
        updated_at: "2026-11-27T00:30:00.000Z"
      });
      const restored = await unlockTask;
      expect(unlockingHistory).toEqual([true, false]);
      expect(isUnlockingRemoteVault).toBe(false);
      expect(restored.restoredFromCloud).toBe(true);
      expect(
        resolveAuthenticatedRouteMode({
          authSession: session,
          hasCompletedOnboarding: true,
          hasStoredBio: Boolean(restored.storedBio),
          isUnlockingRemoteVault
        })
      ).toBe("app");

      // When no remote backup exists on a brand new account, resolves unlocking=false and routes to "onboarding"
      resetAdaptiveStorage();
      await initializeAdaptiveStorage(
        new InMemoryKeyStore(),
        new LocalTestBackend()
      );
      const freshNoBackup = await restoreOrHydrateScopedVaultOnSignIn(
        {
          session,
          walletAddress: wcAddress,
          signer: wcWallet,
          dateKey: "2026-11-27"
        },
        {
          pullEncryptedVaultBackup: async () => null,
          onUnlockingStateChange: (unlocking) => {
            isUnlockingRemoteVault = unlocking;
          }
        }
      );
      expect(isUnlockingRemoteVault).toBe(false);
      expect(freshNoBackup.storedBio).toBeNull();
      expect(
        resolveAuthenticatedRouteMode({
          authSession: session,
          hasCompletedOnboarding: false,
          hasStoredBio: Boolean(freshNoBackup.storedBio),
          isUnlockingRemoteVault
        })
      ).toBe("onboarding");

      setActiveAdaptiveWalletAddress(null);
    });

    it("invokes onBackToSignIn / onSignOut from Back to Sign In buttons on VaultUnlockPendingView and OnboardingWizardScreen", () => {
      const onBackToSignIn = vi.fn();
      const unlockTree = renderWithHarness(VaultUnlockPendingView, {
        walletAddress: Wallet.createRandom().address as Address,
        onOpenWalletApp: vi.fn(),
        onRetryUnlock: vi.fn(),
        onBackToSignIn
      });
      const unlockBackBtn = findByTestId(
        unlockTree,
        "unlock-back-to-signin-button"
      );
      expect(unlockBackBtn).not.toBeNull();
      (unlockBackBtn!.onPress as () => void)();
      expect(onBackToSignIn).toHaveBeenCalledTimes(1);

      resetHarness();
      const onSignOut = vi.fn();
      const onboardingTree = renderWithHarness(OnboardingWizardScreen, {
        onOnboardingComplete: vi.fn(),
        onSignOut
      });
      const onboardingBackBtn = findByTestId(
        onboardingTree,
        "onboarding-back-to-signin-button"
      );
      expect(onboardingBackBtn).not.toBeNull();
      (onboardingBackBtn!.onPress as () => void)();
      expect(onSignOut).toHaveBeenCalledTimes(1);
    });

    it("validates 6-digit PIN & confirmation match in GooglePinRecoveryModal create/unlock modes and invokes onSignOut", () => {
      const onSubmitCreate = vi.fn();
      const onSignOutCreate = vi.fn();
      const createProps = {
        visible: true,
        mode: "create" as const,
        googleDisplayLabel: "alice@example.com",
        onSubmitPin: onSubmitCreate,
        onSignOut: onSignOutCreate
      };

      let tree = renderWithHarness(GooglePinRecoveryModal, createProps);

      // Invalid short PIN shows error and blocks submit
      const pinInput = findByTestId(tree, "google-pin-input");
      expect(pinInput).not.toBeNull();
      (pinInput!.onChangeText as (v: string) => void)("123");
      tree = renderWithHarness(GooglePinRecoveryModal, createProps);
      const submitBtn1 = findByTestId(tree, "google-pin-submit-button");
      (submitBtn1!.onPress as () => void)();
      tree = renderWithHarness(GooglePinRecoveryModal, createProps);
      expect(findByTestId(tree, "google-pin-error")).not.toBeNull();
      expect(hasText(tree, "Recovery PIN must be exactly 6 digits.")).toBe(
        true
      );
      expect(onSubmitCreate).not.toHaveBeenCalled();

      // Mismatched confirmation PIN shows error and blocks submit
      (findByTestId(tree, "google-pin-input")!.onChangeText as (
        v: string
      ) => void)("654321");
      tree = renderWithHarness(GooglePinRecoveryModal, createProps);
      (findByTestId(tree, "google-pin-confirm-input")!.onChangeText as (
        v: string
      ) => void)("654320");
      tree = renderWithHarness(GooglePinRecoveryModal, createProps);
      (findByTestId(tree, "google-pin-submit-button")!.onPress as () => void)();
      tree = renderWithHarness(GooglePinRecoveryModal, createProps);
      expect(hasText(tree, "Recovery PIN entries do not match.")).toBe(true);
      expect(onSubmitCreate).not.toHaveBeenCalled();

      // Matching 6-digit PIN submits cleanly
      (findByTestId(tree, "google-pin-confirm-input")!.onChangeText as (
        v: string
      ) => void)("654321");
      tree = renderWithHarness(GooglePinRecoveryModal, createProps);
      (findByTestId(tree, "google-pin-submit-button")!.onPress as () => void)();
      expect(onSubmitCreate).toHaveBeenCalledWith("654321");

      (findByTestId(tree, "google-pin-back-to-signin-button")!
        .onPress as () => void)();
      expect(onSignOutCreate).toHaveBeenCalledTimes(1);

      // Unlock mode: renders external errorMessage banner, submits 6-digit PIN, and invokes onSignOut
      resetHarness();
      const onSubmitUnlock = vi.fn();
      const onSignOutUnlock = vi.fn();
      const unlockProps = {
        visible: true,
        mode: "unlock" as const,
        googleDisplayLabel: "alice@example.com",
        walletAddress: Wallet.createRandom().address as Address,
        errorMessage: "Incorrect Recovery PIN. Please try again.",
        onSubmitPin: onSubmitUnlock,
        onSignOut: onSignOutUnlock
      };

      tree = renderWithHarness(GooglePinRecoveryModal, unlockProps);
      expect(findByTestId(tree, "google-pin-error")).not.toBeNull();
      expect(
        hasText(tree, "Incorrect Recovery PIN. Please try again.")
      ).toBe(true);
      expect(findByTestId(tree, "google-pin-confirm-input")).toBeNull();

      (findByTestId(tree, "google-pin-input")!.onChangeText as (
        v: string
      ) => void)("654321");
      tree = renderWithHarness(GooglePinRecoveryModal, unlockProps);
      (findByTestId(tree, "google-pin-submit-button")!.onPress as () => void)();
      expect(onSubmitUnlock).toHaveBeenCalledWith("654321");

      (findByTestId(tree, "google-pin-back-to-signin-button")!
        .onPress as () => void)();
      expect(onSignOutUnlock).toHaveBeenCalledTimes(1);
    });

    it("recovers original Google embedded wallet and auto-restores 70 kg E2EE health vault on Device B via 6-digit PIN", async () => {
      resetLocalFeedStore();
      resetAdaptiveStorage();
      resetAuthSessionStorage();
      resetWalletStorageForTesting();

      const googleUserId = "google-recovery-user-01";
      const recoveryPin = "654321";

      // Device A: create embedded wallet, push PIN-encrypted wallet backup, and push 70 kg E2EE health vault
      const deviceAWallet = Wallet.createRandom();
      const deviceAAddress = deviceAWallet.address as Address;

      const deviceAKeyStore = new InMemoryKeyStore();
      const deviceABackend = new LocalTestBackend();
      const deviceAStorage = await initializeAdaptiveStorage(
        deviceAKeyStore,
        deviceABackend
      );
      setActiveAdaptiveWalletAddress(deviceAAddress);

      const bio70Kg: UserBiometrics = {
        ...DEFAULT_BASELINE_BIOMETRICS,
        weightKg: 70
      };
      const cycleA = generate14DayPlan(bio70Kg, 1_700_000_000_000);
      await deviceAStorage.saveUserBiometrics(bio70Kg);
      await deviceAStorage.saveActivePlanCycle(cycleA);

      const pinBundle = await encryptEmbeddedWalletWithPin({
        privateKey: deviceAWallet.privateKey,
        googleUserId,
        pin: recoveryPin
      });
      await pushGoogleEmbeddedWalletBackup({
        googleUserId,
        walletAddress: pinBundle.walletAddress,
        encryptedPrivateKey: pinBundle.encryptedPrivateKey,
        iv: pinBundle.iv,
        schemaVersion: pinBundle.schemaVersion
      });

      const pushedVault = await syncEncryptedVaultSnapshotToCloud(
        {
          walletAddress: deviceAAddress,
          snapshot: {
            profile: bio70Kg,
            activeCycle: cycleA,
            weightLogs: [],
            proofSignedMap: {},
            updatedAtMs: Date.UTC(2026, 10, 27, 0, 30, 0)
          },
          embeddedPrivateKey: deviceAWallet.privateKey
        },
        { pushEncryptedVaultBackup }
      );
      expect(pushedVault).not.toBeNull();

      // Device B: fresh local storage and a different fresh local wallet
      resetAdaptiveStorage();
      resetAuthSessionStorage();
      resetWalletStorageForTesting();

      const deviceBKeyStore = new InMemoryKeyStore();
      const deviceBBackend = new LocalTestBackend();
      await initializeAdaptiveStorage(deviceBKeyStore, deviceBBackend);
      await initializeAuthSessionStorage(deviceBKeyStore, deviceBBackend);

      const deviceBWallet = Wallet.createRandom();
      const deviceBSession: AuthSessionMetadata = {
        authMethod: "google",
        accountId: googleUserId,
        walletAddress: deviceBWallet.address as Address,
        displayLabel: "alice@example.com",
        signedInAtMs: 1_700_000_100_000
      };

      const resolution = await resolveGooglePinActionOnSignIn(
        {
          session: deviceBSession,
          walletAddress: deviceBWallet.address as Address
        },
        { pullGoogleEmbeddedWalletBackup }
      );
      expect(resolution.mode).toBe("unlock");
      expect(resolution.remoteBackup).not.toBeNull();
      expect(resolution.remoteBackup!.wallet_address).toBe(
        deviceAAddress.toLowerCase()
      );

      const unlocked = await completeGooglePinUnlockAndRestore(
        {
          session: deviceBSession,
          pin: recoveryPin,
          remoteBackup: resolution.remoteBackup!,
          keyStore: deviceBKeyStore
        },
        { pullEncryptedVaultBackup }
      );

      expect(unlocked.restoredWallet.address.toLowerCase()).toBe(
        deviceAAddress.toLowerCase()
      );
      const persistedWallet = await getStoredWallet(deviceBKeyStore, googleUserId);
      expect(persistedWallet?.address.toLowerCase()).toBe(
        deviceAAddress.toLowerCase()
      );

      expect(unlocked.updatedSession.walletAddress.toLowerCase()).toBe(
        deviceAAddress.toLowerCase()
      );
      const persistedSession = await getPersistedAuthSession();
      expect(persistedSession?.walletAddress.toLowerCase()).toBe(
        deviceAAddress.toLowerCase()
      );

      expect(unlocked.scopedVault.restoredFromCloud).toBe(true);
      expect(unlocked.scopedVault.storedBio?.weightKg).toBe(70);

      const routeMode = resolveAuthenticatedRouteMode({
        authSession: unlocked.updatedSession,
        hasCompletedOnboarding: Boolean(
          unlocked.scopedVault.storedCycle && unlocked.scopedVault.storedBio
        ),
        hasStoredBio: Boolean(unlocked.scopedVault.storedBio),
        isUnlockingRemoteVault: false
      });
      expect(routeMode).toBe("app");

      setActiveAdaptiveWalletAddress(null);
      resetAuthSessionStorage();
      resetWalletStorageForTesting();
    });
  });

  // ==========================================================================
  // 8. CHK-05 External Wallet Step Status, Cancel Escape & Recovery + SOC-01 Opt-In Share & Delete Own Post
  // ==========================================================================
  describe("CHK-05 external wallet signing recovery & SOC-01 opt-in feed sharing / own-post deletion", () => {
    const sampleAddress =
      "0x6D84b0C711112222333344445555666677778888" as Address;
    const sampleProfile = {
      age: 28,
      gender: "non-binary",
      bodyFatPct: 18,
      muscleMassKg: 35
    };

    it("surfaces external wallet step prompts with Cancel escape (no infinite loop) and succeeds on retry (CHK-05)", async () => {
      const backingWallet = Wallet.createRandom();
      const walletAddr = backingWallet.address as Address;
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, 1_700_000_000_000);
      const readyPlan = {
        ...cycle.dailyPlans[0]!,
        loggedCaloriesKcal: 450,
        loggedProteinGrams: 35
      };

      let shouldStallFirst = true;
      const eip1193Provider: Eip1193Provider = {
        request: vi.fn(async ({ method, params }) => {
          if (shouldStallFirst) {
            return new Promise<never>(() => undefined);
          }
          if (method === "eth_signTypedData_v4") {
            const parsed = JSON.parse(params?.[1] as string) as {
              readonly domain: Record<string, unknown>;
              readonly types: Record<string, Array<{ name: string; type: string }>>;
              readonly message: Record<string, unknown>;
            };
            const typesWithoutDomain = { ...parsed.types };
            delete typesWithoutDomain.EIP712Domain;
            return backingWallet.signTypedData(
              parsed.domain,
              typesWithoutDomain,
              parsed.message
            );
          }
          throw new Error(`Unexpected RPC method ${method}`);
        })
      };
      const externalSigner = createEip1193Signer(walletAddr, eip1193Provider);
      const onOpenExternalWalletApp = vi.fn();
      let resolveDispatch!: () => void;
      const onDispatchSignedClaim = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveDispatch = resolve;
          })
      );

      const props = {
        userAddress: walletAddr,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 2,
        currentNonce: 0n,
        signer: externalSigner,
        isExternalWallet: true,
        onOpenExternalWalletApp,
        onCancelExternalSigning: () => cancelActiveExternalWalletRpc(),
        userProfile: sampleProfile,
        dailyPlan: readyPlan,
        cycleId: cycle.id,
        vaultSecretHex: ("0x" + "11".repeat(32)) as Bytes32,
        initialStepCount: 0,
        initialStepSource: "manual-fallback" as const,
        initialPedometerAvailable: false,
        onDispatchSignedClaim
      };

      resetHarness();
      let tree = renderWithHarness(MicroCheckInScreen, props);
      const signBtn = findByTestId(tree, "checkin-sign-proof-btn");
      expect(signBtn).not.toBeNull();

      // Start signing -> enters step 2 external wallet wait with Open Wallet & Cancel buttons
      (signBtn!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(hasText(tree, "2/3 Waiting for EIP-712 signature in wallet...")).toBe(true);
      expect(hasText(tree, "Waiting for Wallet Approval...")).toBe(true);

      const openWalletBtn = findByTestId(tree, "checkin-open-wallet-btn");
      expect(openWalletBtn).not.toBeNull();
      (openWalletBtn!.onPress as () => void)();
      expect(onOpenExternalWalletApp).toHaveBeenCalledTimes(1);

      // Cancel escapes cleanly out of loading state (no infinite spinner)
      const cancelBtn = findByTestId(tree, "checkin-cancel-signing-btn");
      expect(cancelBtn).not.toBeNull();
      (cancelBtn!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "checkin-cancel-signing-btn")).toBeNull();
      expect(hasText(tree, "Wallet approval cancelled")).toBe(true);
      expect(onDispatchSignedClaim).not.toHaveBeenCalled();

      // Retry advances to step 3 ("Waiting for transaction approval in wallet...") and completes on approval
      shouldStallFirst = false;
      const retryBtn = findByTestId(tree, "checkin-sign-proof-btn");
      expect(retryBtn).not.toBeNull();
      (retryBtn!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(
        hasText(tree, "3/3 Waiting for transaction approval in wallet...")
      ).toBe(true);
      resolveDispatch();
      await flushMicrotasks();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(onDispatchSignedClaim).toHaveBeenCalledTimes(1);
      expect(hasText(tree, "Daily Proof Signed & Claimed ✓")).toBe(true);
    });

    it("surfaces live relay-publish vs wallet-approval feedback on MicroCheckInScreen and re-opens wallet with session-aware URI without duplicate RPCs (CHK-05 Android)", async () => {
      const backingWallet = Wallet.createRandom();
      const walletAddr = backingWallet.address as Address;
      const cycle = generate14DayPlan(
        DEFAULT_BASELINE_BIOMETRICS,
        1_700_000_000_000
      );
      const readyPlan = {
        ...cycle.dailyPlans[0]!,
        loggedCaloriesKcal: 480,
        loggedProteinGrams: 36
      };

      const openedUrls: string[] = [];
      setPlatformOsForTesting("android");
      setCanOpenUrlForTesting(async () => true);
      setDeepLinkOpenerForTesting(async (url) => {
        openedUrls.push(url);
      });
      setWalletForegroundDelayMsForTesting(0);

      const relayerListeners = new Map<string, Set<(payload: unknown) => void>>();
      const emitRelayerEvent = (event: string, payload: unknown): void => {
        for (const fn of Array.from(relayerListeners.get(event) ?? [])) {
          fn(payload);
        }
      };

      let resolveSignTypedData!: (sig: string) => void;
      let capturedTypedJson = "";
      let resolveSendTx!: (txHash: string) => void;

      const wcProvider: UniversalProviderLike = {
        session: {
          topic: "topic-checkin-android-1",
          expiry: Math.floor(Date.now() / 1000) + 3600,
          peer: {
            metadata: {
              name: "Bitget Wallet",
              redirect: { native: "bitget" }
            }
          },
          namespaces: {
            eip155: {
              accounts: [`eip155:421614:${walletAddr}`],
              chains: ["eip155:421614"],
              methods: [
                "personal_sign",
                "eth_signTypedData_v4",
                "eth_sendTransaction"
              ]
            }
          }
        },
        client: {
          core: {
            relayer: {
              connected: true,
              events: {
                on: (event, listener) => {
                  const set = relayerListeners.get(event) ?? new Set();
                  set.add(listener);
                  relayerListeners.set(event, set);
                },
                off: (event, listener) => {
                  relayerListeners.get(event)?.delete(listener);
                }
              }
            }
          }
        },
        on: vi.fn(),
        connect: vi.fn().mockResolvedValue(undefined),
        request: vi.fn(async ({ method, params }) => {
          if (method === "eth_signTypedData_v4") {
            capturedTypedJson = (params as unknown[])?.[1] as string;
            return new Promise<string>((resolve) => {
              resolveSignTypedData = resolve;
            });
          }
          if (method === "eth_sendTransaction") {
            return new Promise<string>((resolve) => {
              resolveSendTx = resolve;
            });
          }
          throw new Error(`Unexpected RPC ${method}`);
        })
      };

      const wrappedProvider = wrapUniversalProviderAsEip1193(wcProvider);
      const externalSigner = createEip1193Signer(walletAddr, wrappedProvider);

      const onDispatchSignedClaim = vi.fn(async () => {
        await externalSigner.sendTransaction({
          to: TEST_GATE_ADDRESS,
          data: "0x1234"
        });
      });

      const props = {
        userAddress: walletAddr,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: externalSigner,
        isExternalWallet: true,
        onOpenExternalWalletApp: () => {
          void openConnectedExternalWalletApp(wcProvider, "android");
        },
        onCancelExternalSigning: () => cancelActiveExternalWalletRpc(),
        userProfile: sampleProfile,
        dailyPlan: readyPlan,
        cycleId: cycle.id,
        vaultSecretHex: ("0x" + "33".repeat(32)) as Bytes32,
        initialStepCount: 0,
        initialStepSource: "manual-fallback" as const,
        initialPedometerAvailable: false,
        onDispatchSignedClaim
      };

      try {
        resetHarness();
        let tree = renderWithHarness(MicroCheckInScreen, props);
        const signBtn = findByTestId(tree, "checkin-sign-proof-btn");
        expect(signBtn).not.toBeNull();

        // Step 2 starts -> Sending EIP-712 request to relay (not yet delivered, no premature app switch)
        (signBtn!.onPress as () => void)();
        await flushMicrotasks();
        tree = renderWithHarness(MicroCheckInScreen, props);
        expect(hasText(tree, "2/3 Sending EIP-712 request to relay...")).toBe(
          true
        );
        expect(openedUrls).toEqual([]);

        // Relay confirms publish -> foregrounds Bitget Wallet with sessionTopic & updates live status
        emitRelayerEvent("relayer_publish", {
          method: "irn_publish",
          params: { topic: "topic-checkin-android-1" }
        });
        await flushMicrotasks();
        tree = renderWithHarness(MicroCheckInScreen, props);
        expect(openedUrls).toEqual([
          "bitget://wc?sessionTopic=topic-checkin-android-1"
        ]);
        expect(
          hasText(
            tree,
            "2/3 Request delivered — approve in Bitget Wallet (bitget://wc)..."
          )
        ).toBe(true);

        // Manual "Open Wallet App" button re-opens session-aware URL without re-sending duplicate RPC
        expect(wcProvider.request).toHaveBeenCalledTimes(1);
        const openWalletBtn = findByTestId(tree, "checkin-open-wallet-btn");
        expect(openWalletBtn).not.toBeNull();
        (openWalletBtn!.onPress as () => void)();
        await flushMicrotasks();
        expect(wcProvider.request).toHaveBeenCalledTimes(1);
        expect(openedUrls).toEqual([
          "bitget://wc?sessionTopic=topic-checkin-android-1",
          "bitget://wc?sessionTopic=topic-checkin-android-1"
        ]);

        // Wallet signs EIP-712 -> Step 3 starts sending transaction request to relay
        const parsed = JSON.parse(capturedTypedJson) as {
          readonly domain: Record<string, unknown>;
          readonly types: Record<string, Array<{ name: string; type: string }>>;
          readonly message: Record<string, unknown>;
        };
        const typesWithoutDomain = { ...parsed.types };
        delete typesWithoutDomain.EIP712Domain;
        const validSig = await backingWallet.signTypedData(
          parsed.domain,
          typesWithoutDomain,
          parsed.message
        );
        resolveSignTypedData(validSig);
        await flushMicrotasks();
        tree = renderWithHarness(MicroCheckInScreen, props);
        expect(
          hasText(tree, "3/3 Sending transaction request to relay...")
        ).toBe(true);

        // Relay confirms Step 3 publish -> foregrounds wallet & updates status -> approval completes check-in
        emitRelayerEvent("relayer_publish", {
          method: "irn_publish",
          params: { topic: "topic-checkin-android-1" }
        });
        await flushMicrotasks();
        tree = renderWithHarness(MicroCheckInScreen, props);
        expect(
          hasText(
            tree,
            "3/3 Request delivered — approve transaction in Bitget Wallet (bitget://wc)..."
          )
        ).toBe(true);

        resolveSendTx("0x" + "99".repeat(32));
        await flushMicrotasks();
        tree = renderWithHarness(MicroCheckInScreen, props);
        expect(hasText(tree, "Daily Proof Signed & Claimed ✓")).toBe(true);
      } finally {
        resetDeepLinkOpenerForTesting();
        resetPlatformOsForTesting();
        resetWalletForegroundDelayMsForTesting();
      }
    });

    it("keeps Community Feed sharing opt-in by default and supports both toggle opt-in and post-check-in Share button (SOC-01)", async () => {
      const localWallet = Wallet.createRandom();
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, 1_700_000_000_000);
      const readyPlan = {
        ...cycle.dailyPlans[0]!,
        loggedCaloriesKcal: 500,
        loggedProteinGrams: 40
      };

      // Case A: Opt-in toggle stays OFF by default -> dispatches with shareToCommunityFeed: false,
      // and post-check-in "Share to Community Feed" button publishes on explicit tap
      const onDispatchPrivate = vi.fn().mockResolvedValue(undefined);
      const onShareAfter = vi.fn().mockResolvedValue(undefined);
      const privateProps = {
        userAddress: localWallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: localWallet,
        userProfile: sampleProfile,
        dailyPlan: readyPlan,
        cycleId: cycle.id,
        vaultSecretHex: ("0x" + "22".repeat(32)) as Bytes32,
        initialStepCount: 0,
        initialStepSource: "manual-fallback" as const,
        initialPedometerAvailable: false,
        onDispatchSignedClaim: onDispatchPrivate,
        onShareSignedProofToFeed: onShareAfter
      };

      resetHarness();
      let tree = renderWithHarness(MicroCheckInScreen, privateProps);
      const toggleOff = findByTestId(tree, "checkin-share-feed-toggle");
      expect(toggleOff).not.toBeNull();
      expect(toggleOff!.accessibilityState).toEqual({
        checked: false,
        disabled: false
      });

      const signBtnPrivate = findByTestId(tree, "checkin-sign-proof-btn");
      (signBtnPrivate!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(MicroCheckInScreen, privateProps);

      expect(onDispatchPrivate).toHaveBeenCalledTimes(1);
      expect(onDispatchPrivate.mock.calls[0]?.[1]).toEqual({
        shareToCommunityFeed: false
      });
      expect(onShareAfter).not.toHaveBeenCalled();

      const sharePostBtn = findByTestId(tree, "checkin-share-proof-btn");
      expect(sharePostBtn).not.toBeNull();
      expect(sharePostBtn!.disabled).toBe(false);
      (sharePostBtn!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(MicroCheckInScreen, privateProps);
      expect(onShareAfter).toHaveBeenCalledTimes(1);
      expect(hasText(tree, "✓ Shared to Community Feed")).toBe(true);
      expect(findByTestId(tree, "checkin-share-proof-btn")!.disabled).toBe(true);

      // Case B: User explicitly toggles Share ON before Check-In -> shareToCommunityFeed: true
      const onDispatchOptIn = vi.fn().mockResolvedValue(undefined);
      const optInProps = {
        ...privateProps,
        onDispatchSignedClaim: onDispatchOptIn,
        onShareSignedProofToFeed: vi.fn().mockResolvedValue(undefined)
      };

      resetHarness();
      tree = renderWithHarness(MicroCheckInScreen, optInProps);
      (findByTestId(tree, "checkin-share-feed-toggle")!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, optInProps);
      expect(
        findByTestId(tree, "checkin-share-feed-toggle")!.accessibilityState
      ).toEqual({ checked: true, disabled: false });

      (
        findByTestId(tree, "checkin-sign-proof-btn")!.onPress as () => void
      )();
      await flushMicrotasks();
      tree = renderWithHarness(MicroCheckInScreen, optInProps);
      expect(onDispatchOptIn).toHaveBeenCalledTimes(1);
      expect(onDispatchOptIn.mock.calls[0]?.[1]).toEqual({
        shareToCommunityFeed: true
      });
      expect(hasText(tree, "✓ Shared to Community Feed")).toBe(true);
    });

    it("renders Delete exclusively on current user's own feed posts, deletes cleanly, and rolls back on error (SOC-01)", async () => {
      const ownPseudonym = `athlete_${sampleAddress.slice(2, 8).toLowerCase()}`;
      const feedItems: readonly AnonymizedFeedRecord[] = [
        {
          id: "550e8400-e29b-41d4-a716-446655440010",
          user_pseudonym: ownPseudonym,
          streak_count: 4,
          proof_hash:
            "0x1111111111111111111111111111111111111111111111111111111111111111",
          created_at: new Date("2026-11-27T08:00:00Z").toISOString()
        },
        {
          id: "550e8400-e29b-41d4-a716-446655440020",
          user_pseudonym: "zephyr_runner",
          streak_count: 14,
          proof_hash:
            "0x2222222222222222222222222222222222222222222222222222222222222222",
          created_at: new Date("2026-11-27T07:00:00Z").toISOString()
        }
      ];

      // 1. Delete succeeds on own post; other user's post has NO Delete button
      const onDeletePost = vi.fn().mockResolvedValue(undefined);
      const props = {
        items: feedItems,
        cheerCountsByFeedId: {
          "550e8400-e29b-41d4-a716-446655440010": 1,
          "550e8400-e29b-41d4-a716-446655440020": 9
        },
        currentUserPseudonym: ownPseudonym.toUpperCase(),
        onDeletePost
      };

      resetHarness();
      let tree = renderWithHarness(AnonymizedFeedScreen, props);
      const ownDeleteBtn = findByTestId(
        tree,
        "delete-feed-post-550e8400-e29b-41d4-a716-446655440010"
      );
      const otherDeleteBtn = findByTestId(
        tree,
        "delete-feed-post-550e8400-e29b-41d4-a716-446655440020"
      );
      expect(ownDeleteBtn).not.toBeNull();
      expect(otherDeleteBtn).toBeNull();

      // Double-tap triggers only 1 delete call and removes own card from list
      (ownDeleteBtn!.onPress as () => void)();
      (ownDeleteBtn!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(AnonymizedFeedScreen, props);
      expect(onDeletePost).toHaveBeenCalledTimes(1);
      expect(onDeletePost).toHaveBeenCalledWith(
        "550e8400-e29b-41d4-a716-446655440010"
      );
      expect(hasText(tree, `@${ownPseudonym}`)).toBe(false);
      expect(hasText(tree, "@zephyr_runner")).toBe(true);

      // 2. Failed delete rolls back optimistic removal and surfaces onError
      const deleteErr = new Error("Supabase RLS delete failed");
      const onDeleteFail = vi.fn().mockRejectedValueOnce(deleteErr);
      const onError = vi.fn();
      const failProps = {
        ...props,
        onDeletePost: onDeleteFail,
        onError
      };

      resetHarness();
      tree = renderWithHarness(AnonymizedFeedScreen, failProps);
      const retryDeleteBtn = findByTestId(
        tree,
        "delete-feed-post-550e8400-e29b-41d4-a716-446655440010"
      );
      (retryDeleteBtn!.onPress as () => void)();
      await flushMicrotasks();
      tree = renderWithHarness(AnonymizedFeedScreen, failProps);
      expect(onError).toHaveBeenCalledWith(deleteErr);
      expect(hasText(tree, `@${ownPseudonym}`)).toBe(true);
      expect(
        findByTestId(
          tree,
          "delete-feed-post-550e8400-e29b-41d4-a716-446655440010"
        )!.disabled
      ).toBe(false);
    });
  });
});
