import {
  Address,
  Bytes32,
  DailyPlan,
  DEFAULT_BASELINE_BIOMETRICS,
  SignedWorkoutClaimPayload,
  UserProfile
} from "@dehealth/shared";
import { Wallet } from "ethers";
import React from "react";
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
    if (
      key.startsWith("accessibility") ||
      key === "contentContainerStyle" ||
      key === "keyboardType" ||
      key === "placeholderTextColor" ||
      key === "numberOfLines" ||
      key === "ellipsizeMode" ||
      key === "style" ||
      key === "visible" ||
      key === "animationType" ||
      key === "transparent" ||
      key === "onRequestClose" ||
      key === "selectable" ||
      key === "value"
    ) {
      continue;
    }
    domProps[key] = value;
  }
  return domProps;
}

vi.mock("react-native", () => ({
  View: (props: Record<string, unknown>) =>
    React.createElement("div", cleanProps(props), props.children as React.ReactNode),
  Text: (props: Record<string, unknown>) =>
    React.createElement("span", cleanProps(props), props.children as React.ReactNode),
  Modal: (props: Record<string, unknown>) =>
    React.createElement("div", cleanProps(props), props.children as React.ReactNode),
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
  Linking: {
    openURL: vi.fn().mockResolvedValue(true)
  },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  }
}));

import {
  addFoodUnitsToDailyPlan,
  convertFoodUnitsToGrams,
  DUAL_TRACK_FOOD_PRESETS,
  formatFoodQuantityLabel,
  getFoodPresetUnitSpec,
  HABIT_CARDS,
  MicroCheckInScreen,
  MicroCheckInScreenProps,
  sanitizeStepInput,
  scaleFoodPresetByUnits
} from "../screens/MicroCheckInScreen";
import { generate14DayPlan } from "../services/adaptivePlanEngine";
import {
  ADAPTIVE_STORAGE_KEYS,
  AdaptiveStorage,
  appendEphemeralFoodLog,
  clearEphemeralStepLogs,
  DailyEphemeralLogBuffer,
  formatLocalCalendarDateKey,
  getDailyEphemeralLogBuffer,
  getDailyProofSigned,
  getDailyProofSignedMap,
  makeDailyProofSignedKey,
  purgeDailyEphemeralLogBuffer,
  recordEphemeralExerciseTick,
  recordEphemeralStepLog,
  removeEphemeralFoodLog,
  resetAdaptiveStorage,
  rolloverStaleDailyEphemeralLogBuffer,
  saveDailyEphemeralLogBuffer,
  saveDailyProofSigned,
  setAdaptiveStorage
} from "../storage/adaptiveStorage";
import {
  EncryptedStorageAdapter,
  KeyValueStorageBackend
} from "../storage/encryptedStorageAdapter";

class InMemoryStorageBackend implements KeyValueStorageBackend {
  private readonly store = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.store.delete(key);
  }

  getRaw(key: string): string | undefined {
    return this.store.get(key);
  }

  setRaw(key: string, value: string): void {
    this.store.set(key, value);
  }
}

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
    const props = node.props as { children?: React.ReactNode };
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

const TEST_PRIVATE_KEY =
  "0x0123456789012345678901234567890123456789012345678901234567890123";
const TEST_GATE_ADDRESS = "0x2222222222222222222222222222222222222222" as Address;
const TEST_SECRET = ("0x" + "cd".repeat(32)) as Bytes32;
const TEST_PROFILE: UserProfile = {
  age: 28,
  gender: "male",
  bodyFatPct: 16.0,
  muscleMassKg: 37.5
};

describe("Ephemeral Daily Buffer & Dual-Mode Check-In Suite", () => {
  let backend: InMemoryStorageBackend;
  let adapter: EncryptedStorageAdapter;
  let storage: AdaptiveStorage;
  let wallet: Wallet;
  let cycleId: string;
  let emptyDay: DailyPlan;

  beforeEach(() => {
    resetHarness();
    resetAdaptiveStorage();
    backend = new InMemoryStorageBackend();
    adapter = new EncryptedStorageAdapter("VaultPassphraseBuffer53!", backend);
    storage = new AdaptiveStorage(adapter);
    setAdaptiveStorage(storage);

    wallet = new Wallet(TEST_PRIVATE_KEY);
    const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, 1_700_000_000_000);
    cycleId = cycle.id;
    emptyDay = {
      ...cycle.dailyPlans[0]!,
      loggedCaloriesKcal: 0,
      loggedProteinGrams: 0,
      loggedCarbsGrams: 0,
      loggedFatGrams: 0,
      completed: false,
      exercises: cycle.dailyPlans[0]!.exercises.map((ex) => ({
        ...ex,
        completed: false
      }))
    };
  });

  afterEach(() => {
    resetHarness();
    resetAdaptiveStorage();
  });

  // ==========================================================================
  // 1. AdaptiveStorage DailyEphemeralLogBuffer Unit Tests
  // ==========================================================================
  describe("AdaptiveStorage DailyEphemeralLogBuffer", () => {
    it("formats local calendar date keys as YYYY-MM-DD and rejects non-finite timestamps", () => {
      const jan5Ms = new Date(2026, 0, 5, 23, 59, 0).getTime();
      expect(formatLocalCalendarDateKey(jan5Ms)).toBe("2026-01-05");

      const nov21Ms = new Date(2026, 10, 21, 9, 15, 0).getTime();
      expect(formatLocalCalendarDateKey(nov21Ms)).toBe("2026-11-21");

      expect(formatLocalCalendarDateKey()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(() => formatLocalCalendarDateKey(Number.NaN)).toThrow();
      expect(() => formatLocalCalendarDateKey(Number.POSITIVE_INFINITY)).toThrow();
    });

    it("validates schemas strictly on save and falls back to null on invalid stored payload", async () => {
      expect(await getDailyEphemeralLogBuffer()).toBeNull();

      const validBuffer: DailyEphemeralLogBuffer = {
        dateKey: "2026-11-21",
        cycleId,
        dayNumber: 1,
        foodLogs: [
          {
            id: "meal-1",
            presetId: "preset_chicken_breast",
            name: "Grilled Chicken Breast",
            grams: 150,
            caloriesKcal: 247.5,
            proteinGrams: 46.5,
            carbsGrams: 0,
            fatGrams: 5.4,
            loggedAtMs: 1_763_712_000_000
          }
        ],
        exerciseTicks: [
          {
            exerciseId: "ex-1",
            name: "Goblet Squat",
            completed: true,
            updatedAtMs: 1_763_712_100_000
          }
        ],
        stepLogs: [
          {
            id: "step-1",
            steps: 5250,
            source: "hardware",
            recordedAtMs: 1_763_712_200_000
          }
        ],
        updatedAtMs: 1_763_712_200_000
      };

      await saveDailyEphemeralLogBuffer(validBuffer);
      expect(await getDailyEphemeralLogBuffer()).toEqual(validBuffer);

      // Invalid dateKey, dayNumber, or empty cycleId fails Zod validation before encryption
      await expect(
        saveDailyEphemeralLogBuffer({
          ...validBuffer,
          dateKey: "2026/11/21"
        })
      ).rejects.toThrow();

      await expect(
        saveDailyEphemeralLogBuffer({
          ...validBuffer,
          dayNumber: 15
        })
      ).rejects.toThrow();

      await expect(
        saveDailyEphemeralLogBuffer({
          ...validBuffer,
          cycleId: "   "
        })
      ).rejects.toThrow();

      // Corrupt schema inside encrypted envelope returns null safely
      await adapter.setEncryptedItem(
        ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER,
        { dateKey: "invalid", dayNumber: 0 }
      );
      expect(await getDailyEphemeralLogBuffer()).toBeNull();
    });

    it("accumulates food, exercise ticks (upsert), and step logs incrementally and resets on new dateKey", async () => {
      const dateA = "2026-11-21";
      const dateB = "2026-11-22";

      await appendEphemeralFoodLog({
        dateKey: dateA,
        cycleId,
        dayNumber: 1,
        entry: {
          id: "m-1",
          presetId: "preset_chicken_breast",
          name: "Grilled Chicken Breast",
          grams: 200,
          caloriesKcal: 330,
          proteinGrams: 62,
          carbsGrams: 0,
          fatGrams: 7.2,
          loggedAtMs: 1_763_710_000_000
        }
      });

      await appendEphemeralFoodLog({
        dateKey: dateA,
        cycleId,
        dayNumber: 1,
        entry: {
          id: "m-2",
          presetId: "preset_white_rice",
          name: "Steamed White Rice",
          grams: 150,
          caloriesKcal: 195,
          proteinGrams: 4.1,
          carbsGrams: 42,
          fatGrams: 0.4,
          loggedAtMs: 1_763_710_500_000
        }
      });

      await recordEphemeralExerciseTick({
        dateKey: dateA,
        cycleId,
        dayNumber: 1,
        tick: {
          exerciseId: "ex-squat",
          name: "Goblet Squat",
          completed: true,
          updatedAtMs: 1_763_711_000_000
        }
      });

      // Upsert same exerciseId -> overwrites instead of duplicating
      await recordEphemeralExerciseTick({
        dateKey: dateA,
        cycleId,
        dayNumber: 1,
        tick: {
          exerciseId: "ex-squat",
          name: "Goblet Squat",
          completed: false,
          updatedAtMs: 1_763_711_500_000
        }
      });

      const afterSteps = await recordEphemeralStepLog({
        dateKey: dateA,
        cycleId,
        dayNumber: 1,
        entry: {
          id: "s-1",
          steps: 6420,
          source: "manual-fallback",
          recordedAtMs: 1_763_712_000_000
        }
      });

      expect(afterSteps.dateKey).toBe(dateA);
      expect(afterSteps.foodLogs).toHaveLength(2);
      expect(afterSteps.exerciseTicks).toHaveLength(1);
      expect(afterSteps.exerciseTicks[0]!.completed).toBe(false);
      expect(afterSteps.stepLogs).toHaveLength(1);
      expect(afterSteps.stepLogs[0]!.steps).toBe(6420);

      // Verify strict ciphertext opacity in raw storage backend
      const rawEnvelope = backend.getRaw(
        ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER
      );
      expect(rawEnvelope).toBeDefined();
      const parsedEnv = JSON.parse(rawEnvelope!) as Record<string, unknown>;
      expect(parsedEnv.v).toBe(1);
      expect(parsedEnv.ciphertext).toMatch(/^0x[0-9a-f]+$/);
      expect(parsedEnv.mac).toMatch(/^0x[0-9a-f]{64}$/);
      expect(rawEnvelope).not.toContain("Grilled Chicken Breast");
      expect(rawEnvelope).not.toContain("Steamed White Rice");
      expect(rawEnvelope).not.toContain("Goblet Squat");
      expect(rawEnvelope).not.toContain("foodLogs");
      expect(rawEnvelope).not.toContain("caloriesKcal");
      expect(rawEnvelope).not.toContain('"steps":6420');
      expect(rawEnvelope).not.toContain('"caloriesKcal":330');

      // Different dateKey resets cleanly to a fresh buffer
      const nextDayBuffer = await appendEphemeralFoodLog({
        dateKey: dateB,
        cycleId,
        dayNumber: 2,
        entry: {
          id: "m-3",
          presetId: "preset_oats",
          name: "Rolled Oats",
          grams: 100,
          caloriesKcal: 389,
          proteinGrams: 16.9,
          carbsGrams: 66.3,
          fatGrams: 6.9,
          loggedAtMs: 1_763_798_400_000
        }
      });
      expect(nextDayBuffer.dateKey).toBe(dateB);
      expect(nextDayBuffer.dayNumber).toBe(2);
      expect(nextDayBuffer.foodLogs).toHaveLength(1);
      expect(nextDayBuffer.exerciseTicks).toHaveLength(0);
      expect(nextDayBuffer.stepLogs).toHaveLength(0);
    });

    it("detects MAC tampering on DailyEphemeralLogBuffer", async () => {
      await recordEphemeralStepLog({
        dateKey: "2026-11-21",
        cycleId,
        dayNumber: 1,
        entry: {
          id: "s-tamper",
          steps: 3100,
          source: "hardware",
          recordedAtMs: 1_763_712_000_000
        }
      });

      const raw = backend.getRaw(
        ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER
      )!;
      const env = JSON.parse(raw) as {
        v: number;
        iv: string;
        ciphertext: string;
        mac: string;
      };
      const flipped =
        env.ciphertext.slice(0, -2) + (env.ciphertext.endsWith("00") ? "ff" : "00");
      backend.setRaw(
        ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER,
        JSON.stringify({ ...env, ciphertext: flipped })
      );

      await expect(getDailyEphemeralLogBuffer()).rejects.toThrow(
        "MAC verification failed"
      );
      await expect(
        rolloverStaleDailyEphemeralLogBuffer("2026-11-21")
      ).rejects.toThrow("MAC verification failed");
    });

    it("purgeDailyEphemeralLogBuffer removes raw logs while preserving proofSignedMap", async () => {
      await saveDailyProofSigned(cycleId, 0, true);
      await appendEphemeralFoodLog({
        dateKey: "2026-11-21",
        cycleId,
        dayNumber: 1,
        entry: {
          id: "m-purge",
          presetId: "preset_chicken_breast",
          name: "Grilled Chicken Breast",
          grams: 100,
          caloriesKcal: 165,
          proteinGrams: 31,
          carbsGrams: 0,
          fatGrams: 3.6,
          loggedAtMs: 1_763_712_000_000
        }
      });

      expect(await getDailyEphemeralLogBuffer()).not.toBeNull();
      await purgeDailyEphemeralLogBuffer();

      expect(await getDailyEphemeralLogBuffer()).toBeNull();
      expect(
        backend.getRaw(ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER)
      ).toBeUndefined();
      expect(await getDailyProofSigned(cycleId, 0)).toBe(true);
      expect(await getDailyProofSignedMap()).toEqual({
        [makeDailyProofSignedKey(cycleId, 0)]: true
      });
    });

    it("rolloverStaleDailyEphemeralLogBuffer retains same-day buffers and auto-purges prior-day buffers", async () => {
      expect(await rolloverStaleDailyEphemeralLogBuffer("2026-11-21")).toEqual({
        purged: false,
        activeBuffer: null
      });

      const saved = await recordEphemeralStepLog({
        dateKey: "2026-11-20",
        cycleId,
        dayNumber: 1,
        entry: {
          id: "s-prev",
          steps: 4500,
          source: "manual-fallback",
          recordedAtMs: 1_763_625_600_000
        }
      });

      const sameDay = await rolloverStaleDailyEphemeralLogBuffer("2026-11-20");
      expect(sameDay.purged).toBe(false);
      expect(sameDay.activeBuffer).toEqual(saved);

      const nextDay = await rolloverStaleDailyEphemeralLogBuffer("2026-11-21");
      expect(nextDay).toEqual({
        purged: true,
        activeBuffer: null
      });
      expect(await getDailyEphemeralLogBuffer()).toBeNull();
      expect(
        backend.getRaw(ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER)
      ).toBeUndefined();

      await expect(
        rolloverStaleDailyEphemeralLogBuffer("invalid-date")
      ).rejects.toThrow("YYYY-MM-DD");
    });
  });

  // ==========================================================================
  // 2. MicroCheckInScreen Dual-Mode Toggle & Quick Check (<60s)
  // ==========================================================================
  describe("MicroCheckInScreen Dual-Mode Toggle & Quick Check (<60s)", () => {
    it("defaults to Quick Check (<60s) mode, shows privacy notice, and switches cleanly to/from Detailed Log", () => {
      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        userProfile: TEST_PROFILE,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);

      const quickTab = findByTestId(tree, "checkin-mode-quick");
      const detailedTab = findByTestId(tree, "checkin-mode-detailed");
      expect(quickTab?.accessibilityState).toEqual({ selected: true });
      expect(detailedTab?.accessibilityState).toEqual({ selected: false });

      expect(findByTestId(tree, "quick-checkin-panel")).not.toBeNull();
      expect(findByTestId(tree, "quick-workout-done-btn")).not.toBeNull();
      expect(findByTestId(tree, "quick-nutrition-done-btn")).not.toBeNull();
      expect(findByTestId(tree, "quick-step-goal-card")).not.toBeNull();
      expect(findByTestId(tree, "ephemeral-buffer-notice")).not.toBeNull();
      expect(hasText(tree, "11:59 PM daily settlement reminder")).toBe(true);

      expect(hasText(tree, "Calorie & Macro Calculator")).toBe(false);
      expect(hasText(tree, "Workout Checklist")).toBe(false);
      expect(hasText(tree, "Daily Step Counter")).toBe(false);

      // Switch to Detailed Log
      (detailedTab!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);

      expect(findByTestId(tree, "checkin-mode-quick")?.accessibilityState).toEqual({
        selected: false
      });
      expect(
        findByTestId(tree, "checkin-mode-detailed")?.accessibilityState
      ).toEqual({ selected: true });
      expect(findByTestId(tree, "quick-checkin-panel")).toBeNull();
      expect(hasText(tree, "Calorie & Macro Calculator")).toBe(true);
      expect(hasText(tree, "Workout Checklist")).toBe(true);
      expect(hasText(tree, "Daily Step Counter")).toBe(true);
      expect(findByLabel(tree, "Portion g input")).not.toBeNull();
      expect(findByLabel(tree, "Manual step count input")).not.toBeNull();
      expect(hasText(tree, "11:59 PM daily settlement reminder")).toBe(true);

      // Switch back to Quick Check (<60s)
      (findByTestId(tree, "checkin-mode-quick")!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "quick-checkin-panel")).not.toBeNull();
      expect(hasText(tree, "Calorie & Macro Calculator")).toBe(false);
      expect(hasText(tree, "Workout Checklist")).toBe(false);
    });

    it("Express Workout Done unlocks Daily Proof in 1 tap, writes encrypted ticks, and proof signing purges buffer while keeping proofSignedMap", async () => {
      const dispatched: SignedWorkoutClaimPayload[] = [];
      const onUpdateDailyPlan = vi.fn();

      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 3,
        currentNonce: 0n,
        signer: wallet,
        userProfile: TEST_PROFILE,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onUpdateDailyPlan,
        onDispatchSignedClaim: async (payload) => {
          dispatched.push(payload);
        }
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      const lockedBtn = findElement(
        tree,
        (elProps) =>
          elProps.accessibilityRole === "button" &&
          hasText(
            elProps.children as React.ReactNode,
            "Log a meal or finish 1 exercise to unlock"
          )
      );
      expect(lockedBtn?.disabled).toBe(true);

      // 1-tap Express Workout Done
      const workoutQuickBtn = findByTestId(tree, "quick-workout-done-btn");
      expect(workoutQuickBtn).not.toBeNull();
      (workoutQuickBtn!.onPress as () => void)();
      await flushMicrotasks(15);

      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(onUpdateDailyPlan).toHaveBeenCalledTimes(1);
      const updatedPlan = onUpdateDailyPlan.mock.calls[0]?.[0] as DailyPlan;
      expect(updatedPlan.exercises.every((ex) => ex.completed)).toBe(true);

      const buffered = await getDailyEphemeralLogBuffer();
      expect(buffered).not.toBeNull();
      expect(buffered?.dateKey).toBe("2026-11-21");
      expect(buffered?.exerciseTicks).toHaveLength(emptyDay.exercises.length);
      expect(buffered?.exerciseTicks.every((t) => t.completed)).toBe(true);

      const signBtn = findElement(
        tree,
        (elProps) =>
          elProps.accessibilityRole === "button" &&
          hasText(elProps.children as React.ReactNode, "Complete & Sign Daily Proof")
      );
      expect(signBtn?.disabled).toBe(false);

      // Sign & dispatch proof -> auto-purges DailyEphemeralLogBuffer, keeps proofSignedMap
      (signBtn!.onPress as () => void)();
      await vi.waitFor(() => {
        expect(dispatched).toHaveLength(1);
      });
      await flushMicrotasks(15);

      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(await getDailyEphemeralLogBuffer()).toBeNull();
      expect(
        backend.getRaw(ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER)
      ).toBeUndefined();
      expect(await getDailyProofSigned(cycleId, 0)).toBe(true);
      expect(await getDailyProofSignedMap()).toEqual({
        [makeDailyProofSignedKey(cycleId, 0)]: true
      });
      expect(hasText(tree, "Daily Proof Signed & Claimed ✓")).toBe(true);
    });

    it("Express Nutrition Target Met unlocks Daily Proof in 1 tap and retains buffer if proof dispatch fails", async () => {
      const onDispatchSignedClaim = vi
        .fn()
        .mockRejectedValueOnce(new Error("RPC offline"));
      const onError = vi.fn();

      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 0,
        currentNonce: 0n,
        signer: wallet,
        userProfile: TEST_PROFILE,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onError,
        onDispatchSignedClaim
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      const nutritionQuickBtn = findByTestId(tree, "quick-nutrition-done-btn");
      expect(nutritionQuickBtn).not.toBeNull();
      (nutritionQuickBtn!.onPress as () => void)();
      await flushMicrotasks(15);

      tree = renderWithHarness(MicroCheckInScreen, props);
      const bufferedAfterNutrition = await getDailyEphemeralLogBuffer();
      expect(bufferedAfterNutrition?.foodLogs).toHaveLength(1);
      expect(bufferedAfterNutrition?.foodLogs[0]?.presetId).toBe(
        DUAL_TRACK_FOOD_PRESETS[0]!.id
      );

      const signBtn = findElement(
        tree,
        (elProps) =>
          elProps.accessibilityRole === "button" &&
          hasText(elProps.children as React.ReactNode, "Complete & Sign Daily Proof")
      );
      expect(signBtn?.disabled).toBe(false);

      // Failed dispatch must NOT purge ephemeral buffer
      (signBtn!.onPress as () => void)();
      await vi.waitFor(() => {
        expect(onError).toHaveBeenCalledTimes(1);
      });
      await flushMicrotasks(10);
      expect(await getDailyEphemeralLogBuffer()).not.toBeNull();
    });

    it("accumulates multi-session Detailed Log entries on same day, restores on remount, and purges on proof or next-day rollover", async () => {
      // Session 1: Detailed Log accumulation (food + exercise + manual steps)
      const session1Props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 2,
        currentNonce: 0n,
        signer: wallet,
        userProfile: TEST_PROFILE,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, session1Props);
      await flushMicrotasks(10);

      (findByLabel(tree, "Portion g input")!.onChangeText as (v: string) => void)(
        "200"
      );
      tree = renderWithHarness(MicroCheckInScreen, session1Props);
      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      await flushMicrotasks(15);

      tree = renderWithHarness(MicroCheckInScreen, session1Props);
      const firstExercise = emptyDay.exercises[0]!;
      (
        findByLabel(tree, `Toggle Exercise ${firstExercise.name}`)!.onPress as () => void
      )();
      await flushMicrotasks(15);

      tree = renderWithHarness(MicroCheckInScreen, session1Props);
      (findByLabel(tree, "Manual step count input")!.onChangeText as (v: string) => void)(
        "4321"
      );
      tree = renderWithHarness(MicroCheckInScreen, session1Props);
      (findByLabel(tree, "Apply Manual Steps")!.onPress as () => void)();
      await flushMicrotasks(15);

      const persisted = await getDailyEphemeralLogBuffer();
      expect(persisted?.dateKey).toBe("2026-11-21");
      expect(persisted?.foodLogs).toHaveLength(1);
      expect(persisted?.foodLogs[0]?.grams).toBe(200);
      expect(persisted?.exerciseTicks).toHaveLength(1);
      expect(persisted?.exerciseTicks[0]?.completed).toBe(true);
      expect(persisted?.stepLogs).toHaveLength(1);
      expect(persisted?.stepLogs[0]?.steps).toBe(4321);

      const raw = backend.getRaw(ADAPTIVE_STORAGE_KEYS.DAILY_EPHEMERAL_LOG_BUFFER);
      expect(raw).toBeDefined();
      expect(raw).not.toContain("stepLogs");
      expect(raw).not.toContain('"steps":4321');
      expect(raw).not.toContain(firstExercise.name);

      // Session 2: Remount fresh component with same dateKey & unlogged dailyPlan
      resetHarness();
      const dispatched: SignedWorkoutClaimPayload[] = [];
      const session2Props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 2,
        currentNonce: 0n,
        signer: wallet,
        userProfile: TEST_PROFILE,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: async (payload) => {
          dispatched.push(payload);
        }
      };

      tree = renderWithHarness(MicroCheckInScreen, session2Props);
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, session2Props);

      const notice = findByTestId(tree, "ephemeral-buffer-notice");
      expect(notice).not.toBeNull();
      const noticeText = extractText(notice!.children as React.ReactNode);
      expect(noticeText).toContain("0 meals");
      expect(noticeText).toContain("1 food item");
      expect(noticeText).toContain("4,321 steps");
      expect(hasText(tree, `1/${emptyDay.exercises.length} done`)).toBe(true);

      // Sign Daily Proof -> clears buffer & resets ephemeral counts while keeping proofSignedMap
      const signBtn = findElement(
        tree,
        (elProps) =>
          elProps.accessibilityRole === "button" &&
          hasText(elProps.children as React.ReactNode, "Complete & Sign Daily Proof")
      );
      expect(signBtn?.disabled).toBe(false);
      (signBtn!.onPress as () => void)();
      await vi.waitFor(() => {
        expect(dispatched).toHaveLength(1);
      });
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, session2Props);

      expect(await getDailyEphemeralLogBuffer()).toBeNull();
      expect(await getDailyProofSigned(cycleId, 0)).toBe(true);
      expect(hasText(tree, "0 meals")).toBe(true);

      // Session 3: Prior-day unsigned logs auto-purge on midnight rollover
      await appendEphemeralFoodLog({
        dateKey: "2026-11-21",
        cycleId,
        dayNumber: 1,
        entry: {
          id: "stale-meal",
          presetId: DUAL_TRACK_FOOD_PRESETS[0]!.id,
          name: DUAL_TRACK_FOOD_PRESETS[0]!.name,
          grams: 100,
          caloriesKcal: 165,
          proteinGrams: 31,
          carbsGrams: 0,
          fatGrams: 3.6,
          loggedAtMs: 1_763_720_000_000
        }
      });

      resetHarness();
      const nextDayProps: MicroCheckInScreenProps = {
        ...session2Props,
        currentDateKey: "2026-11-22"
      };
      tree = renderWithHarness(MicroCheckInScreen, nextDayProps);
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, nextDayProps);

      expect(await getDailyEphemeralLogBuffer()).toBeNull();
      expect(hasText(tree, "0 meals")).toBe(true);
      expect(hasText(tree, "Log a meal or finish 1 exercise to unlock")).toBe(true);
      expect(findByTestId(tree, "checkin-wallet-copy-pill")).toBeNull();
    });

    it("serializes concurrent ephemeral food, exercise, and step writes via FIFO queue with zero dropped entries (B1)", async () => {
      const dateKey = "2026-11-21";
      const promises: Promise<DailyEphemeralLogBuffer>[] = [];

      for (let i = 0; i < 5; i += 1) {
        promises.push(
          appendEphemeralFoodLog({
            dateKey,
            cycleId,
            dayNumber: 1,
            entry: {
              id: `concurrent-meal-${i}`,
              presetId: DUAL_TRACK_FOOD_PRESETS[0]!.id,
              name: DUAL_TRACK_FOOD_PRESETS[0]!.name,
              grams: 100 + i * 10,
              caloriesKcal: 165,
              proteinGrams: 31,
              carbsGrams: 0,
              fatGrams: 3.6,
              loggedAtMs: 1_763_712_000_000 + i
            }
          })
        );
      }

      const ex0 = emptyDay.exercises[0]!;
      promises.push(
        recordEphemeralExerciseTick({
          dateKey,
          cycleId,
          dayNumber: 1,
          tick: {
            exerciseId: ex0.id,
            name: ex0.name,
            completed: true,
            updatedAtMs: 1_763_712_010_000
          }
        })
      );

      promises.push(
        recordEphemeralStepLog({
          dateKey,
          cycleId,
          dayNumber: 1,
          entry: {
            id: "concurrent-step-1",
            steps: 6420,
            source: "hardware",
            recordedAtMs: 1_763_712_020_000
          }
        })
      );

      // Inject an invalid write in the middle of the concurrent batch to verify queue never stalls
      const invalidWrite = appendEphemeralFoodLog({
        dateKey,
        cycleId,
        dayNumber: 1,
        entry: {
          id: "invalid-meal",
          presetId: "bad",
          name: "Bad",
          grams: -5,
          caloriesKcal: 0,
          proteinGrams: 0,
          carbsGrams: 0,
          fatGrams: 0,
          loggedAtMs: 1_763_712_030_000
        }
      });

      await expect(invalidWrite).rejects.toThrow();
      await Promise.all(promises);

      const finalBuffer = await getDailyEphemeralLogBuffer();
      expect(finalBuffer).not.toBeNull();
      expect(finalBuffer?.foodLogs).toHaveLength(5);
      expect(finalBuffer?.foodLogs.map((f) => f.id)).toEqual([
        "concurrent-meal-0",
        "concurrent-meal-1",
        "concurrent-meal-2",
        "concurrent-meal-3",
        "concurrent-meal-4"
      ]);
      expect(finalBuffer?.exerciseTicks).toHaveLength(1);
      expect(finalBuffer?.exerciseTicks[0]?.completed).toBe(true);
      expect(finalBuffer?.stepLogs).toHaveLength(1);
      expect(finalBuffer?.stepLogs[0]?.steps).toBe(6420);

      // Concurrent purge queued behind appends removes buffer deterministically
      await Promise.all([
        appendEphemeralFoodLog({
          dateKey,
          cycleId,
          dayNumber: 1,
          entry: {
            id: "tail-meal",
            presetId: DUAL_TRACK_FOOD_PRESETS[0]!.id,
            name: DUAL_TRACK_FOOD_PRESETS[0]!.name,
            grams: 120,
            caloriesKcal: 198,
            proteinGrams: 37.2,
            carbsGrams: 0,
            fatGrams: 4.3,
            loggedAtMs: 1_763_712_040_000
          }
        }),
        purgeDailyEphemeralLogBuffer()
      ]);
      expect(await getDailyEphemeralLogBuffer()).toBeNull();
    });

    it("hydrates from matching initialEphemeralBuffer prop and ignores stale initialEphemeralBuffer", () => {
      const sameDayBuffer: DailyEphemeralLogBuffer = {
        dateKey: "2026-11-21",
        cycleId,
        dayNumber: 1,
        foodLogs: [
          {
            id: "buf-meal",
            presetId: DUAL_TRACK_FOOD_PRESETS[0]!.id,
            name: DUAL_TRACK_FOOD_PRESETS[0]!.name,
            grams: 150,
            caloriesKcal: 247.5,
            proteinGrams: 46.5,
            carbsGrams: 0,
            fatGrams: 5.4,
            loggedAtMs: 1_763_712_000_000
          }
        ],
        exerciseTicks: [
          {
            exerciseId: emptyDay.exercises[0]!.id,
            name: emptyDay.exercises[0]!.name,
            completed: true,
            updatedAtMs: 1_763_712_100_000
          }
        ],
        stepLogs: [
          {
            id: "buf-step",
            steps: 7777,
            source: "hardware",
            recordedAtMs: 1_763_712_200_000
          }
        ],
        updatedAtMs: 1_763_712_200_000
      };

      const treeSame = renderWithHarness(MicroCheckInScreen, {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        currentDateKey: "2026-11-21",
        initialEphemeralBuffer: sameDayBuffer,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      });
      expect(hasText(treeSame, "0 meals")).toBe(true);
      expect(hasText(treeSame, "1 food item")).toBe(true);
      expect(hasText(treeSame, "7,777 steps")).toBe(true);
      expect(hasText(treeSame, `1/${emptyDay.exercises.length} done`)).toBe(true);

      resetHarness();
      const treeStale = renderWithHarness(MicroCheckInScreen, {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        currentDateKey: "2026-11-22",
        initialEphemeralBuffer: sameDayBuffer,
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      });
      expect(hasText(treeStale, "0 meals")).toBe(true);
      expect(hasText(treeStale, "0 / 5,000 steps")).toBe(true);
    });
  });

  describe("Food Portion Measurement Units & Macro Scaling", () => {
    it("covers all 5 measurement units (g, ml, egg, serving, cup) in DUAL_TRACK_FOOD_PRESETS with Chicken Breast at index 0", () => {
      expect(DUAL_TRACK_FOOD_PRESETS[0]?.id).toBe("preset_chicken_breast");
      expect(DUAL_TRACK_FOOD_PRESETS[0]?.unitSpec.unit).toBe("g");

      const units = new Set(
        DUAL_TRACK_FOOD_PRESETS.map((preset) => preset.unitSpec.unit)
      );
      expect(units).toEqual(new Set(["g", "ml", "egg", "serving", "cup"]));
    });

    it("accurately converts and scales macros for egg, ml, cup, and serving units", () => {
      const eggPreset = DUAL_TRACK_FOOD_PRESETS.find(
        (p) => p.id === "preset_whole_egg"
      )!;
      const milkPreset = DUAL_TRACK_FOOD_PRESETS.find(
        (p) => p.id === "preset_milk_ml"
      )!;
      const brownRicePreset = DUAL_TRACK_FOOD_PRESETS.find(
        (p) => p.id === "preset_brown_rice"
      )!;
      const wheyPreset = DUAL_TRACK_FOOD_PRESETS.find(
        (p) => p.id === "preset_whey_protein"
      )!;

      const twoEggs = scaleFoodPresetByUnits(eggPreset, 2);
      expect(twoEggs.equivalentGrams).toBe(100);
      expect(twoEggs.scaled.caloriesKcal).toBe(144);
      expect(twoEggs.scaled.proteinGrams).toBe(12.6);
      expect(twoEggs.quantityLabel).toBe("2 eggs");

      const milk250 = scaleFoodPresetByUnits(milkPreset, 250);
      expect(milk250.equivalentGrams).toBe(250);
      expect(milk250.scaled.caloriesKcal).toBe(125);
      expect(milk250.scaled.proteinGrams).toBe(8.5);
      expect(milk250.quantityLabel).toBe("250ml");

      const oneCupRice = scaleFoodPresetByUnits(brownRicePreset, 1);
      expect(oneCupRice.equivalentGrams).toBe(195);
      expect(oneCupRice.quantityLabel).toBe("1 cup");
      expect(
        formatFoodQuantityLabel(1.5, getFoodPresetUnitSpec(brownRicePreset))
      ).toBe("1.5 cups");

      const twoServingsWhey = scaleFoodPresetByUnits(wheyPreset, 2);
      expect(twoServingsWhey.equivalentGrams).toBe(60);
      expect(twoServingsWhey.scaled.caloriesKcal).toBe(240);
      expect(twoServingsWhey.scaled.proteinGrams).toBe(48);
      expect(twoServingsWhey.quantityLabel).toBe("2 servings");

      expect(convertFoodUnitsToGrams(eggPreset, 3)).toBe(150);

      const cycle = generate14DayPlan(
        DEFAULT_BASELINE_BIOMETRICS,
        1_700_000_000_000
      );
      const emptyDay: DailyPlan = {
        ...cycle.dailyPlans[0]!,
        loggedCaloriesKcal: 0,
        loggedProteinGrams: 0,
        loggedCarbsGrams: 0,
        loggedFatGrams: 0
      };

      const afterEggs = addFoodUnitsToDailyPlan(emptyDay, eggPreset, 2);
      expect(afterEggs.loggedCaloriesKcal).toBe(144);
      expect(afterEggs.loggedProteinGrams).toBe(12.6);

      const afterMilk = addFoodUnitsToDailyPlan(afterEggs, milkPreset, 250);
      expect(afterMilk.loggedCaloriesKcal).toBe(269);
      expect(afterMilk.loggedProteinGrams).toBe(21.1);
    });

    it("updates unit quick chips on preset selection and logs unit-scaled macros in Detailed Log UI", async () => {
      const wallet = Wallet.createRandom();
      const cycle = generate14DayPlan(
        DEFAULT_BASELINE_BIOMETRICS,
        1_700_000_000_000
      );
      const emptyDay: DailyPlan = {
        ...cycle.dailyPlans[0]!,
        loggedCaloriesKcal: 0,
        loggedProteinGrams: 0,
        loggedCarbsGrams: 0,
        loggedFatGrams: 0
      };
      const onUpdateDailyPlan = vi.fn();

      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId: "cycle_units_ui",
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialPedometerAvailable: false,
        onUpdateDailyPlan,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);

      // Select Whole Egg preset -> switches quick chips to eggs and default quantity to 2
      const eggChip = findByTestId(tree, "food-preset-chip-preset_whole_egg");
      expect(eggChip).not.toBeNull();
      (eggChip!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);

      expect(hasText(tree, "Portion Amount (eggs):")).toBe(true);
      expect(hasText(tree, "2 eggs Whole Egg")).toBe(true);
      const qtyInput = findByTestId(tree, "portion-quantity-input");
      expect(qtyInput?.value).toBe("2");
      expect(qtyInput?.accessibilityLabel).toBe("Portion eggs input");

      // Log 2 eggs
      const logBtn = findByLabel(tree, "Log Food Portion");
      expect(logBtn).not.toBeNull();
      (logBtn!.onPress as () => void)();
      await Promise.resolve();
      await Promise.resolve();
      tree = renderWithHarness(MicroCheckInScreen, props);

      expect(onUpdateDailyPlan).toHaveBeenCalledTimes(1);
      const firstPlan = onUpdateDailyPlan.mock.calls[0]![0] as DailyPlan;
      expect(firstPlan.loggedCaloriesKcal).toBe(144);
      expect(firstPlan.loggedProteinGrams).toBe(12.6);
      expect(hasText(tree, "Whole Egg (2 eggs)")).toBe(true);

      // Select Low-Fat Milk preset -> switches quick chips to ml and default quantity to 250
      const milkChip = findByTestId(tree, "food-preset-chip-preset_milk_ml");
      expect(milkChip).not.toBeNull();
      (milkChip!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);

      expect(hasText(tree, "Portion Amount (ml):")).toBe(true);
      expect(hasText(tree, "250ml Low-Fat Milk")).toBe(true);
      await flushMicrotasks(12);
    });

    it("supports removing logged food items, sanitizing/collapsing manual steps with Reapply, and multi-meal Quick Check with undo (CHK-02, CHK-03)", async () => {
      // 1. Step sanitizer strips leading zeros cleanly
      expect(sanitizeStepInput("05000")).toBe("5000");
      expect(sanitizeStepInput("000")).toBe("0");
      expect(sanitizeStepInput("")).toBe("");
      expect(sanitizeStepInput("12,345abc")).toBe("12345");

      // 2. Detailed Log: food item removal recalculates calories/macros & does not inflate meals count
      const onUpdateDailyPlan = vi.fn();
      const detailedProps: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onUpdateDailyPlan,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, detailedProps);
      await flushMicrotasks(10);

      // Step input starts empty (NOT "0") so typing 5000 does not produce "05000"
      const stepInput = findByLabel(tree, "Manual step count input");
      expect(stepInput).not.toBeNull();
      expect(stepInput?.value).toBe("");

      // Log 2 food items in Detailed Log
      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      const eggChip = findByTestId(tree, "food-preset-chip-preset_whole_egg");
      (eggChip!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);
      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      // Single food items increment "food items", NOT "meals"
      expect(hasText(tree, "0 meals • 2 food items")).toBe(true);
      expect(hasText(tree, "Today's Logged Food Items (2)")).toBe(true);

      const bufBeforeRemove = await getDailyEphemeralLogBuffer();
      expect(bufBeforeRemove?.foodLogs).toHaveLength(2);
      const eggEntryId = bufBeforeRemove!.foodLogs[1]!.id;

      // Remove Whole Egg entry -> recalculates calories/macros and persists removal
      const removeEggBtn = findByTestId(tree, `remove-food-item-${eggEntryId}`);
      expect(removeEggBtn).not.toBeNull();
      (removeEggBtn!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      expect(hasText(tree, "0 meals • 1 food item")).toBe(true);
      expect(hasText(tree, "Today's Logged Food Items (1)")).toBe(true);
      const bufAfterRemove = await getDailyEphemeralLogBuffer();
      expect(bufAfterRemove?.foodLogs).toHaveLength(1);

      // Storage helper removeEphemeralFoodLog & clearEphemeralStepLogs work cleanly
      expect(await removeEphemeralFoodLog("non-existent-id")).not.toBeNull();

      // Apply manual steps with leading zero input -> sanitizes to 5000 & collapses input to applied summary + Reapply
      (findByLabel(tree, "Manual step count input")!.onChangeText as (v: string) => void)(
        "05000"
      );
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);
      expect(findByLabel(tree, "Manual step count input")!.value).toBe("5000");

      (findByLabel(tree, "Apply Manual Steps")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      expect(findByLabel(tree, "Manual step count input")).toBeNull();
      expect(findByTestId(tree, "manual-steps-applied-summary")).not.toBeNull();
      expect(hasText(tree, "Applied: 5,000 steps")).toBe(true);

      // Tap Reapply -> clears applied step summary & re-opens empty input box
      const reapplyBtn = findByTestId(tree, "reapply-manual-steps-btn");
      expect(reapplyBtn).not.toBeNull();
      (reapplyBtn!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      expect(findByTestId(tree, "manual-steps-applied-summary")).toBeNull();
      const reopenedInput = findByLabel(tree, "Manual step count input");
      expect(reopenedInput).not.toBeNull();
      expect(reopenedInput?.value).toBe("");
      const bufAfterReapply = await getDailyEphemeralLogBuffer();
      expect(bufAfterReapply?.stepLogs).toHaveLength(0);
      expect(await clearEphemeralStepLogs()).not.toBeNull();

      // 3. Switch to Quick Check -> log multiple meals across the day and undo the last meal
      (findByTestId(tree, "checkin-mode-quick")!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      for (let m = 1; m <= 3; m += 1) {
        const quickBtn = findByTestId(tree, "quick-nutrition-done-btn");
        expect(quickBtn).not.toBeNull();
        expect(quickBtn?.disabled).toBe(false);
        (quickBtn!.onPress as () => void)();
        await flushMicrotasks(12);
        tree = renderWithHarness(MicroCheckInScreen, detailedProps);
      }

      expect(hasText(tree, "3 meals logged")).toBe(true);
      expect(hasText(tree, "+ Log Another Meal")).toBe(true);

      // Undo last quick meal -> drops from 3 meals to 2 meals
      const undoBtn = findByTestId(tree, "quick-nutrition-undo-btn");
      expect(undoBtn).not.toBeNull();
      (undoBtn!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      expect(hasText(tree, "2 meals logged")).toBe(true);
    });
  });

  describe("MicroCheckInScreen Functional, Validation & Accessibility Regressions (F5, F7, F8, F9, F12)", () => {
    it("F5: aligns Daily Summary nutrition tile count and singular/plural log label while preserving detailed breakdown", async () => {
      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(10);

      // 0 logs -> "0logs" in tile + "0 meals • 0 food items" in breakdown
      let noticeText = extractText(
        findByTestId(tree, "ephemeral-buffer-notice")!.children as React.ReactNode
      );
      expect(noticeText).toContain("0logs");
      expect(noticeText).toContain("0 meals • 0 food items");

      // Log 1 detailed food item -> tile shows "1" over "log" (NOT "1" over "0 meals")
      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, props);

      noticeText = extractText(
        findByTestId(tree, "ephemeral-buffer-notice")!.children as React.ReactNode
      );
      expect(noticeText).toContain("1log");
      expect(noticeText).not.toContain("1logs");
      expect(noticeText).toContain("0 meals • 1 food item");

      // Log a 2nd detailed food item -> tile shows "2" over "logs", breakdown preserves "0 meals • 2 food items"
      const eggChip = findByTestId(tree, "food-preset-chip-preset_whole_egg");
      (eggChip!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);
      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, props);

      noticeText = extractText(
        findByTestId(tree, "ephemeral-buffer-notice")!.children as React.ReactNode
      );
      expect(noticeText).toContain("2logs");
      expect(noticeText).toContain("0 meals • 2 food items");
    });

    it("F7: hides Trigger L2 Reward Mint when a live Arbitrum Sepolia tx hash is confirmed, and keeps it visible in demo/offline mode", async () => {
      const unlockedDay: DailyPlan = {
        ...emptyDay,
        loggedCaloriesKcal: 330,
        exercises: emptyDay.exercises.map((ex, idx) =>
          idx === 0 ? { ...ex, completed: true } : ex
        )
      };
      const liveTxHash =
        "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

      const liveProps: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 2,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: unlockedDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        lastClaimMode: "live",
        lastTxHash: liveTxHash,
        lastExplorerUrl: `https://sepolia.arbiscan.io/tx/${liveTxHash}`,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, liveProps);
      const signBtn = findByTestId(tree, "checkin-sign-proof-btn");
      expect(signBtn?.disabled).toBe(false);
      (signBtn!.onPress as () => void)();
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, liveProps);

      expect(hasText(tree, "Daily Ring Closed! +10 $DHT")).toBe(true);
      expect(hasText(tree, "Trigger L2 Reward Mint")).toBe(false);
      expect(hasText(tree, "Inspect Proof")).toBe(true);
      expect(
        hasText(tree, "Confirmed on Arbitrum Sepolia (10.0 $DHT Minted)")
      ).toBe(true);

      // Local-fallback (demo/offline) mode keeps Trigger L2 Reward Mint visible
      resetHarness();
      const demoProps: MicroCheckInScreenProps = {
        ...liveProps,
        lastClaimMode: "local-fallback",
        lastTxHash: null,
        lastExplorerUrl: null
      };
      tree = renderWithHarness(MicroCheckInScreen, demoProps);
      (findByTestId(tree, "checkin-sign-proof-btn")!.onPress as () => void)();
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, demoProps);

      expect(hasText(tree, "Trigger L2 Reward Mint")).toBe(true);
      expect(hasText(tree, "Inspect Proof")).toBe(true);
    });

    it("F8: supports 1-tap Undo for Quick Workout (hidden once proof is locked) and backdrop dismiss on Proof Inspector Modal", async () => {
      const onUpdateDailyPlan = vi.fn();
      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onUpdateDailyPlan,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "quick-workout-undo-btn")).toBeNull();

      // Mark Express Workout Done -> Undo button appears in Quick Check mode
      (findByTestId(tree, "quick-workout-done-btn")!.onPress as () => void)();
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, props);

      const undoWorkoutBtn = findByTestId(tree, "quick-workout-undo-btn");
      expect(undoWorkoutBtn).not.toBeNull();
      expect(undoWorkoutBtn?.accessibilityRole).toBe("button");

      // Tap Undo -> reverts exercises to 0/N and updates ephemeral buffer
      (undoWorkoutBtn!.onPress as () => void)();
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, props);

      expect(findByTestId(tree, "quick-workout-undo-btn")).toBeNull();
      const revertedPlan = onUpdateDailyPlan.mock.calls.at(-1)?.[0] as DailyPlan;
      expect(revertedPlan.exercises.every((ex) => !ex.completed)).toBe(true);
      const bufferAfterUndo = await getDailyEphemeralLogBuffer();
      expect(
        bufferAfterUndo?.exerciseTicks.every((tick) => tick.completed === false)
      ).toBe(true);

      // Re-complete workout, then sign proof -> Undo button hidden once proof is locked
      (findByTestId(tree, "quick-workout-done-btn")!.onPress as () => void)();
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "quick-workout-undo-btn")).not.toBeNull();

      (findByTestId(tree, "checkin-sign-proof-btn")!.onPress as () => void)();
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "quick-workout-undo-btn")).toBeNull();

      // Open Proof Payload Inspector Modal
      const inspectBtn = findElement(
        tree,
        (elProps) =>
          typeof elProps.onPress === "function" &&
          hasText(elProps.children as React.ReactNode, "Inspect Proof")
      );
      expect(inspectBtn).not.toBeNull();
      (inspectBtn!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);

      const getModalVisible = (currentTree: React.ReactNode): unknown =>
        findElement(
          currentTree,
          (elProps) =>
            typeof elProps.visible === "boolean" &&
            typeof elProps.onRequestClose === "function"
        )?.visible;

      expect(getModalVisible(tree)).toBe(true);

      // Tapping inside modal card stops propagation and does NOT dismiss modal
      const modalCard = findByTestId(tree, "proof-modal-card");
      expect(modalCard).not.toBeNull();
      const stopPropagation = vi.fn();
      (modalCard!.onPress as (ev: { stopPropagation: () => void }) => void)({
        stopPropagation
      });
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(getModalVisible(tree)).toBe(true);

      // Tapping modal backdrop dismisses modal
      const modalBackdrop = findByTestId(tree, "proof-modal-backdrop");
      expect(modalBackdrop).not.toBeNull();
      (modalBackdrop!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(getModalVisible(tree)).toBe(false);
    });

    it("F9: shows inline portionInputError with polite live region and clears on input change or valid log", async () => {
      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(10);

      // statusStep announces updates politely
      const statusNode = findByTestId(tree, "checkin-status-step");
      expect(statusNode?.accessibilityLiveRegion).toBe("polite");
      expect(findByTestId(tree, "portion-input-error")).toBeNull();

      // Enter invalid portion ("0") and submit -> renders inline error with polite live region
      (
        findByTestId(tree, "portion-quantity-input")!.onChangeText as (
          val: string
        ) => void
      )("0");
      tree = renderWithHarness(MicroCheckInScreen, props);
      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);

      const errorNode = findByTestId(tree, "portion-input-error");
      expect(errorNode).not.toBeNull();
      expect(errorNode?.accessibilityLiveRegion).toBe("polite");
      expect(extractText(errorNode!.children as React.ReactNode)).toContain(
        "Please enter a valid portion amount in g (> 0)."
      );

      // Editing the input clears inline error immediately
      (
        findByTestId(tree, "portion-quantity-input")!.onChangeText as (
          val: string
        ) => void
      )("150");
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "portion-input-error")).toBeNull();

      // Trigger error again with negative value, then clear via quick portion button & valid log
      (
        findByTestId(tree, "portion-quantity-input")!.onChangeText as (
          val: string
        ) => void
      )("-10");
      tree = renderWithHarness(MicroCheckInScreen, props);
      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "portion-input-error")).not.toBeNull();

      (findByTestId(tree, "portion-quick-btn-200")!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "portion-input-error")).toBeNull();

      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(findByTestId(tree, "portion-input-error")).toBeNull();
    });

    it("F12: exposes checkbox roles on exercises, button+selected state on preset/portion chips, and dynamic unit label on portion input", async () => {
      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(10);

      // Exercise rows expose checkbox role & checked state
      const firstExercise = emptyDay.exercises[0]!;
      let exerciseRow = findByLabel(tree, `Toggle Exercise ${firstExercise.name}`);
      expect(exerciseRow?.accessibilityRole).toBe("checkbox");
      expect(exerciseRow?.accessibilityState).toEqual({
        checked: false,
        disabled: false
      });

      (exerciseRow!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, props);

      exerciseRow = findByLabel(tree, `Toggle Exercise ${firstExercise.name}`);
      expect(exerciseRow?.accessibilityRole).toBe("checkbox");
      expect(exerciseRow?.accessibilityState).toEqual({
        checked: true,
        disabled: false
      });

      // Food preset chips & portion quick buttons expose button role & selected state
      const chickenChip = findByTestId(
        tree,
        "food-preset-chip-preset_chicken_breast"
      );
      const eggChip = findByTestId(tree, "food-preset-chip-preset_whole_egg");
      expect(chickenChip?.accessibilityRole).toBe("button");
      expect(chickenChip?.accessibilityState).toEqual({ selected: true });
      expect(eggChip?.accessibilityRole).toBe("button");
      expect(eggChip?.accessibilityState).toEqual({ selected: false });

      const quick150 = findByTestId(tree, "portion-quick-btn-150");
      const quick200 = findByTestId(tree, "portion-quick-btn-200");
      expect(quick150?.accessibilityRole).toBe("button");
      expect(quick150?.accessibilityState).toEqual({ selected: true });
      expect(quick200?.accessibilityRole).toBe("button");
      expect(quick200?.accessibilityState).toEqual({ selected: false });

      // Dynamic accessibilityLabel tracks selected preset unit
      expect(
        findByTestId(tree, "portion-quantity-input")?.accessibilityLabel
      ).toBe("Portion g input");

      (eggChip!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(
        findByTestId(tree, "food-preset-chip-preset_whole_egg")
          ?.accessibilityState
      ).toEqual({ selected: true });
      expect(
        findByTestId(tree, "portion-quantity-input")?.accessibilityLabel
      ).toBe("Portion eggs input");

      (
        findByTestId(tree, "food-preset-chip-preset_brown_rice")!
          .onPress as () => void
      )();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(
        findByTestId(tree, "portion-quantity-input")?.accessibilityLabel
      ).toBe("Portion cups input");

      (
        findByTestId(tree, "food-preset-chip-preset_milk_ml")!
          .onPress as () => void
      )();
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(
        findByTestId(tree, "portion-quantity-input")?.accessibilityLabel
      ).toBe("Portion ml input");
    });

    it("Pass 2 (F1, F2, F10): previews quick meal kcal, renders grouped Express Micro-Habits helper without hex fields, and preserves all 4 Zero-Egress disclosures", async () => {
      // HABIT_CARDS has no hardcoded accentColor hex strings
      expect(HABIT_CARDS).toHaveLength(3);
      for (const card of HABIT_CARDS) {
        expect("accentColor" in card).toBe(false);
      }

      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(10);

      // Quick Meal Log previews ~25% target calorie increment (min 330 kcal)
      const expectedPreviewKcal = Math.max(
        330,
        Math.round(emptyDay.targetCaloriesKcal * 0.25)
      );
      expect(hasText(tree, `~${expectedPreviewKcal} kcal/tap`)).toBe(true);

      // Express Workout shows tabular progress ring count before completion
      const workoutBtn = findByTestId(tree, "quick-workout-done-btn");
      expect(workoutBtn).not.toBeNull();
      expect(
        extractText(workoutBtn!.children as React.ReactNode)
      ).toContain(`0/${emptyDay.exercises.length}`);

      // Grouped Express Micro-Habits includes helper subtitle & all 3 habits
      expect(
        hasText(
          tree,
          "1-Tap Sign signs and locks today's daily proof directly."
        )
      ).toBe(true);
      expect(hasText(tree, "Cardio / Brisk Walk (10 mins)")).toBe(true);
      expect(hasText(tree, "Clean / Mindful Meal")).toBe(true);
      expect(hasText(tree, "Mobility & Recovery (10-min)")).toBe(true);

      // All 4 Zero-Egress disclosures & Step status accessibilityLabel preserved
      expect(hasText(tree, "On-Device Biometrics")).toBe(true);
      expect(
        hasText(
          tree,
          "Encrypted local buffer • Auto-purges after proof signing • 11:59 PM daily settlement reminder."
        )
      ).toBe(true);
      expect(
        hasText(
          tree,
          "Raw step counts stay strictly on-device and never leave to Supabase or L2."
        )
      ).toBe(true);
      expect(
        hasText(
          tree,
          "Manual entry tracked for personal progress (hardware pedometer required for step-only proof unlock)"
        )
      ).toBe(true);
      expect(
        hasText(tree, "Optional • Publishes pseudonym, streak & proof hash only")
      ).toBe(true);
      expect(findByLabel(tree, "Daily Step Counter Status")).not.toBeNull();

      // Core testIDs preserved
      expect(findByTestId(tree, "ephemeral-buffer-notice")).not.toBeNull();
      expect(findByTestId(tree, "checkin-mode-quick")).not.toBeNull();
      expect(findByTestId(tree, "checkin-mode-detailed")).not.toBeNull();
      expect(findByTestId(tree, "quick-checkin-panel")).not.toBeNull();
      expect(findByTestId(tree, "quick-nutrition-done-btn")).not.toBeNull();
      expect(findByTestId(tree, "quick-step-goal-card")).not.toBeNull();
      expect(findByTestId(tree, "checkin-share-feed-toggle")).not.toBeNull();
      expect(findByTestId(tree, "checkin-sign-proof-btn")).not.toBeNull();
      expect(findByTestId(tree, "checkin-status-step")).not.toBeNull();

      // Quick Meal tap increments tabular meal tally and reveals undo button
      (findByTestId(tree, "quick-nutrition-done-btn")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(hasText(tree, "1 meal logged")).toBe(true);
      expect(findByTestId(tree, "quick-nutrition-undo-btn")).not.toBeNull();
    });

    it("Pass 2 (F11): Detailed Workout Mark All shortcut completes all exercises, unlocks proof, and hides when complete or proof-locked", async () => {
      const onUpdateDailyPlan = vi.fn();
      const props: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 2,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onUpdateDailyPlan,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(10);

      // Mark All button visible while exercises are incomplete & proof unlocked
      const markAllBtn = findByTestId(tree, "detailed-workout-mark-all-btn");
      expect(markAllBtn).not.toBeNull();
      expect(markAllBtn?.accessibilityRole).toBe("button");
      expect(findByTestId(tree, "checkin-sign-proof-btn")?.disabled).toBe(true);

      // Tap Mark All -> completes all exercises, writes encrypted ticks, unlocks proof, hides button
      (markAllBtn!.onPress as () => void)();
      await flushMicrotasks(15);
      tree = renderWithHarness(MicroCheckInScreen, props);

      expect(findByTestId(tree, "detailed-workout-mark-all-btn")).toBeNull();
      expect(findByTestId(tree, "checkin-sign-proof-btn")?.disabled).toBe(false);
      expect(onUpdateDailyPlan).toHaveBeenCalledTimes(1);
      const updatedPlan = onUpdateDailyPlan.mock.calls[0]?.[0] as DailyPlan;
      expect(updatedPlan.exercises.every((ex) => ex.completed)).toBe(true);

      const buffered = await getDailyEphemeralLogBuffer();
      expect(buffered?.exerciseTicks).toHaveLength(emptyDay.exercises.length);
      expect(buffered?.exerciseTicks.every((t) => t.completed)).toBe(true);

      // When proof is already locked, Mark All remains hidden even with incomplete exercises
      resetHarness();
      const lockedTree = renderWithHarness(MicroCheckInScreen, {
        ...props,
        isProofSigned: true
      });
      expect(
        findByTestId(lockedTree, "detailed-workout-mark-all-btn")
      ).toBeNull();
    });

    it("DET-01: renders full logged food nutrient breakdown (kcal, P, C, F) without single-line truncation", async () => {
      const detailedProps: MicroCheckInScreenProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 2,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: emptyDay,
        cycleId,
        vaultSecretHex: TEST_SECRET,
        currentDateKey: "2026-11-21",
        initialCheckInMode: "detailed",
        initialStepCount: 0,
        initialStepSource: "manual-fallback",
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, detailedProps);
      await flushMicrotasks(10);

      // Select Low-Fat Milk (250ml -> 125 kcal, 8.5g P, 12.5g C, 4.5g F) and log it
      const milkChip = findByTestId(tree, "food-preset-chip-preset_milk_ml");
      expect(milkChip).not.toBeNull();
      (milkChip!.onPress as () => void)();
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      (findByLabel(tree, "Log Food Portion")!.onPress as () => void)();
      await flushMicrotasks(12);
      tree = renderWithHarness(MicroCheckInScreen, detailedProps);

      const buffer = await getDailyEphemeralLogBuffer();
      expect(buffer?.foodLogs).toHaveLength(1);
      const milkEntry = buffer!.foodLogs[0]!;

      const macrosNode = findByTestId(tree, `logged-food-macros-${milkEntry.id}`);
      expect(macrosNode).not.toBeNull();

      // Confirm no single-line truncation or ellipsis clipping
      const numberOfLines = macrosNode?.numberOfLines as number | undefined;
      expect(numberOfLines === undefined || numberOfLines > 1).toBe(true);
      expect(macrosNode?.ellipsizeMode).toBeUndefined();

      // Confirm full kcal, P, C, F breakdown is rendered
      const macrosText = extractText(macrosNode?.children as React.ReactNode);
      expect(macrosText).toContain("kcal");
      expect(macrosText).toContain("g P");
      expect(macrosText).toContain("g C");
      expect(macrosText).toContain("g F");
      expect(macrosText).toBe("+125 kcal • 8.5g P • 12.5g C • 4.5g F");

      // Confirm Remove button preserves testID and touch target hitSlop
      const removeBtn = findByTestId(tree, `remove-food-item-${milkEntry.id}`);
      expect(removeBtn).not.toBeNull();
      expect(removeBtn?.hitSlop).toBe(8);
    });
  });
});
