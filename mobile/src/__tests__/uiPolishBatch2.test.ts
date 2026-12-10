import { AnonymizedFeedRecord, DEFAULT_BASELINE_BIOMETRICS } from "@dehealth/shared";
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
      deps.length !== prev.deps.length ||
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
      key === "style" ||
      key === "contentContainerStyle" ||
      key === "visible" ||
      key === "animationType" ||
      key === "transparent" ||
      key === "statusBarTranslucent" ||
      key === "onRequestClose" ||
      key === "onLayout" ||
      key === "pointerEvents" ||
      key === "collapsable" ||
      key === "data" ||
      key === "keyExtractor" ||
      key === "renderItem" ||
      key === "ListEmptyComponent" ||
      key === "refreshControl" ||
      key === "numberOfLines" ||
      key === "ellipsizeMode" ||
      key === "selectable" ||
      key === "keyboardType" ||
      key === "placeholderTextColor" ||
      key === "secureTextEntry" ||
      key === "autoCapitalize" ||
      key === "autoCorrect" ||
      key === "onChangeText" ||
      key === "value" ||
      key === "onPress"
    ) {
      continue;
    }
    domProps[key] = value;
  }
  return domProps;
}

// Intentionally omit `Animated` and `Dimensions` to verify headless Vitest fallback safety.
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
    const data = Array.isArray(props.data)
      ? (props.data as readonly unknown[])
      : [];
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
    OS: "ios"
  },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  }
}));

import {
  AppWalkthroughModal,
  computeSpotlightBackdropPanels,
  computeSpotlightLayout,
  computeSpotlightScrollOffset,
  createSpotlightTargetRegistry,
  DEFAULT_MIN_TOOLTIP_CLEARANCE_PX,
  markWalkthroughSeen,
  measureSpotlightNode,
  normalizeSpotlightTargetRect,
  readWalkthroughSeenState,
  shouldAutoOpenWalkthrough,
  SPOTLIGHT_TOUR_STEPS,
  SpotlightTourTab,
  WALKTHROUGH_SEEN_STORAGE_KEY,
  WalkthroughStorageAdapter
} from "../components/AppWalkthroughModal";
import { SkeletonBlock } from "../components/SkeletonBlock";
import { AnonymizedFeedScreen } from "../screens/AnonymizedFeedScreen";
import { DashboardScreen } from "../screens/DashboardScreen";
import { generate14DayPlan } from "../services/adaptivePlanEngine";
import { evaluateDailyTarget } from "../services/profileEngine";
import {
  DARK_THEME,
  LIGHT_THEME,
  ThemeContext,
  ThemeContextValue
} from "../theme";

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

function renderWithHarness<TProps>(
  Component: React.FC<TProps>,
  props: TProps
): React.ReactNode {
  let tree: React.ReactNode = null;
  for (let pass = 0; pass < 4; pass += 1) {
    harness.active = true;
    harness.stateIndex = 0;
    harness.refIndex = 0;
    harness.effectIndex = 0;
    harness.dirty = false;
    try {
      tree = Component(props);
      const toRun = harness.pending.splice(0, harness.pending.length);
      for (const fn of toRun) {
        fn();
      }
    } finally {
      harness.active = false;
    }
    if (!harness.dirty) {
      break;
    }
  }
  return tree;
}

async function flushMicrotasks(rounds: number = 10): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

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
    const props = node.props as Record<string, unknown>;
    if (props.testID === testID) {
      return node as React.ReactElement<Record<string, unknown>>;
    }
    return findElementByTestId(props.children as React.ReactNode, testID);
  }
  return null;
}

function extractText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join("");
  }
  if (React.isValidElement(node)) {
    const props = node.props as { readonly children?: React.ReactNode };
    return extractText(props.children);
  }
  return "";
}

function createThemeValue(mode: "light" | "dark"): ThemeContextValue {
  return {
    mode,
    theme: mode === "dark" ? DARK_THEME : LIGHT_THEME,
    fontsLoaded: false,
    setMode: vi.fn(),
    toggleTheme: vi.fn()
  };
}

function createMemoryWalkthroughStorage(): {
  readonly adapter: WalkthroughStorageAdapter;
  readonly map: Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    map,
    adapter: {
      getItem: async (key: string) => map.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        map.set(key, value);
      }
    }
  };
}

const SAMPLE_FEED_ITEMS: readonly AnonymizedFeedRecord[] = [
  {
    id: "00000000-0000-4000-8000-000000000010",
    user_pseudonym: "nova_strider",
    proof_hash:
      "0x1111111111111111111111111111111111111111111111111111111111111111",
    streak_count: 9,
    created_at: "2026-12-01T08:00:00Z"
  }
];

describe("UI/UX Polish Batch 2 — Spotlight Coach-Mark Tour & Async Skeletons", () => {
  beforeEach(() => {
    resetHarness();
  });

  afterEach(() => {
    resetHarness();
  });

  describe("AppWalkthroughModal 10-step cross-tab Spotlight Tour navigation & completion", () => {
    it("navigates Steps 1 / 10 through 10 / 10, switches tabs across Check-In -> Dashboard -> Feed and Back across tab boundaries, and restores origin tab on Done", () => {
      const originTab: SpotlightTourTab = "dashboard";
      let currentTab: SpotlightTourTab = "checkin";
      const requestedTabs: SpotlightTourTab[] = [];
      const onRequestTabChange = vi.fn((nextTab: SpotlightTourTab) => {
        requestedTabs.push(nextTab);
        currentTab = nextTab;
      });
      const onComplete = vi.fn(() => {
        currentTab = originTab;
      });

      expect(SPOTLIGHT_TOUR_STEPS).toHaveLength(10);
      expect(SPOTLIGHT_TOUR_STEPS.map((s) => s.targetId)).toEqual([
        "header-metrics",
        "theme-toggle",
        "checkin-quick-actions",
        "checkin-proof-cta",
        "dashboard-hero-stats",
        "dashboard-weight-log",
        "dashboard-cadence-calendar",
        "dashboard-wallet-card",
        "feed-stream",
        "feed-cheer-action"
      ]);
      expect(SPOTLIGHT_TOUR_STEPS.map((s) => s.targetTab)).toEqual([
        "checkin",
        "checkin",
        "checkin",
        "checkin",
        "dashboard",
        "dashboard",
        "dashboard",
        "dashboard",
        "feed",
        "feed"
      ]);
      expect(SPOTLIGHT_TOUR_STEPS[9]!.fallbackTargetId).toBe("feed-stream");

      const renderTour = (): React.ReactNode =>
        renderWithHarness(AppWalkthroughModal, {
          visible: true,
          onComplete,
          activeTab: currentTab,
          onRequestTabChange
        });

      // Step 1 / 10
      let tree = renderTour();
      expect(findElementByTestId(tree, "app-walkthrough-modal")).not.toBeNull();
      expect(extractText(tree)).toContain("1 / 10");
      expect(extractText(tree)).toContain("Streak & $DHT Rewards");
      expect(extractText(tree)).toContain("Skip tour");
      expect(findElementByTestId(tree, "walkthrough-back-btn")).toBeNull();
      expect(requestedTabs).toEqual([]);

      // Advance Steps 1 -> 10
      const expectedSteps: ReadonlyArray<{
        readonly title: string;
        readonly tab: SpotlightTourTab;
      }> = [
        { title: "Streak & $DHT Rewards", tab: "checkin" },
        { title: "Light & Dark Theme", tab: "checkin" },
        { title: "Quick Micro Check-In", tab: "checkin" },
        { title: "Daily On-Chain Proof", tab: "checkin" },
        { title: "14-Day Adaptive Cycle", tab: "dashboard" },
        { title: "Morning Weight Log", tab: "dashboard" },
        { title: "Consistency Calendar", tab: "dashboard" },
        { title: "Arbitrum Sepolia Wallet", tab: "dashboard" },
        { title: "Community Habit Feed", tab: "feed" },
        { title: "Peer Cheers & Controls", tab: "feed" }
      ];

      for (let idx = 0; idx < expectedSteps.length - 1; idx += 1) {
        const nextBtn = findElementByTestId(tree, "walkthrough-next-btn");
        expect(nextBtn).not.toBeNull();
        expect(extractText(nextBtn)).toContain("Next");
        (nextBtn!.props.onPress as () => void)();

        tree = renderTour();
        // Re-render with updated activeTab whenever cross-tab transition fired
        if (currentTab === expectedSteps[idx + 1]!.tab) {
          tree = renderTour();
        }
        expect(extractText(tree)).toContain(`${idx + 2} / 10`);
        expect(extractText(tree)).toContain(expectedSteps[idx + 1]!.title);
        expect(currentTab).toBe(expectedSteps[idx + 1]!.tab);
        expect(findElementByTestId(tree, "walkthrough-back-btn")).not.toBeNull();
      }

      // Cross-tab callback fired precisely at Step 5 (dashboard) and Step 9 (feed)
      expect(requestedTabs).toEqual(["dashboard", "feed"]);

      // On Step 10 / 10, CTA says Done
      const doneBtn = findElementByTestId(tree, "walkthrough-next-btn");
      expect(extractText(doneBtn)).toContain("Done");

      // Navigate Back across Feed -> Dashboard -> Check-In boundaries:
      // Step 10 (feed) -> Step 9 (feed) -> Step 8 (dashboard)
      (findElementByTestId(tree, "walkthrough-back-btn")!.props
        .onPress as () => void)();
      tree = renderTour();
      expect(extractText(tree)).toContain("9 / 10");
      expect(currentTab).toBe("feed");

      (findElementByTestId(tree, "walkthrough-back-btn")!.props
        .onPress as () => void)();
      tree = renderTour();
      tree = renderTour();
      expect(extractText(tree)).toContain("8 / 10");
      expect(extractText(tree)).toContain("Arbitrum Sepolia Wallet");
      expect(currentTab).toBe("dashboard");

      // Step 8 -> 7 -> 6 -> 5 (dashboard) -> Step 4 (checkin)
      for (let backStep = 7; backStep >= 4; backStep -= 1) {
        (findElementByTestId(tree, "walkthrough-back-btn")!.props
          .onPress as () => void)();
        tree = renderTour();
        tree = renderTour();
        expect(extractText(tree)).toContain(`${backStep} / 10`);
      }
      expect(extractText(tree)).toContain("Daily On-Chain Proof");
      expect(currentTab).toBe("checkin");
      expect(requestedTabs).toEqual([
        "dashboard",
        "feed",
        "dashboard",
        "checkin"
      ]);

      // Advance back to Step 10 and complete via Done -> restores origin tab ("dashboard")
      for (let step = 4; step < 10; step += 1) {
        (findElementByTestId(tree, "walkthrough-next-btn")!.props
          .onPress as () => void)();
        tree = renderTour();
        tree = renderTour();
      }
      expect(extractText(tree)).toContain("10 / 10");
      expect(currentTab).toBe("feed");

      (findElementByTestId(tree, "walkthrough-next-btn")!.props
        .onPress as () => void)();
      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(currentTab).toBe(originTab);
    });

    it("completes immediately when Skip tour is pressed, restores origin tab, and resets to Step 1 / 10 when reopened", () => {
      const originTab: SpotlightTourTab = "dashboard";
      let currentTab: SpotlightTourTab = "checkin";
      const onComplete = vi.fn(() => {
        currentTab = originTab;
      });

      // Advance to Step 2 / 10
      let tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        activeTab: currentTab
      });
      (findElementByTestId(tree, "walkthrough-next-btn")!.props
        .onPress as () => void)();
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        activeTab: currentTab
      });
      expect(extractText(tree)).toContain("2 / 10");

      // Skip tour from Step 2
      const skipBtn = findElementByTestId(tree, "walkthrough-skip-btn");
      expect(skipBtn).not.toBeNull();
      (skipBtn!.props.onPress as () => void)();
      expect(onComplete).toHaveBeenCalledTimes(1);
      expect(currentTab).toBe(originTab);

      // Hide modal -> returns null
      const hiddenTree = renderWithHarness(AppWalkthroughModal, {
        visible: false,
        onComplete,
        activeTab: currentTab
      });
      expect(hiddenTree).toBeNull();

      // Reopen modal -> resets back to Step 1 / 10
      currentTab = "checkin";
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        activeTab: currentTab
      });
      expect(extractText(tree)).toContain("1 / 10");
      expect(extractText(tree)).toContain("Streak & $DHT Rewards");
    });

    it("renders 4-panel spotlight cutout + directional caret when target bounds resolve, and falls back to centered card when unavailable", async () => {
      const registry = createSpotlightTargetRegistry();
      const preparerSpy = vi.fn();
      registry.registerPreparer("header-metrics", preparerSpy);
      registry.registerTarget("header-metrics")({
        measureInWindow: (cb) => {
          cb(12, 64, 148, 28);
        }
      });

      const onComplete = vi.fn();
      let tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        activeTab: "checkin",
        targetRegistry: registry
      });
      await flushMicrotasks(12);
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        activeTab: "checkin",
        targetRegistry: registry
      });

      expect(preparerSpy).toHaveBeenCalledWith("header-metrics");
      expect(findElementByTestId(tree, "spotlight-backdrop-top")).not.toBeNull();
      expect(findElementByTestId(tree, "spotlight-backdrop-bottom")).not.toBeNull();
      expect(findElementByTestId(tree, "spotlight-backdrop-left")).not.toBeNull();
      expect(findElementByTestId(tree, "spotlight-backdrop-right")).not.toBeNull();
      expect(findElementByTestId(tree, "spotlight-cutout-ring")).not.toBeNull();
      expect(findElementByTestId(tree, "spotlight-caret-up")).not.toBeNull();

      // Advance to Step 2 whose target ref is unregistered -> graceful centered fallback
      (findElementByTestId(tree, "walkthrough-next-btn")!.props
        .onPress as () => void)();
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        activeTab: "checkin",
        targetRegistry: registry
      });
      await flushMicrotasks(12);
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        activeTab: "checkin",
        targetRegistry: registry
      });
      expect(findElementByTestId(tree, "spotlight-cutout-ring")).toBeNull();
      expect(findElementByTestId(tree, "spotlight-tooltip-card")).not.toBeNull();
      expect(extractText(tree)).toContain("2 / 10");
    });

    it("resolves Step 10 fallbackTargetId cleanly to feed-stream when feed-cheer-action is unregistered (empty feed scenario)", async () => {
      const registry = createSpotlightTargetRegistry();
      const feedStreamPreparerSpy = vi.fn();
      registry.registerPreparer("feed-stream", feedStreamPreparerSpy);
      registry.registerTarget("feed-stream")({
        measureInWindow: (cb) => {
          cb(20, 210, 350, 128);
        }
      });
      const overlayNode = {
        measureInWindow: (
          cb: (x: number, y: number, w: number, h: number) => void
        ) => {
          cb(0, 0, 390, 844);
        }
      };

      const onComplete = vi.fn();
      let tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        initialStepIndex: 9,
        activeTab: "feed",
        targetRegistry: registry,
        overlayNodeOverride: overlayNode
      });
      await flushMicrotasks(16);
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        initialStepIndex: 9,
        activeTab: "feed",
        targetRegistry: registry,
        overlayNodeOverride: overlayNode
      });

      expect(extractText(tree)).toContain("10 / 10");
      expect(extractText(tree)).toContain("Peer Cheers & Controls");
      expect(feedStreamPreparerSpy).toHaveBeenCalledTimes(1);
      const ring = findElementByTestId(tree, "spotlight-cutout-ring");
      expect(ring).not.toBeNull();
      const ringStyles = ring!.props.style as ReadonlyArray<
        Record<string, unknown>
      >;
      const ringPos = ringStyles[1]!;
      // Step 10 cutoutPadding is 6 -> fallback feed-stream rect (20, 210, 350, 128) becomes (14, 204, 362, 140)
      expect(ringPos.left).toBe(14);
      expect(ringPos.top).toBe(204);
      expect(ringPos.width).toBe(362);
      expect(ringPos.height).toBe(140);
    });
  });

  describe("Spotlight cutout & tooltip positioning math", () => {
    it("places tooltip below top targets, above bottom targets, clamps caret safely, and falls back to centered on missing/zero rect", () => {
      const viewport = { width: 390, height: 844 };

      // Top-left target (Header metrics) -> tooltip below with upward caret clamped inside card
      const topLayout = computeSpotlightLayout({
        targetRect: { x: 10, y: 60, width: 120, height: 28 },
        viewport,
        cutoutPadding: 6,
        cutoutRadius: 14,
        cardHeight: 196
      });
      expect(topLayout.mode).toBe("spotlight");
      expect(topLayout.placement).toBe("below");
      expect(topLayout.caretDirection).toBe("up");
      expect(topLayout.cutout).toEqual({
        x: 4,
        y: 54,
        width: 132,
        height: 40,
        borderRadius: 14
      });
      expect(topLayout.cardTop).toBeGreaterThan(
        topLayout.cutout!.y + topLayout.cutout!.height
      );
      expect(topLayout.caretLeft).toBeGreaterThanOrEqual(22);
      expect(topLayout.caretLeft).toBeLessThanOrEqual(topLayout.cardWidth - 38);

      // Far-right top target (Theme toggle) -> caret clamped safely away from right rounded corner
      const rightEdgeLayout = computeSpotlightLayout({
        targetRect: { x: 356, y: 48, width: 30, height: 30 },
        viewport,
        cutoutPadding: 6,
        cutoutRadius: 20,
        cardHeight: 196
      });
      expect(rightEdgeLayout.mode).toBe("spotlight");
      expect(rightEdgeLayout.placement).toBe("below");
      expect(rightEdgeLayout.caretLeft).toBeLessThanOrEqual(
        rightEdgeLayout.cardWidth - 38
      );

      // Bottom tab bar target (Feed tab) -> tooltip above with downward caret
      const bottomLayout = computeSpotlightLayout({
        targetRect: { x: 265, y: 786, width: 112, height: 48 },
        viewport,
        cutoutPadding: 6,
        cutoutRadius: 14,
        cardHeight: 196
      });
      expect(bottomLayout.mode).toBe("spotlight");
      expect(bottomLayout.placement).toBe("above");
      expect(bottomLayout.caretDirection).toBe("down");
      expect(bottomLayout.cardTop + 196).toBeLessThan(bottomLayout.cutout!.y);

      // Missing / zero-size target -> graceful centered fallback
      const missingLayout = computeSpotlightLayout({
        targetRect: null,
        viewport
      });
      expect(missingLayout.mode).toBe("centered");
      expect(missingLayout.placement).toBe("center");
      expect(missingLayout.cutout).toBeNull();
      expect(missingLayout.caretLeft).toBeNull();

      const zeroLayout = computeSpotlightLayout({
        targetRect: { x: 0, y: 0, width: 0, height: 0 },
        viewport
      });
      expect(zeroLayout.mode).toBe("centered");
      expect(zeroLayout.cutout).toBeNull();
    });

    it("normalizes target coordinates relative to overlay origin to eliminate Android status-bar drift and supports Web getBoundingClientRect cutouts", async () => {
      // Pure origin normalization: subtracting overlay origin eliminates vertical/horizontal drift
      expect(
        normalizeSpotlightTargetRect(
          { x: 12, y: 102, width: 148, height: 28 },
          { x: 0, y: 38, width: 412, height: 820 }
        )
      ).toEqual({ x: 12, y: 64, width: 148, height: 28 });

      expect(
        normalizeSpotlightTargetRect(
          { x: 522, y: 86, width: 130, height: 24 },
          { x: 510, y: 28, width: 420, height: 844 }
        )
      ).toEqual({ x: 12, y: 58, width: 130, height: 24 });

      // Web DOM measurement (direct + wrapped getNode()) produces accurate non-zero rect
      const directWebRect = await measureSpotlightNode({
        getBoundingClientRect: () => ({ left: 522, top: 86, width: 130, height: 24 })
      });
      expect(directWebRect).toEqual({ x: 522, y: 86, width: 130, height: 24 });

      const wrappedWebRect = await measureSpotlightNode({
        getNode: () => ({
          getBoundingClientRect: () => ({ left: 540, top: 760, width: 112, height: 50 })
        })
      });
      expect(wrappedWebRect).toEqual({ x: 540, y: 760, width: 112, height: 50 });

      // End-to-end AppWalkthroughModal component check with Android status-bar origin offset
      const androidRegistry = createSpotlightTargetRegistry();
      androidRegistry.registerTarget("header-metrics")({
        measureInWindow: (cb) => {
          cb(12, 102, 148, 28);
        }
      });
      const androidOverlayNode = {
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => {
          cb(0, 38, 412, 820);
        }
      };

      const onComplete = vi.fn();
      let tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        targetRegistry: androidRegistry,
        overlayNodeOverride: androidOverlayNode
      });
      await flushMicrotasks(12);
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        targetRegistry: androidRegistry,
        overlayNodeOverride: androidOverlayNode
      });

      const androidRing = findElementByTestId(tree, "spotlight-cutout-ring");
      expect(androidRing).not.toBeNull();
      const androidRingStyles = androidRing!.props.style as ReadonlyArray<Record<string, unknown>>;
      const androidRingPos = androidRingStyles[1]!;
      // cutoutPadding for header-metrics is 6: x = (12 - 0) - 6 = 6, y = (102 - 38) - 6 = 58
      expect(androidRingPos.left).toBe(6);
      expect(androidRingPos.top).toBe(58);
      expect(androidRingPos.width).toBe(160);
      expect(androidRingPos.height).toBe(40);

      // End-to-end AppWalkthroughModal check with Web getBoundingClientRect() inside centered phoneFrame
      resetHarness();
      const webRegistry = createSpotlightTargetRegistry();
      webRegistry.registerTarget("header-metrics")({
        getBoundingClientRect: () => ({ left: 522, top: 86, width: 130, height: 24 })
      });
      const webOverlayNode = {
        getBoundingClientRect: () => ({ left: 510, top: 28, width: 420, height: 844 })
      };

      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        targetRegistry: webRegistry,
        overlayNodeOverride: webOverlayNode
      });
      await flushMicrotasks(12);
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        targetRegistry: webRegistry,
        overlayNodeOverride: webOverlayNode
      });

      const webRing = findElementByTestId(tree, "spotlight-cutout-ring");
      expect(webRing).not.toBeNull();
      const webRingStyles = webRing!.props.style as ReadonlyArray<Record<string, unknown>>;
      const webRingPos = webRingStyles[1]!;
      // x = (522 - 510) - 6 = 6, y = (86 - 28) - 6 = 52
      expect(webRingPos.left).toBe(6);
      expect(webRingPos.top).toBe(52);
      expect(webRingPos.width).toBe(142);
      expect(webRingPos.height).toBe(36);
    });

    it("produces strictly non-overlapping 4-panel backdrop geometry covering [0, overlayWidth] x [0, overlayHeight] with zero overlay elevation seam", async () => {
      const overlaySize = { width: 412, height: 915 };
      const feedCutoutLayout = computeSpotlightLayout({
        targetRect: { x: 278.4, y: 812.6, width: 123.6, height: 50.2 },
        viewport: overlaySize,
        cutoutPadding: 6,
        cutoutRadius: 14,
        cardHeight: 204
      });
      expect(feedCutoutLayout.cutout).not.toBeNull();
      const cutout = feedCutoutLayout.cutout!;
      const panels = computeSpotlightBackdropPanels(cutout, overlaySize);

      // Convert all 4 panels + cutout into concrete [x1, y1, x2, y2] boxes inside [0, W] x [0, H]
      const boxes: ReadonlyArray<{
        readonly name: string;
        readonly x1: number;
        readonly y1: number;
        readonly x2: number;
        readonly y2: number;
      }> = [
        { name: "top", x1: 0, y1: panels.top.top, x2: overlaySize.width, y2: panels.top.height },
        { name: "bottom", x1: 0, y1: panels.bottom.top, x2: overlaySize.width, y2: overlaySize.height },
        {
          name: "left",
          x1: panels.left.left,
          y1: panels.left.top,
          x2: panels.left.width,
          y2: panels.left.top + panels.left.height
        },
        {
          name: "right",
          x1: panels.right.left,
          y1: panels.right.top,
          x2: overlaySize.width,
          y2: panels.right.top + panels.right.height
        },
        {
          name: "cutout",
          x1: cutout.x,
          y1: cutout.y,
          x2: cutout.x + cutout.width,
          y2: cutout.y + cutout.height
        }
      ];

      let totalArea = 0;
      for (const box of boxes) {
        expect(Number.isInteger(box.x1)).toBe(true);
        expect(Number.isInteger(box.y1)).toBe(true);
        expect(Number.isInteger(box.x2)).toBe(true);
        expect(Number.isInteger(box.y2)).toBe(true);
        expect(box.x1).toBeGreaterThanOrEqual(0);
        expect(box.y1).toBeGreaterThanOrEqual(0);
        expect(box.x2).toBeLessThanOrEqual(overlaySize.width);
        expect(box.y2).toBeLessThanOrEqual(overlaySize.height);
        expect(box.x2).toBeGreaterThanOrEqual(box.x1);
        expect(box.y2).toBeGreaterThanOrEqual(box.y1);
        totalArea += (box.x2 - box.x1) * (box.y2 - box.y1);
      }

      // Every pair has strictly zero intersection area (no alpha-stacking seam)
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i]!;
          const b = boxes[j]!;
          const overlapW = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
          const overlapH = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
          expect(overlapW * overlapH).toBe(0);
        }
      }

      // Exact partition of full overlay [0, overlayWidth] x [0, overlayHeight]
      expect(totalArea).toBe(overlaySize.width * overlaySize.height);

      // Rendered overlay root has no Android elevation shadow border artifact
      const registry = createSpotlightTargetRegistry();
      registry.registerTarget("feed-cheer-action")({
        measureInWindow: (cb) => {
          cb(32, 340, 150, 34);
        }
      });
      const overlayNode = {
        measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => {
          cb(0, 0, overlaySize.width, overlaySize.height);
        }
      };

      const onComplete = vi.fn();
      let tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        initialStepIndex: 9,
        activeTab: "feed",
        targetRegistry: registry,
        overlayNodeOverride: overlayNode
      });
      await flushMicrotasks(12);
      tree = renderWithHarness(AppWalkthroughModal, {
        visible: true,
        onComplete,
        initialStepIndex: 9,
        activeTab: "feed",
        targetRegistry: registry,
        overlayNodeOverride: overlayNode
      });

      const rootEl = findElementByTestId(tree, "app-walkthrough-modal");
      expect(rootEl).not.toBeNull();
      const rootStyles = Array.isArray(rootEl!.props.style)
        ? (rootEl!.props.style as ReadonlyArray<Record<string, unknown> | undefined>)
        : [rootEl!.props.style as Record<string, unknown> | undefined];
      for (const s of rootStyles) {
        if (s && typeof s === "object") {
          expect(s.elevation).toBeUndefined();
        }
      }
    });

    it("maintains non-overlapping 4-panel backdrop and non-intersecting tooltip/cutout geometry across all 10 step placements on 640px-844px viewports", () => {
      const cardHeight = 204;
      const viewports = [
        { width: 360, height: 640 },
        { width: 375, height: 667 },
        { width: 390, height: 844 }
      ];

      for (const viewport of viewports) {
        // Representative measured rects across all 10 steps after scroll preparation
        const stepRects = [
          { x: 12, y: 46, width: 148, height: 28 }, // 1. header-metrics
          { x: viewport.width - 46, y: 44, width: 32, height: 32 }, // 2. theme-toggle
          { x: 16, y: 112, width: viewport.width - 32, height: 48 }, // 3. checkin-quick-actions
          { x: 16, y: viewport.height - 156, width: viewport.width - 32, height: 48 }, // 4. checkin-proof-cta
          { x: 16, y: 108, width: viewport.width - 32, height: 198 }, // 5. dashboard-hero-stats
          { x: 32, y: 112, width: viewport.width - 64, height: 100 }, // 6. dashboard-weight-log (compact summary anchor)
          { x: 16, y: 108, width: viewport.width - 32, height: 212 }, // 7. dashboard-cadence-calendar (collapsed week view)
          { x: 32, y: viewport.height - 238, width: viewport.width - 64, height: 142 }, // 8. dashboard-wallet-card (compact header+balances anchor)
          { x: 16, y: 170, width: viewport.width - 32, height: 182 }, // 9. feed-stream
          { x: 32, y: 312, width: 176, height: 34 } // 10. feed-cheer-action
        ];

        expect(stepRects).toHaveLength(SPOTLIGHT_TOUR_STEPS.length);

        for (let idx = 0; idx < SPOTLIGHT_TOUR_STEPS.length; idx += 1) {
          const step = SPOTLIGHT_TOUR_STEPS[idx]!;
          const targetRect = stepRects[idx]!;
          const layout = computeSpotlightLayout({
            targetRect,
            viewport,
            cutoutPadding: step.cutoutPadding,
            cutoutRadius: step.cutoutRadius,
            cardHeight
          });
          expect(layout.mode).toBe("spotlight");
          expect(layout.cutout).not.toBeNull();
          const cutout = layout.cutout!;

          // Tooltip card must strictly never intersect its own cutout and stays in bounds
          const tooltipBottom = layout.cardTop + cardHeight;
          const cutoutBottom = cutout.y + cutout.height;
          const verticallySeparated =
            tooltipBottom <= cutout.y || layout.cardTop >= cutoutBottom;
          expect(verticallySeparated).toBe(true);
          expect(layout.cardTop).toBeGreaterThanOrEqual(16);
          expect(tooltipBottom).toBeLessThanOrEqual(viewport.height - 16);

          // 4-panel backdrop partitions [0, W] x [0, H] with zero overlap
          const panels = computeSpotlightBackdropPanels(cutout, viewport);
          const totalPanelAndCutoutArea =
            viewport.width * panels.top.height +
            viewport.width * (viewport.height - panels.bottom.top) +
            panels.left.width * panels.left.height +
            (viewport.width - panels.right.left) * panels.right.height +
            cutout.width * cutout.height;
          expect(totalPanelAndCutoutArea).toBe(viewport.width * viewport.height);
        }
      }
    });

    it("never overlaps tooltip card with a compact Step 3 cutout in upper or lower viewport halves (667px–844px) and computes >= 240px scroll clearance", () => {
      const cardHeight = 204;
      const viewports = [
        { width: 375, height: 667 },
        { width: 390, height: 844 }
      ];

      for (const viewport of viewports) {
        // Upper-half compact segmented mode toggle (~48px tall)
        const upperTarget = { x: 16, y: 124, width: viewport.width - 32, height: 48 };
        const upperLayout = computeSpotlightLayout({
          targetRect: upperTarget,
          viewport,
          cutoutPadding: 8,
          cutoutRadius: 24,
          cardHeight
        });
        expect(upperLayout.mode).toBe("spotlight");
        expect(upperLayout.placement).toBe("below");
        expect(upperLayout.cutout).not.toBeNull();
        expect(upperLayout.cardTop).toBeGreaterThanOrEqual(
          upperLayout.cutout!.y + upperLayout.cutout!.height
        );
        expect(upperLayout.cardTop + cardHeight).toBeLessThanOrEqual(
          viewport.height - 16
        );

        // Lower-half compact target (~48px tall) -> must pick "above" (greater available space)
        const lowerTarget = {
          x: 16,
          y: viewport.height - 230,
          width: viewport.width - 32,
          height: 48
        };
        const lowerLayout = computeSpotlightLayout({
          targetRect: lowerTarget,
          viewport,
          cutoutPadding: 8,
          cutoutRadius: 24,
          cardHeight
        });
        expect(lowerLayout.mode).toBe("spotlight");
        expect(lowerLayout.placement).toBe("above");
        expect(lowerLayout.cutout).not.toBeNull();
        expect(lowerLayout.cardTop + cardHeight).toBeLessThanOrEqual(
          lowerLayout.cutout!.y
        );
        expect(lowerLayout.cardTop).toBeGreaterThanOrEqual(16);
      }

      // Scrollable step clearance helper guarantees >= 240px unobstructed clearance
      const step3ScrollY = computeSpotlightScrollOffset({
        targetOffsetY: 360,
        targetHeight: 48,
        scrollViewportHeight: 540,
        preferredZone: "upper",
        minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
      });
      const step3TopInScroll = 360 - step3ScrollY;
      expect(540 - (step3TopInScroll + 48)).toBeGreaterThanOrEqual(
        DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
      );

      const step4ScrollY = computeSpotlightScrollOffset({
        targetOffsetY: 980,
        targetHeight: 48,
        scrollViewportHeight: 540,
        preferredZone: "lower",
        minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
      });
      const step4TopInScroll = 980 - step4ScrollY;
      expect(step4TopInScroll).toBeGreaterThanOrEqual(
        DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
      );
      expect(step4TopInScroll + 48).toBeLessThanOrEqual(540);
    });
  });

  describe("Walkthrough first-open persistence & Dashboard manual replay", () => {
    it("marks dehealth.ui.walkthrough_seen.v1 as seen and suppresses future auto-open", async () => {
      const { adapter, map } = createMemoryWalkthroughStorage();

      // Fresh device -> unseen -> auto-opens when in app route with no blocking modals
      const initialState = await readWalkthroughSeenState(adapter);
      expect(initialState).toBe("unseen");
      expect(
        shouldAutoOpenWalkthrough({
          routeMode: "app",
          seenState: initialState,
          hasBlockingModalOpen: false
        })
      ).toBe(true);

      // Blocked while on onboarding/login or when a higher-priority modal is open
      expect(
        shouldAutoOpenWalkthrough({
          routeMode: "onboarding",
          seenState: initialState,
          hasBlockingModalOpen: false
        })
      ).toBe(false);
      expect(
        shouldAutoOpenWalkthrough({
          routeMode: "app",
          seenState: initialState,
          hasBlockingModalOpen: true
        })
      ).toBe(false);
      expect(
        shouldAutoOpenWalkthrough({
          routeMode: "app",
          seenState: "hydrating",
          hasBlockingModalOpen: false
        })
      ).toBe(false);

      // Complete/skip persists seen key
      const persisted = await markWalkthroughSeen(adapter);
      expect(persisted).toBe(true);
      expect(map.get(WALKTHROUGH_SEEN_STORAGE_KEY)).toBe("seen");

      // Subsequent launch resolves seen -> suppresses auto-open
      const nextLaunchState = await readWalkthroughSeenState(adapter);
      expect(nextLaunchState).toBe("seen");
      expect(
        shouldAutoOpenWalkthrough({
          routeMode: "app",
          seenState: nextLaunchState,
          hasBlockingModalOpen: false
        })
      ).toBe(false);

      // Unavailable storage fails closed (never auto-opens in headless tests)
      const unavailableState = await readWalkthroughSeenState(null);
      expect(unavailableState).toBe("unavailable");
      expect(
        shouldAutoOpenWalkthrough({
          routeMode: "app",
          seenState: unavailableState,
          hasBlockingModalOpen: false
        })
      ).toBe(false);
    });

    it("allows manual walkthrough replay via DashboardScreen Quick Guide button", () => {
      const onOpenWalkthrough = vi.fn();
      const nowMs = 1_730_000_000_000;
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, nowMs);
      const targetAssessment = evaluateDailyTarget(
        {
          age: DEFAULT_BASELINE_BIOMETRICS.age,
          gender: DEFAULT_BASELINE_BIOMETRICS.gender,
          bodyFatPct: DEFAULT_BASELINE_BIOMETRICS.bodyFatPct ?? 18.5,
          muscleMassKg: 35
        },
        nowMs - 60_000,
        nowMs
      );

      const tree = renderWithHarness(DashboardScreen, {
        streakCount: 4,
        tokenBalanceDht: "40.0",
        lastProofHash: null,
        targetAssessment,
        activeCycle: cycle,
        currentTimestampMs: nowMs,
        onOpenWalkthrough
      });

      const replayBtn = findElementByTestId(
        tree,
        "dashboard-replay-walkthrough-btn"
      );
      expect(replayBtn).not.toBeNull();
      expect(extractText(replayBtn)).toContain("Quick Guide");

      (replayBtn?.props.onPress as () => void)();
      expect(onOpenWalkthrough).toHaveBeenCalledTimes(1);
    });

    it("wires DashboardScreen and AnonymizedFeedScreen spotlight anchors and scroll preparers for embedded/external wallets and populated/empty feeds", async () => {
      const nowMs = 1_730_000_000_000;
      const cycle = generate14DayPlan(DEFAULT_BASELINE_BIOMETRICS, nowMs);
      const targetAssessment = evaluateDailyTarget(
        {
          age: DEFAULT_BASELINE_BIOMETRICS.age,
          gender: DEFAULT_BASELINE_BIOMETRICS.gender,
          bodyFatPct: DEFAULT_BASELINE_BIOMETRICS.bodyFatPct ?? 18.5,
          muscleMassKg: 35
        },
        nowMs - 60_000,
        nowMs
      );

      // 1. DashboardScreen (embedded session): registers all 4 Dashboard targets & preparers
      const dashRegistry = createSpotlightTargetRegistry();
      const dashTargetIds: string[] = [];
      const dashPreparerIds: string[] = [];
      const trackingDashRegistry = {
        ...dashRegistry,
        registerTarget: (targetId: Parameters<typeof dashRegistry.registerTarget>[0]) => {
          dashTargetIds.push(targetId);
          return dashRegistry.registerTarget(targetId);
        },
        registerPreparer: (
          targetId: Parameters<typeof dashRegistry.registerPreparer>[0],
          preparer: Parameters<typeof dashRegistry.registerPreparer>[1]
        ) => {
          if (preparer) {
            dashPreparerIds.push(targetId);
          }
          dashRegistry.registerPreparer(targetId, preparer);
        }
      };

      let dashTree = renderWithHarness(DashboardScreen, {
        streakCount: 4,
        tokenBalanceDht: "40.0",
        lastProofHash: null,
        targetAssessment,
        activeCycle: cycle,
        currentTimestampMs: nowMs,
        spotlightRegistry: trackingDashRegistry
      });
      expect(findElementByTestId(dashTree, "dashboard-mini-wallet-widget")).not.toBeNull();
      expect(dashTargetIds).toEqual(
        expect.arrayContaining([
          "dashboard-hero-stats",
          "dashboard-weight-log",
          "dashboard-cadence-calendar",
          "dashboard-wallet-card"
        ])
      );
      expect(dashPreparerIds).toEqual(
        expect.arrayContaining([
          "dashboard-hero-stats",
          "dashboard-weight-log",
          "dashboard-cadence-calendar",
          "dashboard-wallet-card"
        ])
      );

      // Expand Month view, then prepare dashboard-cadence-calendar -> collapses back to compact Week view
      (findElementByTestId(dashTree, "cadence-view-toggle")!.props
        .onPress as () => void)();
      dashTree = renderWithHarness(DashboardScreen, {
        streakCount: 4,
        tokenBalanceDht: "40.0",
        lastProofHash: null,
        targetAssessment,
        activeCycle: cycle,
        currentTimestampMs: nowMs,
        spotlightRegistry: trackingDashRegistry
      });
      expect(findElementByTestId(dashTree, "cadence-month-grid")).not.toBeNull();
      await trackingDashRegistry.prepareTarget("dashboard-cadence-calendar", {
        scrollZone: "upper",
        minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
      });
      dashTree = renderWithHarness(DashboardScreen, {
        streakCount: 4,
        tokenBalanceDht: "40.0",
        lastProofHash: null,
        targetAssessment,
        activeCycle: cycle,
        currentTimestampMs: nowMs,
        spotlightRegistry: trackingDashRegistry
      });
      expect(findElementByTestId(dashTree, "cadence-week-grid")).not.toBeNull();

      // 2. DashboardScreen (external WalletConnect session): still registers dashboard-wallet-card
      resetHarness();
      const wcTargetIds: string[] = [];
      const wcRegistry = {
        ...dashRegistry,
        registerTarget: (targetId: Parameters<typeof dashRegistry.registerTarget>[0]) => {
          wcTargetIds.push(targetId);
          return dashRegistry.registerTarget(targetId);
        }
      };
      const wcTree = renderWithHarness(DashboardScreen, {
        streakCount: 4,
        tokenBalanceDht: "40.0",
        lastProofHash: null,
        targetAssessment,
        activeCycle: cycle,
        currentTimestampMs: nowMs,
        authSession: {
          authMethod: "walletconnect",
          accountId: "wc:0x1111111111111111111111111111111111111111",
          walletAddress: "0x1111111111111111111111111111111111111111",
          displayLabel: "0x1111...1111",
          signedInAtMs: nowMs
        },
        spotlightRegistry: wcRegistry
      });
      expect(findElementByTestId(wcTree, "dashboard-external-wallet-card")).not.toBeNull();
      expect(wcTargetIds).toContain("dashboard-wallet-card");

      // 3. AnonymizedFeedScreen: registers feed-stream + feed-cheer-action preparers and targets when populated, and only feed-stream when empty
      resetHarness();
      const feedRegistry = createSpotlightTargetRegistry();
      const populatedFeedTargets: string[] = [];
      const feedPreparerIds: string[] = [];
      const trackingPopulatedFeedRegistry = {
        ...feedRegistry,
        registerTarget: (
          targetId: Parameters<typeof feedRegistry.registerTarget>[0]
        ) => {
          populatedFeedTargets.push(targetId);
          return feedRegistry.registerTarget(targetId);
        },
        registerPreparer: (
          targetId: Parameters<typeof feedRegistry.registerPreparer>[0],
          preparer: Parameters<typeof feedRegistry.registerPreparer>[1]
        ) => {
          if (preparer) {
            feedPreparerIds.push(targetId);
          }
          feedRegistry.registerPreparer(targetId, preparer);
        }
      };
      renderWithHarness(AnonymizedFeedScreen, {
        items: SAMPLE_FEED_ITEMS,
        isLoading: false,
        spotlightRegistry: trackingPopulatedFeedRegistry
      });
      expect(feedPreparerIds).toEqual(
        expect.arrayContaining(["feed-stream", "feed-cheer-action"])
      );
      renderToStaticMarkup(
        React.createElement(AnonymizedFeedScreen, {
          items: SAMPLE_FEED_ITEMS,
          isLoading: false,
          spotlightRegistry: trackingPopulatedFeedRegistry
        })
      );
      expect(populatedFeedTargets).toContain("feed-stream");
      expect(populatedFeedTargets).toContain("feed-cheer-action");

      resetHarness();
      const emptyFeedTargets: string[] = [];
      renderToStaticMarkup(
        React.createElement(AnonymizedFeedScreen, {
          items: [],
          isLoading: false,
          spotlightRegistry: {
            ...feedRegistry,
            registerTarget: (targetId) => {
              emptyFeedTargets.push(targetId);
              return feedRegistry.registerTarget(targetId);
            }
          }
        })
      );
      expect(emptyFeedTargets).toContain("feed-stream");
      expect(emptyFeedTargets).not.toContain("feed-cheer-action");
    });
  });

  describe("SkeletonBlock headless/theme safety", () => {
    it("renders SkeletonBlock cleanly in Light & Dark themes without Animated", () => {
      const lightMarkup = renderToStaticMarkup(
        React.createElement(
          ThemeContext.Provider,
          { value: createThemeValue("light") },
          React.createElement(SkeletonBlock, {
            width: "80%",
            height: 20,
            testID: "skeleton-light"
          })
        )
      );

      const darkMarkup = renderToStaticMarkup(
        React.createElement(
          ThemeContext.Provider,
          { value: createThemeValue("dark") },
          React.createElement(SkeletonBlock, {
            width: 120,
            height: 24,
            borderRadius: 12,
            testID: "skeleton-dark"
          })
        )
      );

      expect(lightMarkup).toContain('data-testid="skeleton-light"');
      expect(darkMarkup).toContain('data-testid="skeleton-dark"');
    });
  });

  describe("AnonymizedFeedScreen async loading skeletons", () => {
    it("renders feed-loading-skeleton when isLoading is true and items are empty, and hides it once items arrive", () => {
      const loadingMarkup = renderToStaticMarkup(
        React.createElement(AnonymizedFeedScreen, {
          items: [],
          isLoading: true
        })
      );
      expect(loadingMarkup).toContain('data-testid="feed-loading-skeleton"');
      expect(loadingMarkup).not.toContain("No Proofs Yet");

      const loadedMarkup = renderToStaticMarkup(
        React.createElement(AnonymizedFeedScreen, {
          items: SAMPLE_FEED_ITEMS,
          isLoading: true
        })
      );
      expect(loadedMarkup).not.toContain('data-testid="feed-loading-skeleton"');
      expect(loadedMarkup).toContain("@nova_strider");

      const emptyMarkup = renderToStaticMarkup(
        React.createElement(AnonymizedFeedScreen, {
          items: [],
          isLoading: false
        })
      );
      expect(emptyMarkup).not.toContain('data-testid="feed-loading-skeleton"');
      expect(emptyMarkup).toContain("No Proofs Yet");
    });
  });
});
