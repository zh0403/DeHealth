import {
  Address,
  AnonymizedFeedRecord,
  DEFAULT_BASELINE_BIOMETRICS
} from "@dehealth/shared";
import { Wallet } from "ethers";
import * as fs from "node:fs";
import * as path from "node:path";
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
      key === "children" ||
      key === "style" ||
      key === "contentContainerStyle" ||
      key === "refreshControl" ||
      key === "onPress" ||
      key === "onRefresh" ||
      key === "onChangeText" ||
      key === "onRequestClose" ||
      key === "accessibilityState" ||
      key === "accessibilityRole" ||
      key === "accessibilityLabel" ||
      key === "keyboardShouldPersistTaps" ||
      key === "numberOfLines" ||
      key === "ellipsizeMode" ||
      key === "selectable" ||
      key === "transparent" ||
      key === "animationType" ||
      key === "visible" ||
      key === "keyboardType" ||
      key === "placeholderTextColor" ||
      key === "testID" ||
      key === "secureTextEntry" ||
      key === "autoCapitalize" ||
      key === "autoCorrect" ||
      key === "tintColor" ||
      key === "colors" ||
      key === "progressBackgroundColor" ||
      key === "refreshing"
    ) {
      continue;
    }
    domProps[key] = value;
  }
  return domProps;
}

vi.mock("react-native", () => ({
  ActivityIndicator: (props: Record<string, unknown>) =>
    React.createElement("div", cleanProps(props)),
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
  RefreshControl: (props: Record<string, unknown>) =>
    React.createElement("div", {
      "data-refresh-control": "true",
      "data-refreshing": String(Boolean(props.refreshing))
    }),
  ScrollView: (props: Record<string, unknown>) =>
    React.createElement(
      "div",
      cleanProps(props),
      props.refreshControl as React.ReactNode,
      props.children as React.ReactNode
    ),
  FlatList: (props: Record<string, unknown>) => {
    const data = Array.isArray(props.data) ? (props.data as unknown[]) : [];
    const renderItem = props.renderItem as (info: {
      item: unknown;
      index: number;
    }) => React.ReactNode;
    const keyExtractor = props.keyExtractor as
      | ((item: unknown, index: number) => string)
      | undefined;
    const empty = props.ListEmptyComponent as React.ReactNode;
    return React.createElement(
      "div",
      cleanProps(props),
      props.refreshControl as React.ReactNode,
      data.length === 0
        ? empty
        : data.map((item, index) =>
            React.createElement(
              React.Fragment,
              { key: keyExtractor ? keyExtractor(item, index) : String(index) },
              renderItem({ item, index })
            )
          )
    );
  },
  TextInput: (props: Record<string, unknown>) =>
    React.createElement("input", cleanProps(props)),
  Linking: {
    openURL: vi.fn().mockResolvedValue(true)
  },
  AppState: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  },
  StatusBar: {
    currentHeight: 38
  },
  Platform: {
    OS: "android",
    select: <T,>(obj: { readonly android?: T; readonly default?: T }): T | undefined =>
      obj.android ?? obj.default
  },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  }
}));

import {
  resolveBottomSafeAreaInset,
  resolveTopSafeAreaInset
} from "../../App";
import { createSpotlightTargetRegistry } from "../components/AppWalkthroughModal";
import { StreakFlameHeader } from "../components/StreakFlameHeader";
import { AnonymizedFeedScreen } from "../screens/AnonymizedFeedScreen";
import { DashboardScreen } from "../screens/DashboardScreen";
import { MicroCheckInScreen } from "../screens/MicroCheckInScreen";
import { generate14DayPlan, MS_PER_DAY } from "../services/adaptivePlanEngine";
import {
  buildMondayFirstMonthGrid,
  buildMondayFirstWeekGrid,
  formatMonthYearLabel,
  formatShortMonthDay,
  formatWeekRangeLabel,
  MONDAY_FIRST_WEEKDAY_LABELS,
  shiftCalendarMonth,
  shiftCalendarWeek
} from "../services/cadenceCalendar";
import { setClipboardAdapterForTesting } from "../services/clipboardService";
import { DailyTargetAssessment } from "../services/profileEngine";
import {
  PedometerAdapter,
  resetPedometerAdapterForTesting,
  setPedometerAdapterForTesting,
  subscribeHardwareStepCount
} from "../services/sensorService";
import {
  AdaptiveStorage,
  formatLocalCalendarDateKey,
  makeDailyProofSignedKey,
  resetAdaptiveStorage,
  setAdaptiveStorage
} from "../storage/adaptiveStorage";
import { KeyValueStorageBackend } from "../storage/encryptedStorageAdapter";
import { getThemeForMode } from "../theme";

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

function renderWithHarness<P extends object>(
  Component: React.FC<P>,
  props: P
): React.ReactNode {
  harness.active = true;
  let tree: React.ReactNode = null;
  for (let pass = 0; pass < 10; pass += 1) {
    harness.stateIndex = 0;
    harness.refIndex = 0;
    harness.effectIndex = 0;
    harness.dirty = false;
    tree = Component(props);
    const toRun = harness.pending.splice(0, harness.pending.length);
    for (const run of toRun) {
      run();
    }
    if (!harness.dirty && harness.pending.length === 0) {
      break;
    }
  }
  harness.active = false;
  return tree;
}

function findElement(
  node: React.ReactNode,
  predicate: (elProps: Record<string, unknown>) => boolean
): Record<string, unknown> | null {
  if (!node || typeof node !== "object") {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    const props = (node.props ?? {}) as Record<string, unknown>;
    if (predicate(props)) {
      return props;
    }
    if (props.refreshControl) {
      const rcHit = findElement(props.refreshControl as React.ReactNode, predicate);
      if (rcHit) return rcHit;
    }
    if (typeof props.renderItem === "function" && Array.isArray(props.data)) {
      for (let index = 0; index < props.data.length; index += 1) {
        const rendered = (
          props.renderItem as (info: { item: unknown; index: number }) => React.ReactNode
        )({ item: props.data[index], index });
        const itemHit = findElement(rendered, predicate);
        if (itemHit) return itemHit;
      }
    }
    if (props.children !== undefined) {
      return findElement(props.children as React.ReactNode, predicate);
    }
  }
  return null;
}

function extractText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") {
    return "";
  }
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (React.isValidElement(node)) {
    const props = (node.props ?? {}) as Record<string, unknown>;
    if (typeof props.renderItem === "function" && Array.isArray(props.data)) {
      return (props.data as unknown[])
        .map((item, index) =>
          extractText(
            (props.renderItem as (info: { item: unknown; index: number }) => React.ReactNode)({
              item,
              index
            })
          )
        )
        .join(" ");
    }
    return extractText(props.children as React.ReactNode);
  }
  return "";
}

async function flushMicrotasks(rounds: number = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

const TEST_ADDRESS = "0x1234567890abcdef1234567890abcdef1234abcd" as Address;
const TEST_GATE_ADDRESS = "0x0000000000000000000000000000000000001234" as Address;
const TEST_VAULT_SECRET_HEX =
  "0x1111111111111111111111111111111111111111111111111111111111111111";

function createInMemoryStorageBackend(): KeyValueStorageBackend {
  const store = new Map<string, string>();
  return {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: async (key: string) => {
      store.delete(key);
    }
  };
}
const BASE_ASSESSMENT: DailyTargetAssessment = {
  fitnessTier: "balanced-conditioning",
  baselineSteps: 8000,
  adjustedSteps: 5600,
  baselineActiveMinutes: 35,
  adjustedActiveMinutes: 25,
  isFatigueScaled: true,
  hoursSinceLastLog: 54,
  scalingFactorApplied: 0.7
};

describe("UI/UX Polish & Device Sync Batch 1 Regressions", () => {
  beforeEach(() => {
    resetHarness();
    resetPedometerAdapterForTesting();
    resetAdaptiveStorage();
  });

  afterEach(() => {
    resetHarness();
    resetPedometerAdapterForTesting();
    resetAdaptiveStorage();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("1. OS-adaptive top & bottom safe-area insets", () => {
    it("returns exact Android status-bar height and 0 on iOS, Web, or headless runtimes", () => {
      expect(resolveTopSafeAreaInset("android", 38)).toBe(38);
      expect(resolveTopSafeAreaInset("android", undefined)).toBe(0);
      expect(resolveTopSafeAreaInset("android", null)).toBe(0);
      expect(resolveTopSafeAreaInset("android", -4)).toBe(0);
      expect(resolveTopSafeAreaInset("ios", 44)).toBe(0);
      expect(resolveTopSafeAreaInset("web", 24)).toBe(0);
    });

    it("resolves Android bottom navigation inset cleanly without double-padding non-edge-to-edge devices", () => {
      // Edge-to-edge Android with 3-button nav bar (48dp)
      expect(
        resolveBottomSafeAreaInset({
          platformOs: "android",
          screenHeight: 904,
          windowHeight: 856,
          statusBarCurrentHeight: 38,
          rootLayoutHeight: 904
        })
      ).toBe(48);

      // Edge-to-edge Android where window excludes both status bar (38) and 3-button nav bar (48)
      expect(
        resolveBottomSafeAreaInset({
          platformOs: "android",
          screenHeight: 904,
          windowHeight: 818,
          statusBarCurrentHeight: 38,
          rootLayoutHeight: 904
        })
      ).toBe(48);

      // Edge-to-edge Android 15 where window === screen -> safe gesture-bar floor (24dp)
      expect(
        resolveBottomSafeAreaInset({
          platformOs: "android",
          screenHeight: 904,
          windowHeight: 904,
          statusBarCurrentHeight: 38,
          rootLayoutHeight: 904
        })
      ).toBe(24);

      // Classic non-edge-to-edge Android where OS already reserves 48dp below root view -> 0
      expect(
        resolveBottomSafeAreaInset({
          platformOs: "android",
          screenHeight: 904,
          windowHeight: 856,
          statusBarCurrentHeight: 38,
          rootLayoutHeight: 856
        })
      ).toBe(0);

      // iOS, Web, and headless environments return 0
      expect(
        resolveBottomSafeAreaInset({
          platformOs: "ios",
          screenHeight: 844,
          windowHeight: 810,
          rootLayoutHeight: 844
        })
      ).toBe(0);
      expect(
        resolveBottomSafeAreaInset({
          platformOs: "web",
          screenHeight: 900,
          windowHeight: 850,
          rootLayoutHeight: 900
        })
      ).toBe(0);
    });
  });

  describe("2. Monday-first collapsible 7-day <-> Month consistency calendar", () => {
    it("always orders 7-day default grid Monday..Sunday even for a Thursday cycle start and highlights cycle start", () => {
      // Thursday, Nov 26, 2026 (noon UTC) -> Day 1 is Thu Nov 26; Today is Wed Dec 2, 2026
      const thuStartMs = Date.UTC(2026, 10, 26, 12, 0, 0);
      const wedTodayMs = Date.UTC(2026, 11, 2, 12, 0, 0);
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, thuStartMs);
      const signedMap = {
        [makeDailyProofSignedKey(cycle.id, 0)]: true, // Thu Nov 26
        [makeDailyProofSignedKey(cycle.id, 6)]: true // Wed Dec 2
      };

      const weekGrid = buildMondayFirstWeekGrid(cycle, wedTodayMs, signedMap);
      expect(weekGrid).toHaveLength(7);
      expect(weekGrid.map((c) => c.weekdayLabel)).toEqual([
        ...MONDAY_FIRST_WEEKDAY_LABELS
      ]);
      expect(weekGrid[0]!.weekdayLabel).toBe("Mon");
      expect(weekGrid[0]!.date).toBe("2026-11-30");
      expect(weekGrid[6]!.weekdayLabel).toBe("Sun");
      expect(weekGrid[6]!.date).toBe("2026-12-06");
      expect(weekGrid[2]!.isToday).toBe(true);
      expect(weekGrid[2]!.isCompleted).toBe(true);
      expect(weekGrid[3]!.isFuture).toBe(true);

      const novMonthGrid = buildMondayFirstMonthGrid({
        year: 2026,
        month: 10, // November 2026
        cycle,
        nowMs: wedTodayMs,
        proofSignedMap: signedMap
      });
      expect(novMonthGrid.length).toBeGreaterThanOrEqual(4);
      for (const row of novMonthGrid) {
        expect(row).toHaveLength(7);
        expect(row[0]!.weekdayLabel).toBe("Mon");
        expect(row[6]!.weekdayLabel).toBe("Sun");
      }
      const flatNov = novMonthGrid.flat();
      const startCell = flatNov.find((c) => c.date === "2026-11-26");
      expect(startCell).toBeDefined();
      expect(startCell!.isCycleStart).toBe(true);
      expect(startCell!.isCompleted).toBe(true);

      expect(formatShortMonthDay("2026-11-26")).toBe("Nov 26");
      expect(formatMonthYearLabel(2026, 11)).toBe("December 2026");
      expect(shiftCalendarMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
      expect(shiftCalendarMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });
    });

    it("toggles between collapsed Mon-Sun week view and navigable Month view on DashboardScreen", () => {
      const startMs = Date.UTC(2026, 10, 27, 12, 0, 0); // Friday Nov 27
      const todayMs = startMs + 2 * MS_PER_DAY; // Sunday Nov 29
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, startMs);
      const props = {
        streakCount: 2,
        tokenBalanceDht: "20.0",
        lastProofHash: null,
        targetAssessment: BASE_ASSESSMENT,
        activeCycle: cycle,
        currentTimestampMs: todayMs,
        userAddress: TEST_ADDRESS
      };

      let tree = renderWithHarness(DashboardScreen, props);
      expect(findElement(tree, (p) => p.testID === "cadence-week-grid")).not.toBeNull();
      expect(findElement(tree, (p) => p.testID === "cadence-month-grid")).toBeNull();
      expect(extractText(tree)).toContain("Cycle Start: Nov 27");
      expect(extractText(tree)).not.toContain("🔥");
      expect(
        findElement(tree, (p) => p.testID === "cadence-cycle-start-marker")
      ).not.toBeNull();

      // Expand to Month view
      const toggleBtn = findElement(tree, (p) => p.testID === "cadence-view-toggle");
      expect(toggleBtn).not.toBeNull();
      (toggleBtn!.onPress as () => void)();

      tree = renderWithHarness(DashboardScreen, props);
      expect(findElement(tree, (p) => p.testID === "cadence-month-grid")).not.toBeNull();
      expect(
        extractText(
          findElement(tree, (p) => p.testID === "cadence-month-label")?.children as React.ReactNode
        )
      ).toBe("November 2026");

      // Navigate next month -> December 2026, then prev month -> November 2026
      (
        findElement(tree, (p) => p.testID === "cadence-next-month")!.onPress as () => void
      )();
      tree = renderWithHarness(DashboardScreen, props);
      expect(
        extractText(
          findElement(tree, (p) => p.testID === "cadence-month-label")?.children as React.ReactNode
        )
      ).toBe("December 2026");

      (
        findElement(tree, (p) => p.testID === "cadence-prev-month")!.onPress as () => void
      )();
      tree = renderWithHarness(DashboardScreen, props);
      expect(
        extractText(
          findElement(tree, (p) => p.testID === "cadence-month-label")?.children as React.ReactNode
        )
      ).toBe("November 2026");

      // Collapse back to 7-day Week view
      (
        findElement(tree, (p) => p.testID === "cadence-view-toggle")!.onPress as () => void
      )();
      tree = renderWithHarness(DashboardScreen, props);
      expect(findElement(tree, (p) => p.testID === "cadence-week-grid")).not.toBeNull();
      expect(findElement(tree, (p) => p.testID === "cadence-month-grid")).toBeNull();
    });

    it("locks cadence-view-toggle in Row 1 and Cycle Start / Days Active in Row 2 across both Week and Month views", () => {
      const startMs = Date.UTC(2026, 10, 27, 12, 0, 0);
      const todayMs = startMs + 2 * MS_PER_DAY;
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, startMs);
      const props = {
        streakCount: 5,
        tokenBalanceDht: "50.0",
        lastProofHash: null,
        targetAssessment: BASE_ASSESSMENT,
        activeCycle: cycle,
        currentTimestampMs: todayMs,
        userAddress: TEST_ADDRESS
      };

      const assertTwoTierHeader = (tree: React.ReactNode, expectedToggleLabel: string): void => {
        const row1 = findElement(tree, (p) => p.testID === "cadence-header-row-1");
        const row2 = findElement(tree, (p) => p.testID === "cadence-header-row-2");
        expect(row1).not.toBeNull();
        expect(row2).not.toBeNull();

        // Row 1 holds title + pinned toggle pill only (no Days Active / Cycle Start)
        const toggleInRow1 = findElement(
          row1!.children as React.ReactNode,
          (p) => p.testID === "cadence-view-toggle"
        );
        expect(toggleInRow1).not.toBeNull();
        expect(extractText(toggleInRow1!.children as React.ReactNode)).toContain(
          expectedToggleLabel
        );
        expect(
          findElement(
            row1!.children as React.ReactNode,
            (p) => p.testID === "cadence-days-active-badge"
          )
        ).toBeNull();

        // Row 2 holds Cycle Start pill + Days Active badge
        expect(
          findElement(
            row2!.children as React.ReactNode,
            (p) => p.testID === "cadence-cycle-start-pill"
          )
        ).not.toBeNull();
        const daysActiveInRow2 = findElement(
          row2!.children as React.ReactNode,
          (p) => p.testID === "cadence-days-active-badge"
        );
        expect(daysActiveInRow2).not.toBeNull();
        expect(extractText(daysActiveInRow2!.children as React.ReactNode)).toContain(
          "5 Days Active"
        );
      };

      // Collapsed Week view
      let tree = renderWithHarness(DashboardScreen, props);
      assertTwoTierHeader(tree, "Month");

      // Expanded Month view
      (
        findElement(tree, (p) => p.testID === "cadence-view-toggle")!.onPress as () => void
      )();
      tree = renderWithHarness(DashboardScreen, props);
      assertTwoTierHeader(tree, "Week");
    });

    it("shifts calendar weeks across month/year boundaries and navigates prev/next week on DashboardScreen without moving the header toggle", () => {
      // Pure helper checks across month & year boundaries
      expect(shiftCalendarWeek("2026-11-30", 1)).toBe("2026-12-07");
      expect(shiftCalendarWeek("2026-11-30", -1)).toBe("2026-11-23");
      expect(shiftCalendarWeek("2026-12-28", 1)).toBe("2027-01-04");
      expect(shiftCalendarWeek("2027-01-04", -1)).toBe("2026-12-28");
      expect(
        formatWeekRangeLabel([
          { date: "2026-11-30" },
          { date: "2026-12-06" }
        ])
      ).toBe("30 11 2026 - 06 12 2026");
      expect(
        formatWeekRangeLabel([
          { date: "2026-12-28" },
          { date: "2027-01-03" }
        ])
      ).toBe("28 12 2026 - 03 01 2027");

      // DashboardScreen Week view navigation: start Thu Nov 26, today Wed Dec 2 (Mon Nov 30 – Sun Dec 6)
      const thuStartMs = Date.UTC(2026, 10, 26, 12, 0, 0);
      const wedTodayMs = Date.UTC(2026, 11, 2, 12, 0, 0);
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, thuStartMs);
      const signedMap = {
        [makeDailyProofSignedKey(cycle.id, 0)]: true, // Thu Nov 26
        [makeDailyProofSignedKey(cycle.id, 6)]: true // Wed Dec 2
      };
      const props = {
        streakCount: 2,
        tokenBalanceDht: "20.0",
        lastProofHash: null,
        targetAssessment: BASE_ASSESSMENT,
        activeCycle: cycle,
        currentTimestampMs: wedTodayMs,
        proofSignedMap: signedMap,
        userAddress: TEST_ADDRESS
      };

      let tree = renderWithHarness(DashboardScreen, props);
      expect(
        extractText(
          findElement(tree, (p) => p.testID === "cadence-week-range-label")
            ?.children as React.ReactNode
        )
      ).toBe("30 11 2026 - 06 12 2026");
      expect(
        findElement(tree, (p) => p.testID === "cadence-day-2026-12-02")
      ).not.toBeNull();
      expect(
        findElement(tree, (p) => p.testID === "cadence-cycle-start-marker")
      ).toBeNull();

      // Navigate previous week -> Mon Nov 23 – Sun Nov 29 (reveals Cycle Start Thu Nov 26)
      (
        findElement(tree, (p) => p.testID === "cadence-prev-week")!
          .onPress as () => void
      )();
      tree = renderWithHarness(DashboardScreen, props);
      expect(
        extractText(
          findElement(tree, (p) => p.testID === "cadence-week-range-label")
            ?.children as React.ReactNode
        )
      ).toBe("23 11 2026 - 29 11 2026");
      expect(
        findElement(tree, (p) => p.testID === "cadence-day-2026-11-26")
      ).not.toBeNull();
      expect(
        findElement(tree, (p) => p.testID === "cadence-cycle-start-marker")
      ).not.toBeNull();

      // Navigate forward 2 weeks -> Mon Dec 7 – Sun Dec 13
      (
        findElement(tree, (p) => p.testID === "cadence-next-week")!
          .onPress as () => void
      )();
      tree = renderWithHarness(DashboardScreen, props);
      (
        findElement(tree, (p) => p.testID === "cadence-next-week")!
          .onPress as () => void
      )();
      tree = renderWithHarness(DashboardScreen, props);
      expect(
        extractText(
          findElement(tree, (p) => p.testID === "cadence-week-range-label")
            ?.children as React.ReactNode
        )
      ).toBe("07 12 2026 - 13 12 2026");
      expect(
        findElement(tree, (p) => p.testID === "cadence-day-2026-12-07")
      ).not.toBeNull();

      // Header Row 1 toggle remains stationary throughout week navigation
      const row1 = findElement(tree, (p) => p.testID === "cadence-header-row-1");
      expect(row1).not.toBeNull();
      expect(
        findElement(
          row1!.children as React.ReactNode,
          (p) => p.testID === "cadence-view-toggle"
        )
      ).not.toBeNull();
    });
  });

  describe("3. Android watchStepCount live hardware pedometer fallback", () => {
    it("accumulates incremental deltas without double-counting cumulative watcher totals and cleans up on unsubscribe", async () => {
      let emitSteps: ((result: { readonly steps: number }) => void) | null = null;
      const removeSpy = vi.fn();

      const androidAdapter: PedometerAdapter = {
        isAvailableAsync: vi.fn().mockResolvedValue(true),
        getPermissionsAsync: vi.fn().mockResolvedValue({ granted: true, status: "granted" }),
        getStepCountAsync: vi
          .fn()
          .mockRejectedValue(new Error("Getting step count for date range is not supported on Android")),
        watchStepCount: vi.fn((cb) => {
          emitSteps = cb;
          return { remove: removeSpy };
        })
      };
      setPedometerAdapterForTesting(androidAdapter);

      const updates: Array<{ total: number; delta: number }> = [];
      const handle = await subscribeHardwareStepCount({
        baselineHardwareSteps: 1000,
        onStepUpdate: (total, delta) => {
          updates.push({ total, delta });
        }
      });

      expect(handle.source).toBe("hardware");
      expect(handle.mode).toBe("live-watcher");
      expect(handle.initialSteps).toBe(1000);
      expect(emitSteps).not.toBeNull();

      // Cumulative watcher ticks: 15 -> +15 (1015), 40 -> +25 (1040), 40 -> +0 (ignored), 20 -> +0 (ignored), 55 -> +15 (1055)
      emitSteps!({ steps: 15 });
      emitSteps!({ steps: 40 });
      emitSteps!({ steps: 40 });
      emitSteps!({ steps: 20 });
      emitSteps!({ steps: 55 });

      expect(updates).toEqual([
        { total: 1015, delta: 15 },
        { total: 1040, delta: 25 },
        { total: 1055, delta: 15 }
      ]);

      handle.unsubscribe();
      expect(removeSpy).toHaveBeenCalledTimes(1);

      // Post-unsubscribe emissions are ignored cleanly
      emitSteps!({ steps: 100 });
      expect(updates).toHaveLength(3);
    });

    it("activates Live Hardware Pedometer in MicroCheckInScreen when Android getStepCountAsync fails and unsubscribes on unmount", async () => {
      let emitSteps: ((result: { readonly steps: number }) => void) | null = null;
      const removeSpy = vi.fn();

      setPedometerAdapterForTesting({
        isAvailableAsync: vi.fn().mockResolvedValue(true),
        getPermissionsAsync: vi.fn().mockResolvedValue({ granted: true, status: "granted" }),
        getStepCountAsync: vi.fn().mockRejectedValue(new Error("Unsupported on Android")),
        watchStepCount: vi.fn((cb) => {
          emitSteps = cb;
          return { remove: removeSpy };
        })
      });

      const wallet = Wallet.createRandom();
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
      const todayKey = formatLocalCalendarDateKey();
      const props = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: cycle.dailyPlans[0]!,
        cycleId: cycle.id,
        dailyStepGoal: 5000,
        currentDateKey: todayKey,
        initialEphemeralBuffer: {
          dateKey: todayKey,
          cycleId: cycle.id,
          dayNumber: 1,
          foodLogs: [],
          exerciseTicks: [],
          stepLogs: [
            {
              id: "hw_prev",
              steps: 4950,
              source: "hardware" as const,
              recordedAtMs: Date.now() - 60_000
            }
          ],
          updatedAtMs: Date.now() - 60_000
        },
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(20);
      tree = renderWithHarness(MicroCheckInScreen, props);

      const textBeforeWalk = extractText(tree);
      expect(textBeforeWalk).toContain("Live Hardware Pedometer");
      expect(textBeforeWalk).toContain("4,950 / 5,000");
      expect(emitSteps).not.toBeNull();

      // Walk 60 steps -> reaches 5,010 hardware steps -> unlocks step-only Daily Proof
      emitSteps!({ steps: 60 });
      tree = renderWithHarness(MicroCheckInScreen, props);
      const textAfterWalk = extractText(tree);
      expect(textAfterWalk).toContain("5,010 / 5,000");
      const signBtn = findElement(tree, (p) => p.testID === "checkin-sign-proof-btn");
      expect(signBtn!.disabled).toBe(false);

      // Unmount cleans up native watchStepCount subscription
      resetHarness();
      expect(removeSpy).toHaveBeenCalledTimes(1);
    });

    it("prevents +1 ghost steps across repeated refreshes and Android initial-attach ticks while preserving real walking increments", async () => {
      const callbacks: Array<(result: { readonly steps: number }) => void> = [];
      const removeSpy = vi.fn();
      const watchSpy = vi.fn((cb: (result: { readonly steps: number }) => void) => {
        callbacks.push(cb);
        // Simulate Android TYPE_STEP_COUNTER firing an immediate spurious `steps: 1` attach tick
        cb({ steps: 1 });
        return { remove: removeSpy };
      });

      setPedometerAdapterForTesting({
        isAvailableAsync: vi.fn().mockResolvedValue(true),
        getPermissionsAsync: vi.fn().mockResolvedValue({ granted: true, status: "granted" }),
        getStepCountAsync: vi.fn().mockRejectedValue(new Error("Unsupported on Android")),
        watchStepCount: watchSpy
      });

      // 1. Service-level verification: immediate attach `steps: 1` adds 0 ghost steps,
      //    while subsequent real walking ticks (`2`, `5`, `12`) accumulate exact deltas.
      const serviceUpdates: Array<{ total: number; delta: number }> = [];
      const sub = await subscribeHardwareStepCount({
        baselineHardwareSteps: 200,
        onStepUpdate: (total, delta) => {
          serviceUpdates.push({ total, delta });
        }
      });
      expect(serviceUpdates).toEqual([]);
      const latestCb = callbacks[callbacks.length - 1]!;
      latestCb({ steps: 2 });
      latestCb({ steps: 5 });
      latestCb({ steps: 12 });
      expect(serviceUpdates).toEqual([
        { total: 201, delta: 1 },
        { total: 204, delta: 3 },
        { total: 211, delta: 7 }
      ]);
      sub.unsubscribe();

      // 2. MicroCheckInScreen verification: pull-to-refresh keeps active live watcher attached
      //    (does not re-subscribe or add +1) and simulated remount with attach tick adds 0.
      watchSpy.mockClear();
      callbacks.length = 0;

      const wallet = Wallet.createRandom();
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
      const todayKey = formatLocalCalendarDateKey();
      const onRefresh = vi.fn().mockResolvedValue(undefined);
      const props = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: cycle.dailyPlans[0]!,
        cycleId: cycle.id,
        dailyStepGoal: 5000,
        currentDateKey: todayKey,
        initialEphemeralBuffer: {
          dateKey: todayKey,
          cycleId: cycle.id,
          dayNumber: 1,
          foodLogs: [],
          exerciseTicks: [],
          stepLogs: [
            {
              id: "hw_base",
              steps: 350,
              source: "hardware" as const,
              recordedAtMs: Date.now() - 30_000
            }
          ],
          updatedAtMs: Date.now() - 30_000
        },
        onRefresh,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(20);
      tree = renderWithHarness(MicroCheckInScreen, props);

      expect(watchSpy).toHaveBeenCalledTimes(1);
      expect(extractText(tree)).toContain("Live Hardware Pedometer");
      expect(extractText(tree)).toContain("350 / 5,000");

      // Trigger 3 consecutive pull-to-refreshes -> must NOT re-subscribe or increment steps
      for (let i = 0; i < 3; i += 1) {
        const rc = findElement(tree, (p) => p.testID === "checkin-refresh-control");
        expect(rc).not.toBeNull();
        (rc!.onRefresh as () => void)();
        await flushMicrotasks(12);
        tree = renderWithHarness(MicroCheckInScreen, props);
      }
      expect(onRefresh).toHaveBeenCalledTimes(3);
      expect(watchSpy).toHaveBeenCalledTimes(1);
      expect(extractText(tree)).toContain("350 / 5,000");

      // Genuine walking still increments accurately after refreshes (+14 real steps from offset 1 -> 15)
      callbacks[0]!({ steps: 15 });
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(extractText(tree)).toContain("364 / 5,000");

      // Simulated unmount + remount (with persisted baseline 364 + immediate Android `steps: 1` tick) adds 0 ghost steps
      resetHarness();
      const remountProps = {
        ...props,
        initialEphemeralBuffer: {
          ...props.initialEphemeralBuffer,
          stepLogs: [
            {
              id: "hw_after_walk",
              steps: 364,
              source: "hardware" as const,
              recordedAtMs: Date.now()
            }
          ]
        }
      };
      tree = renderWithHarness(MicroCheckInScreen, remountProps);
      await flushMicrotasks(20);
      tree = renderWithHarness(MicroCheckInScreen, remountProps);
      expect(extractText(tree)).toContain("364 / 5,000");
    });

    it("cancels pending debounced hardware step persist when daily proof signing purges the buffer", async () => {
      vi.useFakeTimers();
      let emitSteps: ((result: { readonly steps: number }) => void) | null = null;
      const removeSpy = vi.fn();

      setPedometerAdapterForTesting({
        isAvailableAsync: vi.fn().mockResolvedValue(true),
        getPermissionsAsync: vi.fn().mockResolvedValue({ granted: true, status: "granted" }),
        getStepCountAsync: vi.fn().mockRejectedValue(new Error("Unsupported on Android")),
        watchStepCount: vi.fn((cb) => {
          emitSteps = cb;
          return { remove: removeSpy };
        })
      });

      const storage = new AdaptiveStorage(
        TEST_VAULT_SECRET_HEX,
        createInMemoryStorageBackend()
      );
      setAdaptiveStorage(storage);
      const recordSpy = vi.spyOn(storage, "recordEphemeralStepLog");
      const purgeSpy = vi.spyOn(storage, "purgeDailyEphemeralLogBuffer");

      const wallet = Wallet.createRandom();
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
      const day1Key = "2026-12-01";
      const props = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        vaultSecretHex: TEST_VAULT_SECRET_HEX,
        dailyPlan: cycle.dailyPlans[0]!,
        cycleId: cycle.id,
        dailyStepGoal: 5000,
        currentDateKey: day1Key,
        initialEphemeralBuffer: {
          dateKey: day1Key,
          cycleId: cycle.id,
          dayNumber: 1,
          foodLogs: [],
          exerciseTicks: [],
          stepLogs: [
            {
              id: "hw_seed",
              steps: 4950,
              source: "hardware" as const,
              recordedAtMs: Date.now() - 10_000
            }
          ],
          updatedAtMs: Date.now() - 10_000
        },
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(20);
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(emitSteps).not.toBeNull();

      // Emit steps to cross 5,000 goal and arm the 1,200ms debounce timer
      emitSteps!({ steps: 60 });
      tree = renderWithHarness(MicroCheckInScreen, props);
      vi.advanceTimersByTime(500);
      expect(recordSpy).not.toHaveBeenCalled();

      // Complete daily proof signing & buffer purge before debounce fires
      const signBtn = findElement(tree, (p) => p.testID === "checkin-sign-proof-btn");
      expect(signBtn).not.toBeNull();
      expect(signBtn!.disabled).toBe(false);
      await (signBtn!.onPress as () => Promise<void>)();
      await flushMicrotasks(25);
      tree = renderWithHarness(MicroCheckInScreen, props);

      // Advance well past the debounce window -> cancelled payload must never write
      vi.advanceTimersByTime(5000);
      await flushMicrotasks(20);

      expect(purgeSpy).toHaveBeenCalledTimes(1);
      expect(recordSpy).not.toHaveBeenCalled();
      expect(await storage.getDailyEphemeralLogBuffer()).toBeNull();
    });

    it("unsubscribes hardware watcher immediately on proof-sign purge and ignores post-purge ticks without re-subscribing", async () => {
      vi.useFakeTimers();
      let emitSteps: ((result: { readonly steps: number }) => void) | null = null;
      const removeSpy = vi.fn();
      const watchSpy = vi.fn((cb: (result: { readonly steps: number }) => void) => {
        emitSteps = cb;
        return { remove: removeSpy };
      });

      setPedometerAdapterForTesting({
        isAvailableAsync: vi.fn().mockResolvedValue(true),
        getPermissionsAsync: vi.fn().mockResolvedValue({ granted: true, status: "granted" }),
        getStepCountAsync: vi.fn().mockRejectedValue(new Error("Unsupported on Android")),
        watchStepCount: watchSpy
      });

      const storage = new AdaptiveStorage(
        TEST_VAULT_SECRET_HEX,
        createInMemoryStorageBackend()
      );
      setAdaptiveStorage(storage);
      const recordSpy = vi.spyOn(storage, "recordEphemeralStepLog");

      const wallet = Wallet.createRandom();
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
      const day1Key = "2026-12-01";
      const props = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 2,
        currentNonce: 0n,
        signer: wallet,
        vaultSecretHex: TEST_VAULT_SECRET_HEX,
        dailyPlan: cycle.dailyPlans[0]!,
        cycleId: cycle.id,
        dailyStepGoal: 5000,
        currentDateKey: day1Key,
        initialEphemeralBuffer: {
          dateKey: day1Key,
          cycleId: cycle.id,
          dayNumber: 1,
          foodLogs: [],
          exerciseTicks: [],
          stepLogs: [
            {
              id: "hw_seed_post_purge",
              steps: 4950,
              source: "hardware" as const,
              recordedAtMs: Date.now() - 10_000
            }
          ],
          updatedAtMs: Date.now() - 10_000
        },
        onRefresh: vi.fn().mockResolvedValue(undefined),
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(20);
      tree = renderWithHarness(MicroCheckInScreen, props);
      expect(watchSpy).toHaveBeenCalledTimes(1);
      expect(emitSteps).not.toBeNull();

      emitSteps!({ steps: 60 });
      tree = renderWithHarness(MicroCheckInScreen, props);

      const signBtn = findElement(tree, (p) => p.testID === "checkin-sign-proof-btn");
      await (signBtn!.onPress as () => Promise<void>)();
      await flushMicrotasks(25);
      tree = renderWithHarness(MicroCheckInScreen, props);

      // Watcher must already be torn down once
      expect(removeSpy).toHaveBeenCalledTimes(1);

      // Simulate late/spurious native ticks after purge & pull-to-refresh while signed
      emitSteps!({ steps: 150 });
      emitSteps!({ steps: 320 });
      const rc = findElement(tree, (p) => p.testID === "checkin-refresh-control");
      (rc!.onRefresh as () => void)();
      await flushMicrotasks(20);
      tree = renderWithHarness(MicroCheckInScreen, props);

      vi.advanceTimersByTime(5000);
      await flushMicrotasks(20);

      expect(watchSpy).toHaveBeenCalledTimes(1);
      expect(recordSpy).not.toHaveBeenCalled();
      expect(await storage.getDailyEphemeralLogBuffer()).toBeNull();
    });

    it("re-purges stale step data if an in-flight recordEphemeralStepLog write settles after proof-sign purge", async () => {
      vi.useFakeTimers();
      let emitSteps: ((result: { readonly steps: number }) => void) | null = null;
      const removeSpy = vi.fn();

      setPedometerAdapterForTesting({
        isAvailableAsync: vi.fn().mockResolvedValue(true),
        getPermissionsAsync: vi.fn().mockResolvedValue({ granted: true, status: "granted" }),
        getStepCountAsync: vi.fn().mockRejectedValue(new Error("Unsupported on Android")),
        watchStepCount: vi.fn((cb) => {
          emitSteps = cb;
          return { remove: removeSpy };
        })
      });

      const storage = new AdaptiveStorage(
        TEST_VAULT_SECRET_HEX,
        createInMemoryStorageBackend()
      );
      setAdaptiveStorage(storage);

      const originalRecord = storage.recordEphemeralStepLog.bind(storage);
      let releaseInFlightWrite: (() => void) | null = null;
      const recordSpy = vi
        .spyOn(storage, "recordEphemeralStepLog")
        .mockImplementationOnce(async (params) => {
          await new Promise<void>((resolve) => {
            releaseInFlightWrite = resolve;
          });
          // Simulate the stale write completing *after* the initial purge ran
          return originalRecord(params);
        });

      const wallet = Wallet.createRandom();
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
      const day1Key = "2026-12-01";
      const props = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        vaultSecretHex: TEST_VAULT_SECRET_HEX,
        dailyPlan: cycle.dailyPlans[0]!,
        cycleId: cycle.id,
        dailyStepGoal: 5000,
        currentDateKey: day1Key,
        initialEphemeralBuffer: {
          dateKey: day1Key,
          cycleId: cycle.id,
          dayNumber: 1,
          foodLogs: [],
          exerciseTicks: [],
          stepLogs: [
            {
              id: "hw_inflight_seed",
              steps: 4950,
              source: "hardware" as const,
              recordedAtMs: Date.now() - 10_000
            }
          ],
          updatedAtMs: Date.now() - 10_000
        },
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      let tree = renderWithHarness(MicroCheckInScreen, props);
      await flushMicrotasks(20);
      tree = renderWithHarness(MicroCheckInScreen, props);

      // Emit steps and advance debounce so recordEphemeralStepLog is now in flight
      emitSteps!({ steps: 60 });
      tree = renderWithHarness(MicroCheckInScreen, props);
      vi.advanceTimersByTime(1500);
      await flushMicrotasks(10);
      expect(recordSpy).toHaveBeenCalledTimes(1);
      expect(releaseInFlightWrite).not.toBeNull();

      // Complete daily proof signing & initial purge while the write is still in flight
      const signBtn = findElement(tree, (p) => p.testID === "checkin-sign-proof-btn");
      await (signBtn!.onPress as () => Promise<void>)();
      await flushMicrotasks(25);
      tree = renderWithHarness(MicroCheckInScreen, props);

      // Release the stale in-flight write so it lands after the initial purge
      releaseInFlightWrite!();
      await flushMicrotasks(30);

      // Epoch guard must detect the purge occurred mid-flight and re-purge stale data
      expect(await storage.getDailyEphemeralLogBuffer()).toBeNull();
    });

    it("flushes pending hardware steps strictly under Day 1's captured dateKey on midnight rollover", async () => {
      vi.useFakeTimers();
      let emitSteps: ((result: { readonly steps: number }) => void) | null = null;
      const removeSpy = vi.fn();

      setPedometerAdapterForTesting({
        isAvailableAsync: vi.fn().mockResolvedValue(true),
        getPermissionsAsync: vi.fn().mockResolvedValue({ granted: true, status: "granted" }),
        getStepCountAsync: vi.fn().mockRejectedValue(new Error("Unsupported on Android")),
        watchStepCount: vi.fn((cb) => {
          emitSteps = cb;
          return { remove: removeSpy };
        })
      });

      const storage = new AdaptiveStorage(
        TEST_VAULT_SECRET_HEX,
        createInMemoryStorageBackend()
      );
      setAdaptiveStorage(storage);
      const recordSpy = vi.spyOn(storage, "recordEphemeralStepLog");

      const wallet = Wallet.createRandom();
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
      const day1Key = "2026-12-01";
      const day2Key = "2026-12-02";

      const day1Props = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 1,
        currentNonce: 0n,
        signer: wallet,
        vaultSecretHex: TEST_VAULT_SECRET_HEX,
        dailyPlan: cycle.dailyPlans[0]!,
        cycleId: cycle.id,
        dailyStepGoal: 5000,
        currentDateKey: day1Key,
        initialEphemeralBuffer: {
          dateKey: day1Key,
          cycleId: cycle.id,
          dayNumber: 1,
          foodLogs: [],
          exerciseTicks: [],
          stepLogs: [
            {
              id: "hw_day1_base",
              steps: 4000,
              source: "hardware" as const,
              recordedAtMs: Date.now() - 10_000
            }
          ],
          updatedAtMs: Date.now() - 10_000
        },
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined)
      };

      renderWithHarness(MicroCheckInScreen, day1Props);
      await flushMicrotasks(20);
      renderWithHarness(MicroCheckInScreen, day1Props);
      expect(emitSteps).not.toBeNull();

      // Schedule pending steps on Day 1 (do not let debounce fire before midnight rollover)
      emitSteps!({ steps: 75 });
      renderWithHarness(MicroCheckInScreen, day1Props);
      expect(recordSpy).not.toHaveBeenCalled();

      // Midnight rollover to Day 2 triggers Day 1's effect cleanup flush
      const day2Props = {
        ...day1Props,
        dailyPlan: cycle.dailyPlans[1]!,
        currentDateKey: day2Key,
        initialEphemeralBuffer: null
      };
      renderWithHarness(MicroCheckInScreen, day2Props);
      await flushMicrotasks(25);

      expect(recordSpy).toHaveBeenCalledTimes(1);
      const flushedCall = recordSpy.mock.calls[0]![0];
      expect(flushedCall.dateKey).toBe(day1Key);
      expect(flushedCall.dateKey).not.toBe(day2Key);
      expect(flushedCall.dayNumber).toBe(1);
      expect(flushedCall.entry.steps).toBe(4075);

      // Pending state must be cleanly reset for Day 2 with no duplicate write after timer elapses
      vi.advanceTimersByTime(5000);
      await flushMicrotasks(20);
      expect(recordSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("4. Pull-to-refresh across Dashboard, Check-In, and Feed", () => {
    it("invokes onRefresh and deterministically clears refreshing state even on errors", async () => {
      let resolveDash!: () => void;
      const dashRefresh = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveDash = resolve;
          })
      );
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, Date.now());
      const dashProps = {
        streakCount: 1,
        tokenBalanceDht: "10.0",
        lastProofHash: null,
        targetAssessment: BASE_ASSESSMENT,
        activeCycle: cycle,
        userAddress: TEST_ADDRESS,
        onRefresh: dashRefresh
      };

      let dashTree = renderWithHarness(DashboardScreen, dashProps);
      let dashRc = findElement(dashTree, (p) => p.testID === "dashboard-refresh-control");
      expect(dashRc).not.toBeNull();
      expect(dashRc!.refreshing).toBe(false);

      (dashRc!.onRefresh as () => void)();
      dashTree = renderWithHarness(DashboardScreen, dashProps);
      expect(
        findElement(dashTree, (p) => p.testID === "dashboard-refresh-control")!.refreshing
      ).toBe(true);
      expect(dashRefresh).toHaveBeenCalledTimes(1);

      resolveDash();
      await flushMicrotasks();
      dashTree = renderWithHarness(DashboardScreen, dashProps);
      expect(
        findElement(dashTree, (p) => p.testID === "dashboard-refresh-control")!.refreshing
      ).toBe(false);

      // Check-In pull-to-refresh (rejecting callback still clears refreshing in finally)
      resetHarness();
      const checkInError = vi.fn();
      const checkInRefresh = vi.fn().mockRejectedValue(new Error("RPC offline"));
      const wallet = Wallet.createRandom();
      const checkInProps = {
        userAddress: wallet.address as Address,
        verifyingContract: TEST_GATE_ADDRESS,
        currentStreak: 0,
        currentNonce: 0n,
        signer: wallet,
        dailyPlan: cycle.dailyPlans[0]!,
        cycleId: cycle.id,
        initialStepCount: 0,
        initialStepSource: "manual-fallback" as const,
        initialPedometerAvailable: false,
        onDispatchSignedClaim: vi.fn().mockResolvedValue(undefined),
        onRefresh: checkInRefresh,
        onError: checkInError
      };
      let checkInTree = renderWithHarness(MicroCheckInScreen, checkInProps);
      const checkInRc = findElement(
        checkInTree,
        (p) => p.testID === "checkin-refresh-control"
      );
      expect(checkInRc).not.toBeNull();
      (checkInRc!.onRefresh as () => void)();
      await flushMicrotasks();
      checkInTree = renderWithHarness(MicroCheckInScreen, checkInProps);
      expect(checkInRefresh).toHaveBeenCalledTimes(1);
      expect(checkInError).toHaveBeenCalledTimes(1);
      expect(
        findElement(checkInTree, (p) => p.testID === "checkin-refresh-control")!.refreshing
      ).toBe(false);

      // Feed pull-to-refresh
      resetHarness();
      const feedRefresh = vi.fn().mockResolvedValue(undefined);
      const feedProps = {
        items: [],
        onRefresh: feedRefresh
      };
      let feedTree = renderWithHarness(AnonymizedFeedScreen, feedProps);
      const feedRc = findElement(feedTree, (p) => p.testID === "feed-refresh-control");
      expect(feedRc).not.toBeNull();
      (feedRc!.onRefresh as () => void)();
      await flushMicrotasks();
      feedTree = renderWithHarness(AnonymizedFeedScreen, feedProps);
      expect(feedRefresh).toHaveBeenCalledTimes(1);
      expect(
        findElement(feedTree, (p) => p.testID === "feed-refresh-control")!.refreshing
      ).toBe(false);
    });
  });

  describe("5. Single-checkmark cheer pill & non-overlapping header structure", () => {
    it("renders exactly one checkmark in a cheered feed pill while preserving 'Cheered ✓ (3)' text", () => {
      const feedItem: AnonymizedFeedRecord = {
        id: "feed-single-check",
        user_pseudonym: "cobalt_stride",
        streak_count: 5,
        proof_hash:
          "0x1111111111111111111111111111111111111111111111111111111111111111",
        created_at: "2026-12-01T08:00:00Z"
      };

      const tree = renderWithHarness(AnonymizedFeedScreen, {
        items: [feedItem],
        cheerCountsByFeedId: { "feed-single-check": 3 },
        cheeredFeedIds: { "feed-single-check": true }
      });

      const cheerBtn = findElement(
        tree,
        (p) => p.accessibilityLabel === "Cheer for @cobalt_stride"
      );
      expect(cheerBtn).not.toBeNull();
      const pillText = extractText(cheerBtn!.children as React.ReactNode);
      expect(pillText).toContain("Cheered ✓ (3)");
      const checkMatches = pillText.match(/✓/g) ?? [];
      expect(checkMatches).toHaveLength(1);
    });

    it("separates StreakFlameHeader brand/actions row from streak/$DHT metrics row to prevent narrow-screen overlap", () => {
      const tree = renderWithHarness(StreakFlameHeader, {
        userAddress: TEST_ADDRESS,
        streakCount: 12,
        tokenBalanceDht: "120.0",
        isFatigueScaled: false,
        fitnessTier: "Balanced"
      });

      const primaryRow = findElement(tree, (p) => p.testID === "header-primary-row");
      const metricsRow = findElement(tree, (p) => p.testID === "header-metrics-row");
      expect(primaryRow).not.toBeNull();
      expect(metricsRow).not.toBeNull();

      // Theme toggle and wallet copy pill live on primary row; streak and DHT live on metrics row
      expect(
        findElement(
          primaryRow!.children as React.ReactNode,
          (p) => p.testID === "theme-toggle-btn"
        )
      ).not.toBeNull();
      expect(
        findElement(
          primaryRow!.children as React.ReactNode,
          (p) => p.testID === "header-wallet-copy-pill"
        )
      ).not.toBeNull();
      expect(extractText(metricsRow!.children as React.ReactNode)).toContain("12d");
      expect(extractText(metricsRow!.children as React.ReactNode)).toContain("120.0 DHT");

      // Verify static markup renders cleanly without throwing
      const markup = renderToStaticMarkup(
        React.createElement(StreakFlameHeader, {
          userAddress: TEST_ADDRESS,
          streakCount: 12,
          tokenBalanceDht: "120.0",
          isFatigueScaled: false
        })
      );
      expect(markup).toContain("DeHealth");
      expect(markup).toContain("120.0 DHT");
    });
  });

  describe("6. Pass 4 Visual, Typography & Button Hierarchy Polish (Dashboard & Header)", () => {
    function flattenStyle(
      styleProp: unknown,
      pressed: boolean = false
    ): Record<string, unknown> {
      const resolved =
        typeof styleProp === "function"
          ? (styleProp as (state: { pressed: boolean }) => unknown)({ pressed })
          : styleProp;
      const out: Record<string, unknown> = {};
      const merge = (entry: unknown): void => {
        if (!entry || typeof entry !== "object") {
          return;
        }
        if (Array.isArray(entry)) {
          for (const item of entry) {
            merge(item);
          }
          return;
        }
        Object.assign(out, entry as Record<string, unknown>);
      };
      merge(resolved);
      return out;
    }

    function effectiveTouchHeight(props: Record<string, unknown>): number {
      const style = flattenStyle(props.style, false);
      const baseHeight =
        typeof style.minHeight === "number"
          ? style.minHeight
          : typeof style.height === "number"
            ? style.height
            : 0;
      const slop = props.hitSlop as
        | { readonly top?: number; readonly bottom?: number }
        | undefined;
      return baseHeight + (slop?.top ?? 0) + (slop?.bottom ?? 0);
    }

    it("enforces zero hardcoded hex strings, zero ad-hoc fontWeight/fontFamily literals, and strict hygiene in DashboardScreen and StreakFlameHeader", () => {
      const srcRoot = path.resolve(__dirname, "..");
      const files = [
        path.join(srcRoot, "screens", "DashboardScreen.tsx"),
        path.join(srcRoot, "components", "StreakFlameHeader.tsx")
      ];

      for (const filePath of files) {
        const source = fs.readFileSync(filePath, "utf8");
        expect(source.match(/#[0-9A-Fa-f]{3,8}\b/g)).toBeNull();
        expect(source.match(/\bfontWeight\s*:/g)).toBeNull();
        expect(source.match(/\bfontFamily\s*:/g)).toBeNull();
        expect(source.match(/@ts-ignore|@ts-nocheck|eslint-disable|console\./g)).toBeNull();
      }
    });

    it("applies opacity 0.78 pressed feedback, >= 44px effective touch targets, and Spotlight anchors on StreakFlameHeader", () => {
      const registry = createSpotlightTargetRegistry();
      const registeredTargets: string[] = [];
      const trackingRegistry = {
        ...registry,
        registerTarget: (targetId: Parameters<typeof registry.registerTarget>[0]) => {
          registeredTargets.push(targetId);
          return registry.registerTarget(targetId);
        }
      };

      const tree = renderWithHarness(StreakFlameHeader, {
        userAddress: TEST_ADDRESS,
        streakCount: 5,
        tokenBalanceDht: "50.0",
        isFatigueScaled: true,
        onOpenPerksDrawer: vi.fn(),
        spotlightRegistry: trackingRegistry
      });

      expect(registeredTargets).toEqual(
        expect.arrayContaining(["theme-toggle", "header-metrics"])
      );
      expect(findElement(tree, (p) => p.testID === "header-primary-row")).not.toBeNull();
      expect(findElement(tree, (p) => p.testID === "header-brand-mark")).not.toBeNull();
      expect(findElement(tree, (p) => p.testID === "header-metrics-row")).not.toBeNull();

      const headerControls = [
        findElement(tree, (p) => p.testID === "theme-toggle-btn"),
        findElement(tree, (p) => p.testID === "header-wallet-copy-pill"),
        findElement(tree, (p) => p.accessibilityLabel === "Open Reward Perks Drawer"),
        findElement(tree, (p) => p.accessibilityLabel === "Dismiss Fatigue Guard Notice")
      ];

      for (const control of headerControls) {
        expect(control).not.toBeNull();
        expect(effectiveTouchHeight(control!)).toBeGreaterThanOrEqual(44);
        const pressedStyle = flattenStyle(control!.style, true);
        expect(pressedStyle.opacity).toBe(0.78);
      }

      // Wallet copy pill uses monospace typography on shortened address
      const walletPill = headerControls[1]!;
      const addressText = findElement(
        walletPill.children as React.ReactNode,
        (p) => extractText(p.children as React.ReactNode).includes("0x1234")
      );
      expect(addressText).not.toBeNull();
      expect(flattenStyle(addressText!.style).fontFamily).toBe("monospace");

      // Streak & $DHT readouts apply tabular-nums
      const metricsRow = findElement(tree, (p) => p.testID === "header-metrics-row")!;
      const streakText = findElement(
        metricsRow.children as React.ReactNode,
        (p) =>
          extractText(p.children as React.ReactNode) === "5d" &&
          typeof flattenStyle(p.style).color === "string"
      );
      const dhtText = findElement(
        metricsRow.children as React.ReactNode,
        (p) =>
          extractText(p.children as React.ReactNode) === "50.0 DHT" &&
          typeof flattenStyle(p.style).color === "string"
      );
      expect(streakText).not.toBeNull();
      expect(dhtText).not.toBeNull();
      expect(flattenStyle(streakText!.style).fontVariant).toEqual(["tabular-nums"]);
      expect(flattenStyle(dhtText!.style).fontVariant).toEqual(["tabular-nums"]);
    });

    it("enforces strict 3-tier button hierarchy, flattened wallet stat strip, emerald copy confirmation, and preserved testIDs/anchors on DashboardScreen", async () => {
      const lightTheme = getThemeForMode("light", false);
      const nowMs = Date.UTC(2026, 10, 29, 12, 0, 0);
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, nowMs - 2 * MS_PER_DAY);
      const registry = createSpotlightTargetRegistry();
      const registeredTargets: string[] = [];
      const trackingRegistry = {
        ...registry,
        registerTarget: (targetId: Parameters<typeof registry.registerTarget>[0]) => {
          registeredTargets.push(targetId);
          return registry.registerTarget(targetId);
        }
      };

      const setStringAsync = vi.fn().mockResolvedValue(true);
      setClipboardAdapterForTesting({ setStringAsync });
      try {
        const props = {
          streakCount: 3,
          tokenBalanceDht: "30.0",
          lastProofHash: ("0x" + "ab".repeat(32)) as `0x${string}`,
          targetAssessment: BASE_ASSESSMENT,
          activeCycle: cycle,
          currentTimestampMs: nowMs,
          userAddress: TEST_ADDRESS,
          nativeEthBalance: "0.0125",
          onOpenPerksDrawer: vi.fn(),
          onOpenWalkthrough: vi.fn(),
          onRefresh: vi.fn(),
          onSignOut: vi.fn(),
          spotlightRegistry: trackingRegistry
        };

        let tree = renderWithHarness(DashboardScreen, props);

        // Spotlight anchors & key testIDs preserved
        expect(registeredTargets).toEqual(
          expect.arrayContaining([
            "dashboard-hero-stats",
            "dashboard-weight-log",
            "dashboard-cadence-calendar",
            "dashboard-wallet-card"
          ])
        );
        for (const id of [
          "dashboard-refresh-control",
          "cadence-header-row-1",
          "cadence-view-toggle",
          "cadence-header-row-2",
          "cadence-cycle-start-pill",
          "cadence-days-active-badge",
          "cadence-prev-week",
          "cadence-week-range-label",
          "cadence-next-week",
          "cadence-week-grid",
          "dashboard-mini-wallet-widget",
          "dashboard-wallet-balances-row",
          "dashboard-eth-balance-value",
          "dashboard-dht-balance-value",
          "dashboard-copy-address-button",
          "dashboard-manage-wallet-key-button",
          "dashboard-replay-walkthrough-btn",
          "dashboard-signout-button"
        ]) {
          expect(findElement(tree, (p) => p.testID === id)).not.toBeNull();
        }

        // Tier 1: Solid Vault Teal reserved strictly for Log Weight / Biometrics
        const logWeightBtn = findElement(
          tree,
          (p) => p.accessibilityLabel === "Log Weight / Biometrics"
        )!;
        expect(flattenStyle(logWeightBtn.style).backgroundColor).toBe(
          lightTheme.colors.accent
        );
        expect(effectiveTouchHeight(logWeightBtn)).toBeGreaterThanOrEqual(48);
        expect(flattenStyle(logWeightBtn.style, true).opacity).toBe(0.78);

        // Tier 2: Copy Address demoted from solid teal to secondaryTonal, switches to emerald soft on copy
        const copyAddrBtn = findElement(
          tree,
          (p) => p.testID === "dashboard-copy-address-button"
        )!;
        expect(flattenStyle(copyAddrBtn.style).backgroundColor).toBe(
          lightTheme.colors.accentSoft
        );
        expect(effectiveTouchHeight(copyAddrBtn)).toBeGreaterThanOrEqual(44);
        (copyAddrBtn.onPress as () => void)();
        await flushMicrotasks();
        tree = renderWithHarness(DashboardScreen, props);
        const copiedBtn = findElement(
          tree,
          (p) => p.testID === "dashboard-copy-address-button"
        )!;
        expect(flattenStyle(copiedBtn.style).backgroundColor).toBe(
          lightTheme.colors.successSoft
        );
        expect(flattenStyle(copiedBtn.style).borderColor).toBe(
          lightTheme.colors.success
        );
        expect(extractText(copiedBtn.children as React.ReactNode)).toContain("Copied ✓");

        // Tier 2: 14-Day Review (secondaryOutlined), Governance (secondaryTonal), Quick Guide (outlined row)
        const reviewBtn = findElement(
          tree,
          (p) => p.accessibilityLabel === "14-Day Plan Review"
        )!;
        expect(flattenStyle(reviewBtn.style).backgroundColor).toBe(
          lightTheme.colors.surface
        );
        expect(effectiveTouchHeight(reviewBtn)).toBeGreaterThanOrEqual(44);

        const governanceBtn = findElement(
          tree,
          (p) => p.accessibilityLabel === "Governance & Contract Inspector"
        )!;
        expect(flattenStyle(governanceBtn.style).backgroundColor).toBe(
          lightTheme.colors.accentSoft
        );
        expect(effectiveTouchHeight(governanceBtn)).toBeGreaterThanOrEqual(44);

        const quickGuideBtn = findElement(
          tree,
          (p) => p.testID === "dashboard-replay-walkthrough-btn"
        )!;
        expect(flattenStyle(quickGuideBtn.style).backgroundColor).toBe(
          lightTheme.colors.surface
        );
        expect(flattenStyle(quickGuideBtn.style).borderColor).toBe(
          lightTheme.colors.border
        );
        expect(effectiveTouchHeight(quickGuideBtn)).toBeGreaterThanOrEqual(44);

        // Tier 3: Reward Perks Vault trigger (transparent tertiary), cadence nav (>= 44px), Sign Out (soft danger)
        const perksBtn = findElement(
          tree,
          (p) => p.accessibilityLabel === "Open Reward Perks Drawer"
        )!;
        expect(flattenStyle(perksBtn.style).backgroundColor).toBe("transparent");
        expect(extractText(perksBtn.children as React.ReactNode)).toContain("Open →");
        expect(effectiveTouchHeight(perksBtn)).toBeGreaterThanOrEqual(44);
        expect(flattenStyle(perksBtn.style, true).opacity).toBe(0.78);

        for (const navId of [
          "cadence-view-toggle",
          "cadence-prev-week",
          "cadence-next-week"
        ]) {
          const navBtn = findElement(tree, (p) => p.testID === navId)!;
          expect(effectiveTouchHeight(navBtn)).toBeGreaterThanOrEqual(44);
          expect(flattenStyle(navBtn.style, true).opacity).toBe(0.78);
        }

        const signOutBtn = findElement(
          tree,
          (p) => p.testID === "dashboard-signout-button"
        )!;
        expect(flattenStyle(signOutBtn.style).backgroundColor).toBe(
          lightTheme.colors.dangerSoft
        );
        expect(effectiveTouchHeight(signOutBtn)).toBeGreaterThanOrEqual(44);
        expect(flattenStyle(signOutBtn.style, true).opacity).toBe(0.78);

        // Flattened wallet balances strip uses hairline borders (no nested surfaceMuted box)
        const balancesRow = findElement(
          tree,
          (p) => p.testID === "dashboard-wallet-balances-row"
        )!;
        expect(flattenStyle(balancesRow.style).borderTopWidth).toBe(1);
        expect(flattenStyle(balancesRow.style).borderBottomWidth).toBe(1);
        const balanceChildren = React.Children.toArray(
          balancesRow.children as React.ReactNode
        );
        for (const child of balanceChildren) {
          if (React.isValidElement(child)) {
            const cellStyle = flattenStyle(
              (child.props as Record<string, unknown>).style
            );
            expect(cellStyle.backgroundColor).not.toBe(
              lightTheme.colors.surfaceMuted
            );
          }
        }
      } finally {
        setClipboardAdapterForTesting(null);
      }
    });
  });
});
