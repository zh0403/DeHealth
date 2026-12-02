import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Dimensions,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";

export const WALKTHROUGH_SEEN_STORAGE_KEY = "dehealth.ui.walkthrough_seen.v1";

export type WalkthroughSeenState =
  | "hydrating"
  | "unseen"
  | "seen"
  | "unavailable";

export interface WalkthroughStorageAdapter {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
}

interface AsyncStorageCandidate {
  readonly getItem?: unknown;
  readonly setItem?: unknown;
  readonly default?: unknown;
}

function asAsyncStorageCandidate(value: unknown): AsyncStorageCandidate | null {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  ) {
    return null;
  }
  return value as AsyncStorageCandidate;
}

function extractAsyncStorageAdapter(
  mod: unknown,
  depth: number = 0
): WalkthroughStorageAdapter | null {
  if (depth > 3) {
    return null;
  }
  const candidate = asAsyncStorageCandidate(mod);
  if (!candidate) {
    return null;
  }
  if (
    typeof candidate.getItem === "function" &&
    typeof candidate.setItem === "function"
  ) {
    const getItemFn = candidate.getItem as (
      key: string
    ) => Promise<string | null>;
    const setItemFn = candidate.setItem as (
      key: string,
      value: string
    ) => Promise<void>;
    return {
      getItem: (key: string) => getItemFn.call(candidate, key),
      setItem: (key: string, value: string) =>
        setItemFn.call(candidate, key, value)
    };
  }
  if (candidate.default !== undefined && candidate.default !== mod) {
    return extractAsyncStorageAdapter(candidate.default, depth + 1);
  }
  return null;
}

async function resolveDefaultWalkthroughStorage(): Promise<WalkthroughStorageAdapter | null> {
  try {
    const imported: unknown = await import(
      "@react-native-async-storage/async-storage"
    );
    const adapter = extractAsyncStorageAdapter(imported);
    if (adapter) {
      return adapter;
    }
  } catch {
    // Fall through to synchronous Metro/CJS require fallback.
  }

  try {
    if (typeof require === "function") {
      const required: unknown = require(
        "@react-native-async-storage/async-storage"
      ) as unknown;
      const adapter = extractAsyncStorageAdapter(required);
      if (adapter) {
        return adapter;
      }
    }
  } catch {
    // Non-fatal in memory-only or headless test environments.
  }

  return null;
}

function parseWalkthroughSeenFlag(
  raw: string | null | undefined
): "seen" | "unseen" {
  if (raw === "1" || raw === "true" || raw === "seen") {
    return "seen";
  }
  return "unseen";
}

/**
 * Reads the per-device walkthrough completion flag from local storage.
 * Returns `"unavailable"` if persistent storage cannot be resolved so the
 * tour never blocks headless or mocked test runtimes.
 */
export async function readWalkthroughSeenState(
  storageAdapter?: WalkthroughStorageAdapter | null
): Promise<"unseen" | "seen" | "unavailable"> {
  try {
    const adapter =
      storageAdapter === undefined
        ? await resolveDefaultWalkthroughStorage()
        : storageAdapter;
    if (!adapter) {
      return "unavailable";
    }
    const stored = await adapter.getItem(WALKTHROUGH_SEEN_STORAGE_KEY);
    return parseWalkthroughSeenFlag(stored);
  } catch {
    return "unavailable";
  }
}

/**
 * Marks the guided spotlight tour as completed on this device (non-sensitive UI
 * preference, never transmitted over the network or reset on sign-out).
 */
export async function markWalkthroughSeen(
  storageAdapter?: WalkthroughStorageAdapter | null
): Promise<boolean> {
  try {
    const adapter =
      storageAdapter === undefined
        ? await resolveDefaultWalkthroughStorage()
        : storageAdapter;
    if (!adapter) {
      return false;
    }
    await adapter.setItem(WALKTHROUGH_SEEN_STORAGE_KEY, "seen");
    return true;
  } catch {
    return false;
  }
}

/**
 * Pure gating predicate ensuring the spotlight tour auto-opens only after login
 * and onboarding have finished (`routeMode === "app"`), when no higher-priority
 * modal is active, and only if persistent storage explicitly resolved `"unseen"`.
 */
export function shouldAutoOpenWalkthrough(params: {
  readonly routeMode: string;
  readonly seenState: WalkthroughSeenState;
  readonly hasBlockingModalOpen: boolean;
}): boolean {
  return (
    params.routeMode === "app" &&
    params.seenState === "unseen" &&
    !params.hasBlockingModalOpen
  );
}

/**
 * Active app tabs coordinated by the cross-tab Spotlight Coach-Mark Tour.
 */
export type SpotlightTourTab = "checkin" | "dashboard" | "feed";

/**
 * Extensible target IDs for the live-UI Spotlight Coach-Mark Tour.
 * To add a new step: add its target ID here, attach `registerTarget("<id>")`
 * to a `<View collapsable={false}>` anchor, and append a step to `SPOTLIGHT_TOUR_STEPS`.
 */
export type SpotlightTargetId =
  | "header-metrics"
  | "theme-toggle"
  | "checkin-quick-actions"
  | "checkin-proof-cta"
  | "dashboard-hero-stats"
  | "dashboard-weight-log"
  | "dashboard-cadence-calendar"
  | "dashboard-wallet-card"
  | "feed-stream"
  | "feed-cheer-action";

export type SpotlightScrollZone = "upper" | "lower";

export const DEFAULT_MIN_TOOLTIP_CLEARANCE_PX = 240;

export interface SpotlightTourStep {
  readonly id: string;
  readonly targetId: SpotlightTargetId;
  readonly targetTab: SpotlightTourTab;
  readonly fallbackTargetId?: SpotlightTargetId;
  readonly title: string;
  readonly description: string;
  readonly cutoutPadding?: number;
  readonly cutoutRadius?: number;
  readonly scrollZone?: SpotlightScrollZone;
  readonly minTooltipClearancePx?: number;
}

export const SPOTLIGHT_TOUR_STEPS: readonly SpotlightTourStep[] = [
  {
    id: "header-metrics",
    targetId: "header-metrics",
    targetTab: "checkin",
    title: "Streak & $DHT Rewards",
    description:
      "Track your live daily streak and $DHT balance here. Tap your balance anytime to view perks.",
    cutoutPadding: 6,
    cutoutRadius: 14
  },
  {
    id: "theme-toggle",
    targetId: "theme-toggle",
    targetTab: "checkin",
    title: "Light & Dark Theme",
    description:
      "Switch instantly between crisp Light Mode and calm Dark Mode with a single tap.",
    cutoutPadding: 6,
    cutoutRadius: 20
  },
  {
    id: "checkin-quick-actions",
    targetId: "checkin-quick-actions",
    targetTab: "checkin",
    title: "Quick Micro Check-In",
    description:
      "Complete a workout or meal in one tap under Quick Check, or switch to Detailed Log for full macros.",
    cutoutPadding: 8,
    cutoutRadius: 24,
    scrollZone: "upper",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  },
  {
    id: "checkin-proof-cta",
    targetId: "checkin-proof-cta",
    targetTab: "checkin",
    title: "Daily On-Chain Proof",
    description:
      "Sign a zero-egress Keccak-256 & EIP-712 proof to earn +10 $DHT while raw biometrics stay local.",
    cutoutPadding: 8,
    cutoutRadius: 16,
    scrollZone: "lower",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  },
  {
    id: "dashboard-hero-stats",
    targetId: "dashboard-hero-stats",
    targetTab: "dashboard",
    title: "14-Day Adaptive Cycle",
    description:
      "Follow your daily progress ring, cycle day, active streak, $DHT balance, and active training goal.",
    cutoutPadding: 8,
    cutoutRadius: 18,
    scrollZone: "upper",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  },
  {
    id: "dashboard-weight-log",
    targetId: "dashboard-weight-log",
    targetTab: "dashboard",
    title: "Morning Weight Log",
    description:
      "Log encrypted weigh-ins to track your 7-day rolling weight average and mid-cycle adaptation guard.",
    cutoutPadding: 8,
    cutoutRadius: 16,
    scrollZone: "upper",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  },
  {
    id: "dashboard-cadence-calendar",
    targetId: "dashboard-cadence-calendar",
    targetTab: "dashboard",
    title: "Consistency Calendar",
    description:
      "Toggle between compact Monday–Sunday Week and full Month views with your Cycle Start date marked.",
    cutoutPadding: 8,
    cutoutRadius: 18,
    scrollZone: "upper",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  },
  {
    id: "dashboard-wallet-card",
    targetId: "dashboard-wallet-card",
    targetTab: "dashboard",
    title: "Arbitrum Sepolia Wallet",
    description:
      "Check live $ETH gas and $DHT reward balances, copy your 0x address, or manage wallet controls.",
    cutoutPadding: 8,
    cutoutRadius: 16,
    scrollZone: "lower",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  },
  {
    id: "feed-stream",
    targetId: "feed-stream",
    targetTab: "feed",
    title: "Community Habit Feed",
    description:
      "Explore pseudonymous on-chain streak proofs verified on Arbitrum Sepolia with zero biometric disclosure.",
    cutoutPadding: 8,
    cutoutRadius: 18,
    scrollZone: "upper",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  },
  {
    id: "feed-cheer-action",
    targetId: "feed-cheer-action",
    targetTab: "feed",
    fallbackTargetId: "feed-stream",
    title: "Peer Cheers & Controls",
    description:
      "Send one peer cheer per verified proof and manage or delete your own shared posts anytime.",
    cutoutPadding: 6,
    cutoutRadius: 14,
    scrollZone: "lower",
    minTooltipClearancePx: DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
  }
];

export interface SpotlightTargetRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SpotlightViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface SpotlightDomRectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface SpotlightMeasurableNode {
  readonly measureInWindow?: (
    callback: (x: number, y: number, width: number, height: number) => void
  ) => void;
  readonly getBoundingClientRect?: () => SpotlightDomRectLike;
  readonly getNode?: () => SpotlightMeasurableNode | null | undefined;
  readonly _node?: SpotlightMeasurableNode | null;
  readonly _nativeNode?: SpotlightMeasurableNode | null;
}

export type SpotlightTargetRefCallback = (
  node: SpotlightMeasurableNode | null
) => void;

export type SpotlightTargetRegistrar = (
  targetId: SpotlightTargetId
) => SpotlightTargetRefCallback;

export interface SpotlightPrepareOptions {
  readonly scrollZone?: SpotlightScrollZone;
  readonly minTooltipClearancePx: number;
}

export type SpotlightTargetPreparer = (
  targetId: SpotlightTargetId,
  options?: SpotlightPrepareOptions
) => Promise<void> | void;

export interface SpotlightTargetRegistry {
  readonly registerTarget: SpotlightTargetRegistrar;
  readonly registerPreparer: (
    targetId: SpotlightTargetId,
    preparer: SpotlightTargetPreparer | null
  ) => void;
  readonly prepareTarget: (
    targetId: SpotlightTargetId,
    options?: SpotlightPrepareOptions
  ) => Promise<void>;
  readonly measureTarget: (
    targetId: SpotlightTargetId
  ) => Promise<SpotlightTargetRect | null>;
}

function isValidTargetRect(
  rect: SpotlightTargetRect | null | undefined
): rect is SpotlightTargetRect {
  return (
    Boolean(rect) &&
    Number.isFinite(rect!.x) &&
    Number.isFinite(rect!.y) &&
    Number.isFinite(rect!.width) &&
    Number.isFinite(rect!.height) &&
    rect!.width > 0 &&
    rect!.height > 0
  );
}

/**
 * Normalizes a measured target rect into the Spotlight overlay container's
 * local coordinate space by subtracting the overlay container's own origin.
 * Eliminates Android status-bar / translucent-window drift and desktop Web
 * centered-frame offsets identically across all platforms.
 */
export function normalizeSpotlightTargetRect(
  targetRect: SpotlightTargetRect | null | undefined,
  overlayOriginRect: SpotlightTargetRect | null | undefined
): SpotlightTargetRect | null {
  if (!isValidTargetRect(targetRect)) {
    return null;
  }
  if (
    !overlayOriginRect ||
    !Number.isFinite(overlayOriginRect.x) ||
    !Number.isFinite(overlayOriginRect.y)
  ) {
    return targetRect;
  }
  return {
    x: targetRect.x - overlayOriginRect.x,
    y: targetRect.y - overlayOriginRect.y,
    width: targetRect.width,
    height: targetRect.height
  };
}

function readDomBoundingRect(
  node: SpotlightMeasurableNode | null | undefined,
  depth: number = 0
): SpotlightTargetRect | null {
  if (!node || depth > 3) {
    return null;
  }
  if (typeof node.getBoundingClientRect === "function") {
    try {
      const domRect = node.getBoundingClientRect();
      const candidate: SpotlightTargetRect = {
        x: domRect.left,
        y: domRect.top,
        width: domRect.width,
        height: domRect.height
      };
      return isValidTargetRect(candidate) ? candidate : null;
    } catch {
      return null;
    }
  }
  if (typeof node.getNode === "function") {
    try {
      const unwrapped = node.getNode();
      if (unwrapped && unwrapped !== node) {
        return readDomBoundingRect(unwrapped, depth + 1);
      }
    } catch {
      return null;
    }
  }
  if (node._node && node._node !== node) {
    return readDomBoundingRect(node._node, depth + 1);
  }
  if (node._nativeNode && node._nativeNode !== node) {
    return readDomBoundingRect(node._nativeNode, depth + 1);
  }
  return null;
}

/**
 * Measures a React Native (`measureInWindow`) or Web (`getBoundingClientRect`)
 * anchor node cleanly, returning `null` if unavailable or zero-sized.
 */
export function measureSpotlightNode(
  node: SpotlightMeasurableNode | null | undefined
): Promise<SpotlightTargetRect | null> {
  if (!node) {
    return Promise.resolve(null);
  }

  const isWeb =
    typeof Platform === "object" && Platform !== null && Platform.OS === "web";

  if (isWeb) {
    const domCandidate = readDomBoundingRect(node);
    if (domCandidate) {
      return Promise.resolve(domCandidate);
    }
  }

  if (typeof node.measureInWindow === "function") {
    return new Promise<SpotlightTargetRect | null>((resolve) => {
      try {
        node.measureInWindow!((x, y, width, height) => {
          const candidate: SpotlightTargetRect = { x, y, width, height };
          resolve(isValidTargetRect(candidate) ? candidate : null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  const fallbackDomCandidate = readDomBoundingRect(node);
  return Promise.resolve(fallbackDomCandidate);
}

/**
 * Creates a lightweight imperative registry mapping `SpotlightTargetId` anchors
 * to measurable refs and optional pre-measurement scroll preparers.
 */
export function createSpotlightTargetRegistry(): SpotlightTargetRegistry {
  const nodes = new Map<SpotlightTargetId, SpotlightMeasurableNode>();
  const refCallbacks = new Map<SpotlightTargetId, SpotlightTargetRefCallback>();
  const preparers = new Map<SpotlightTargetId, SpotlightTargetPreparer>();

  const registerTarget: SpotlightTargetRegistrar = (
    targetId: SpotlightTargetId
  ): SpotlightTargetRefCallback => {
    const cached = refCallbacks.get(targetId);
    if (cached) {
      return cached;
    }
    const callback: SpotlightTargetRefCallback = (node) => {
      if (node) {
        nodes.set(targetId, node);
      } else {
        nodes.delete(targetId);
      }
    };
    refCallbacks.set(targetId, callback);
    return callback;
  };

  const registerPreparer = (
    targetId: SpotlightTargetId,
    preparer: SpotlightTargetPreparer | null
  ): void => {
    if (preparer) {
      preparers.set(targetId, preparer);
    } else {
      preparers.delete(targetId);
    }
  };

  const prepareTarget = async (
    targetId: SpotlightTargetId,
    options?: SpotlightPrepareOptions
  ): Promise<void> => {
    const preparer = preparers.get(targetId);
    if (!preparer) {
      return;
    }
    try {
      if (options !== undefined) {
        await Promise.resolve(preparer(targetId, options));
      } else {
        await Promise.resolve(preparer(targetId));
      }
    } catch {
      // Non-fatal if scroll view ref is unavailable
    }
  };

  const measureTarget = async (
    targetId: SpotlightTargetId
  ): Promise<SpotlightTargetRect | null> => {
    return measureSpotlightNode(nodes.get(targetId));
  };

  return {
    registerTarget,
    registerPreparer,
    prepareTarget,
    measureTarget
  };
}

export interface SpotlightCutoutBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly borderRadius: number;
}

export interface SpotlightTooltipLayout {
  readonly mode: "spotlight" | "centered";
  readonly placement: "above" | "below" | "center";
  readonly cutout: SpotlightCutoutBox | null;
  readonly cardLeft: number;
  readonly cardTop: number;
  readonly cardWidth: number;
  readonly caretLeft: number | null;
  readonly caretDirection: "up" | "down" | null;
}

const DEFAULT_EDGE_MARGIN = 16;
const MAX_TOOLTIP_WIDTH = 344;
const MIN_TOOLTIP_WIDTH = 220;
const DEFAULT_CARD_HEIGHT = 204;
const TOOLTIP_GAP = 14;
const CARET_WIDTH = 16;
const CARET_EDGE_INSET = 22;

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

export interface SpotlightBackdropPanels {
  readonly top: {
    readonly top: 0;
    readonly left: 0;
    readonly right: 0;
    readonly height: number;
  };
  readonly bottom: {
    readonly top: number;
    readonly left: 0;
    readonly right: 0;
    readonly bottom: 0;
  };
  readonly left: {
    readonly top: number;
    readonly left: 0;
    readonly width: number;
    readonly height: number;
  };
  readonly right: {
    readonly top: number;
    readonly left: number;
    readonly right: 0;
    readonly height: number;
  };
}

/**
 * Computes strictly non-overlapping 4-panel backdrop bounds covering
 * `[0, overlayWidth] x [0, overlayHeight]` with exact integer-aligned edges so
 * semi-transparent panels never alpha-stack into visible seam lines.
 */
export function computeSpotlightBackdropPanels(
  cutout: SpotlightCutoutBox,
  viewport: SpotlightViewportSize
): SpotlightBackdropPanels {
  const maxWidth =
    Number.isFinite(viewport.width) && viewport.width > 0
      ? Math.round(viewport.width)
      : 0;
  const maxHeight =
    Number.isFinite(viewport.height) && viewport.height > 0
      ? Math.round(viewport.height)
      : 0;

  const cutoutLeft = Math.round(clampNumber(cutout.x, 0, maxWidth));
  const cutoutTop = Math.round(clampNumber(cutout.y, 0, maxHeight));
  const cutoutRight = Math.round(
    clampNumber(cutout.x + cutout.width, cutoutLeft, maxWidth)
  );
  const cutoutBottom = Math.round(
    clampNumber(cutout.y + cutout.height, cutoutTop, maxHeight)
  );
  const cutoutHeight = cutoutBottom - cutoutTop;

  return {
    top: { top: 0, left: 0, right: 0, height: cutoutTop },
    bottom: { top: cutoutBottom, left: 0, right: 0, bottom: 0 },
    left: {
      top: cutoutTop,
      left: 0,
      width: cutoutLeft,
      height: cutoutHeight
    },
    right: {
      top: cutoutTop,
      left: cutoutRight,
      right: 0,
      height: cutoutHeight
    }
  };
}

export interface SpotlightScrollOffsetParams {
  readonly targetOffsetY: number;
  readonly targetHeight: number;
  readonly scrollViewportHeight: number;
  readonly preferredZone?: SpotlightScrollZone;
  readonly minTooltipClearancePx?: number;
  readonly topInsetPadding?: number;
  readonly bottomInsetPadding?: number;
}

/**
 * Computes a clearance-aware vertical ScrollView offset that positions a
 * spotlight target in an upper or lower viewport zone so at least
 * `minTooltipClearancePx` (default 240px) remains unobstructed for the tooltip card.
 */
export function computeSpotlightScrollOffset(
  params: SpotlightScrollOffsetParams
): number {
  const safeOffsetY =
    Number.isFinite(params.targetOffsetY) && params.targetOffsetY > 0
      ? params.targetOffsetY
      : 0;
  const safeTargetHeight =
    Number.isFinite(params.targetHeight) && params.targetHeight > 0
      ? params.targetHeight
      : 48;
  const safeViewportHeight =
    Number.isFinite(params.scrollViewportHeight) &&
    params.scrollViewportHeight > 0
      ? params.scrollViewportHeight
      : 540;
  const minClearance =
    typeof params.minTooltipClearancePx === "number" &&
    Number.isFinite(params.minTooltipClearancePx) &&
    params.minTooltipClearancePx > 0
      ? params.minTooltipClearancePx
      : DEFAULT_MIN_TOOLTIP_CLEARANCE_PX;
  const topInset =
    typeof params.topInsetPadding === "number" &&
    Number.isFinite(params.topInsetPadding) &&
    params.topInsetPadding >= 0
      ? params.topInsetPadding
      : 20;
  const bottomInset =
    typeof params.bottomInsetPadding === "number" &&
    Number.isFinite(params.bottomInsetPadding) &&
    params.bottomInsetPadding >= 0
      ? params.bottomInsetPadding
      : 24;

  if (params.preferredZone === "lower") {
    const desiredTopInScroll = Math.max(
      0,
      safeViewportHeight - bottomInset - safeTargetHeight
    );
    return Math.max(0, Math.round(safeOffsetY - desiredTopInScroll));
  }

  const maxTopForBelowClearance = Math.max(
    0,
    safeViewportHeight - safeTargetHeight - minClearance
  );
  const desiredTopInScroll = Math.min(topInset, maxTopForBelowClearance);
  return Math.max(0, Math.round(safeOffsetY - desiredTopInScroll));
}

/**
 * Pure geometry solver computing the spotlight cutout rectangle, optimal tooltip
 * placement (always selecting the side with greater vertical viewport space), and
 * horizontal directional caret offset clamped safely inside card bounds.
 * Falls back cleanly to a centered modal card when target bounds are absent.
 */
export function computeSpotlightLayout(params: {
  readonly targetRect: SpotlightTargetRect | null;
  readonly viewport: SpotlightViewportSize;
  readonly cutoutPadding?: number;
  readonly cutoutRadius?: number;
  readonly cardHeight?: number;
}): SpotlightTooltipLayout {
  const viewportWidth =
    Number.isFinite(params.viewport.width) && params.viewport.width > 0
      ? Math.round(params.viewport.width)
      : 390;
  const viewportHeight =
    Number.isFinite(params.viewport.height) && params.viewport.height > 0
      ? Math.round(params.viewport.height)
      : 844;
  const cardWidth = Math.min(
    MAX_TOOLTIP_WIDTH,
    Math.max(MIN_TOOLTIP_WIDTH, viewportWidth - DEFAULT_EDGE_MARGIN * 2)
  );
  const cardHeight =
    typeof params.cardHeight === "number" &&
    Number.isFinite(params.cardHeight) &&
    params.cardHeight > 0
      ? params.cardHeight
      : DEFAULT_CARD_HEIGHT;

  const centeredFallback: SpotlightTooltipLayout = {
    mode: "centered",
    placement: "center",
    cutout: null,
    cardLeft: Math.round((viewportWidth - cardWidth) / 2),
    cardTop: Math.max(
      DEFAULT_EDGE_MARGIN,
      Math.round((viewportHeight - cardHeight) / 2)
    ),
    cardWidth,
    caretLeft: null,
    caretDirection: null
  };

  if (!isValidTargetRect(params.targetRect)) {
    return centeredFallback;
  }

  const padding =
    typeof params.cutoutPadding === "number" &&
    Number.isFinite(params.cutoutPadding) &&
    params.cutoutPadding >= 0
      ? params.cutoutPadding
      : 7;
  const borderRadius =
    typeof params.cutoutRadius === "number" &&
    Number.isFinite(params.cutoutRadius) &&
    params.cutoutRadius >= 0
      ? params.cutoutRadius
      : 14;

  const left = Math.round(
    clampNumber(params.targetRect.x - padding, 0, viewportWidth)
  );
  const top = Math.round(
    clampNumber(params.targetRect.y - padding, 0, viewportHeight)
  );
  const right = Math.round(
    clampNumber(
      params.targetRect.x + params.targetRect.width + padding,
      left,
      viewportWidth
    )
  );
  const bottom = Math.round(
    clampNumber(
      params.targetRect.y + params.targetRect.height + padding,
      top,
      viewportHeight
    )
  );
  const cutoutWidth = right - left;
  const cutoutHeight = bottom - top;

  if (cutoutWidth <= 0 || cutoutHeight <= 0) {
    return centeredFallback;
  }

  const cutout: SpotlightCutoutBox = {
    x: left,
    y: top,
    width: cutoutWidth,
    height: cutoutHeight,
    borderRadius
  };

  const targetCenterX = left + cutoutWidth / 2;
  const maxCardLeft = Math.max(
    DEFAULT_EDGE_MARGIN,
    viewportWidth - DEFAULT_EDGE_MARGIN - cardWidth
  );
  const cardLeft = Math.round(
    clampNumber(targetCenterX - cardWidth / 2, DEFAULT_EDGE_MARGIN, maxCardLeft)
  );

  const spaceBelow = viewportHeight - bottom - DEFAULT_EDGE_MARGIN;
  const spaceAbove = top - DEFAULT_EDGE_MARGIN;
  const placement: "above" | "below" =
    spaceBelow >= spaceAbove ? "below" : "above";
  const availableSpace = placement === "below" ? spaceBelow : spaceAbove;
  const effectiveGap =
    availableSpace >= cardHeight + TOOLTIP_GAP
      ? TOOLTIP_GAP
      : Math.max(0, availableSpace - cardHeight);

  const maxCardTop = Math.max(
    DEFAULT_EDGE_MARGIN,
    viewportHeight - DEFAULT_EDGE_MARGIN - cardHeight
  );
  const rawCardTop =
    placement === "below"
      ? bottom + effectiveGap
      : top - effectiveGap - cardHeight;
  const cardTop = Math.round(
    clampNumber(rawCardTop, DEFAULT_EDGE_MARGIN, maxCardTop)
  );

  const maxCaretLeft = Math.max(
    CARET_EDGE_INSET,
    cardWidth - CARET_EDGE_INSET - CARET_WIDTH
  );
  const caretLeft = Math.round(
    clampNumber(
      targetCenterX - cardLeft - CARET_WIDTH / 2,
      CARET_EDGE_INSET,
      maxCaretLeft
    )
  );

  return {
    mode: "spotlight",
    placement,
    cutout,
    cardLeft,
    cardTop,
    cardWidth,
    caretLeft,
    caretDirection: placement === "below" ? "up" : "down"
  };
}

function readViewportSize(): SpotlightViewportSize {
  try {
    if (
      typeof Dimensions === "object" &&
      Dimensions !== null &&
      typeof Dimensions.get === "function"
    ) {
      const win = Dimensions.get("window");
      if (
        typeof win?.width === "number" &&
        win.width > 0 &&
        typeof win?.height === "number" &&
        win.height > 0
      ) {
        return { width: win.width, height: win.height };
      }
    }
  } catch {
    // Non-fatal in headless test environments
  }
  return { width: 390, height: 844 };
}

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

export interface AppWalkthroughModalProps {
  readonly visible: boolean;
  readonly onComplete: () => void;
  readonly initialStepIndex?: number;
  /** Optional legacy alias for `initialStepIndex`. */
  readonly initialSlideIndex?: number;
  readonly steps?: readonly SpotlightTourStep[];
  readonly activeTab?: SpotlightTourTab;
  readonly onRequestTabChange?: (tab: SpotlightTourTab) => void;
  readonly targetRegistry?: SpotlightTargetRegistry | null;
  /** Optional measurable overlay host override for deterministic coordinate-origin tests. */
  readonly overlayNodeOverride?: SpotlightMeasurableNode | null;
}

function clampStepIndex(index: number, totalSteps: number): number {
  if (!Number.isFinite(index) || totalSteps <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(totalSteps - 1, Math.trunc(index)));
}

function scheduleFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(callback);
    return () => {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(id);
      }
    };
  }
  const timer = setTimeout(callback, 16);
  return () => {
    clearTimeout(timer);
  };
}

export const AppWalkthroughModal: React.FC<AppWalkthroughModalProps> = ({
  visible,
  onComplete,
  initialStepIndex,
  initialSlideIndex = 0,
  steps = SPOTLIGHT_TOUR_STEPS,
  activeTab,
  onRequestTabChange,
  targetRegistry = null,
  overlayNodeOverride = null
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const effectiveSteps = steps.length > 0 ? steps : SPOTLIGHT_TOUR_STEPS;
  const resolvedInitialIndex = initialStepIndex ?? initialSlideIndex;

  const [stepIndex, setStepIndex] = useState<number>(() =>
    clampStepIndex(resolvedInitialIndex, effectiveSteps.length)
  );
  const [viewport, setViewport] = useState<SpotlightViewportSize>(() =>
    readViewportSize()
  );
  const [measuredTarget, setMeasuredTarget] = useState<{
    readonly stepId: string;
    readonly targetId: SpotlightTargetId;
    readonly rect: SpotlightTargetRect | null;
  } | null>(null);
  const [measuredCardHeight, setMeasuredCardHeight] =
    useState<number>(DEFAULT_CARD_HEIGHT);
  const [resizeTick, setResizeTick] = useState<number>(0);

  const wasVisibleRef = useRef<boolean>(visible);
  const measureRequestIdRef = useRef<number>(0);
  const overlayNodeRef = useRef<SpotlightMeasurableNode | null>(null);
  const lastRequestedTabRef = useRef<SpotlightTourTab | null>(null);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onRequestTabChangeRef = useRef(onRequestTabChange);
  onRequestTabChangeRef.current = onRequestTabChange;

  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      setStepIndex(clampStepIndex(resolvedInitialIndex, effectiveSteps.length));
      setViewport(readViewportSize());
      setMeasuredTarget(null);
      lastRequestedTabRef.current = null;
    } else if (!visible && wasVisibleRef.current) {
      lastRequestedTabRef.current = null;
    }
    wasVisibleRef.current = visible;
  }, [visible, resolvedInitialIndex, effectiveSteps.length]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const cleanups: Array<() => void> = [];

    try {
      if (
        typeof Dimensions === "object" &&
        Dimensions !== null &&
        typeof Dimensions.addEventListener === "function"
      ) {
        const subscription = Dimensions.addEventListener("change", ({ window }) => {
          if (
            typeof window?.width === "number" &&
            window.width > 0 &&
            typeof window?.height === "number" &&
            window.height > 0
          ) {
            setViewport((prev) =>
              prev.width === window.width && prev.height === window.height
                ? prev
                : { width: window.width, height: window.height }
            );
            setResizeTick((prev) => prev + 1);
          }
        });
        if (subscription && typeof subscription.remove === "function") {
          cleanups.push(() => {
            subscription.remove();
          });
        }
      }
    } catch {
      // Non-fatal in headless test environments
    }

    try {
      if (
        typeof BackHandler === "object" &&
        BackHandler !== null &&
        typeof BackHandler.addEventListener === "function"
      ) {
        const backSub = BackHandler.addEventListener("hardwareBackPress", () => {
          onCompleteRef.current();
          return true;
        });
        if (backSub && typeof backSub.remove === "function") {
          cleanups.push(() => {
            backSub.remove();
          });
        }
      }
    } catch {
      // Non-fatal outside Android
    }

    try {
      if (
        typeof Platform === "object" &&
        Platform !== null &&
        Platform.OS === "web" &&
        typeof window !== "undefined" &&
        typeof window.addEventListener === "function"
      ) {
        const handleWebResize = (): void => {
          setResizeTick((prev) => prev + 1);
        };
        const handleWebKeyDown = (event: KeyboardEvent): void => {
          if (event.key === "Escape") {
            onCompleteRef.current();
          }
        };
        window.addEventListener("resize", handleWebResize);
        window.addEventListener("keydown", handleWebKeyDown);
        cleanups.push(() => {
          window.removeEventListener("resize", handleWebResize);
          window.removeEventListener("keydown", handleWebKeyDown);
        });
      }
    } catch {
      // Non-fatal in non-DOM runtimes
    }

    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  }, [visible]);

  const activeStep = effectiveSteps[stepIndex] ?? effectiveSteps[0]!;
  const isWaitingForTabSwitch =
    activeTab !== undefined && activeTab !== activeStep.targetTab;

  useEffect(() => {
    if (!visible) {
      return;
    }
    const requiredTab = activeStep.targetTab;
    if (activeTab !== undefined) {
      if (activeTab !== requiredTab) {
        lastRequestedTabRef.current = requiredTab;
        onRequestTabChangeRef.current?.(requiredTab);
      } else {
        lastRequestedTabRef.current = requiredTab;
      }
      return;
    }
    if (lastRequestedTabRef.current !== requiredTab) {
      lastRequestedTabRef.current = requiredTab;
      onRequestTabChangeRef.current?.(requiredTab);
    }
  }, [visible, activeTab, activeStep.targetTab]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    if (isWaitingForTabSwitch) {
      return;
    }
    if (!targetRegistry) {
      setMeasuredTarget(null);
      return;
    }

    let cancelled = false;
    const activeTimers: Array<ReturnType<typeof setTimeout>> = [];
    const activeFrameCancels: Array<() => void> = [];
    const requestId = ++measureRequestIdRef.current;
    const stepId = activeStep.id;
    const targetId = activeStep.targetId;
    const fallbackTargetId = activeStep.fallbackTargetId;
    const prepareOptions: SpotlightPrepareOptions | undefined =
      activeStep.scrollZone !== undefined ||
      activeStep.minTooltipClearancePx !== undefined
        ? {
            scrollZone: activeStep.scrollZone,
            minTooltipClearancePx:
              activeStep.minTooltipClearancePx ??
              DEFAULT_MIN_TOOLTIP_CLEARANCE_PX
          }
        : undefined;

    const prepareStepTarget = async (
      prepareId: SpotlightTargetId
    ): Promise<void> => {
      if (prepareOptions !== undefined) {
        await targetRegistry.prepareTarget(prepareId, prepareOptions);
      } else {
        await targetRegistry.prepareTarget(prepareId);
      }
    };

    const measureNow = async (): Promise<void> => {
      if (cancelled || measureRequestIdRef.current !== requestId) {
        return;
      }
      const overlayNode = overlayNodeOverride ?? overlayNodeRef.current;
      const [primaryRect, overlayRect] = await Promise.all([
        targetRegistry.measureTarget(targetId),
        measureSpotlightNode(overlayNode)
      ]);
      if (cancelled || measureRequestIdRef.current !== requestId) {
        return;
      }
      let resolvedTargetId: SpotlightTargetId = targetId;
      let rawTargetRect = primaryRect;
      if (
        !rawTargetRect &&
        fallbackTargetId &&
        fallbackTargetId !== targetId
      ) {
        await prepareStepTarget(fallbackTargetId);
        if (cancelled || measureRequestIdRef.current !== requestId) {
          return;
        }
        const fallbackRect = await targetRegistry.measureTarget(
          fallbackTargetId
        );
        if (cancelled || measureRequestIdRef.current !== requestId) {
          return;
        }
        if (fallbackRect) {
          rawTargetRect = fallbackRect;
          resolvedTargetId = fallbackTargetId;
        }
      }
      if (overlayRect) {
        setViewport((prev) =>
          Math.abs(prev.width - overlayRect.width) < 1 &&
          Math.abs(prev.height - overlayRect.height) < 1
            ? prev
            : { width: overlayRect.width, height: overlayRect.height }
        );
      }
      const normalizedRect = normalizeSpotlightTargetRect(
        rawTargetRect,
        overlayRect
      );
      setMeasuredTarget({
        stepId,
        targetId: resolvedTargetId,
        rect: normalizedRect
      });
    };

    const runMeasurement = async (): Promise<void> => {
      if (isVitestRuntime()) {
        await prepareStepTarget(targetId);
        if (cancelled || measureRequestIdRef.current !== requestId) {
          return;
        }
        await measureNow();
        return;
      }

      // Wait one paint frame so newly visible tabs finish layout before
      // running their scroll preparer and capturing overlay-relative bounds.
      const cancelPaintFrame = scheduleFrame(() => {
        void (async () => {
          await prepareStepTarget(targetId);
          if (cancelled || measureRequestIdRef.current !== requestId) {
            return;
          }
          const cancelInitialFrame = scheduleFrame(() => {
            void measureNow();
          });
          activeFrameCancels.push(cancelInitialFrame);

          for (const delayMs of [220, 480]) {
            const timer = setTimeout(() => {
              const cancelFrame = scheduleFrame(() => {
                void measureNow();
              });
              activeFrameCancels.push(cancelFrame);
            }, delayMs);
            activeTimers.push(timer);
          }
        })();
      });
      activeFrameCancels.push(cancelPaintFrame);
    };

    void runMeasurement();

    return () => {
      cancelled = true;
      for (const timer of activeTimers) {
        clearTimeout(timer);
      }
      for (const cancelFrame of activeFrameCancels) {
        cancelFrame();
      }
    };
  }, [
    visible,
    isWaitingForTabSwitch,
    activeStep.id,
    activeStep.targetId,
    activeStep.fallbackTargetId,
    activeStep.scrollZone,
    activeStep.minTooltipClearancePx,
    targetRegistry,
    overlayNodeOverride,
    resizeTick
  ]);

  if (!visible) {
    return null;
  }

  const totalSteps = effectiveSteps.length;
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === totalSteps - 1;
  const progressPct = Math.round(((stepIndex + 1) / totalSteps) * 100);
  const activeTargetRect =
    !isWaitingForTabSwitch && measuredTarget?.stepId === activeStep.id
      ? measuredTarget.rect
      : null;

  const layout = computeSpotlightLayout({
    targetRect: activeTargetRect,
    viewport,
    cutoutPadding: activeStep.cutoutPadding,
    cutoutRadius: activeStep.cutoutRadius,
    cardHeight: measuredCardHeight
  });

  const handleBack = (): void => {
    setStepIndex((prev) => Math.max(0, prev - 1));
  };

  const handleNextOrComplete = (): void => {
    if (isLastStep) {
      onComplete();
      return;
    }
    setStepIndex((prev) => Math.min(totalSteps - 1, prev + 1));
  };

  const handleOverlayLayout = (event: LayoutChangeEvent): void => {
    const nextWidth = event?.nativeEvent?.layout?.width;
    const nextHeight = event?.nativeEvent?.layout?.height;
    if (
      typeof nextWidth === "number" &&
      Number.isFinite(nextWidth) &&
      nextWidth > 0 &&
      typeof nextHeight === "number" &&
      Number.isFinite(nextHeight) &&
      nextHeight > 0
    ) {
      setViewport((prev) => {
        if (
          Math.abs(prev.width - nextWidth) < 1 &&
          Math.abs(prev.height - nextHeight) < 1
        ) {
          return prev;
        }
        return { width: nextWidth, height: nextHeight };
      });
      setResizeTick((prev) => prev + 1);
    }
  };

  const handleCardLayout = (event: LayoutChangeEvent): void => {
    const nextHeight = event?.nativeEvent?.layout?.height;
    if (
      typeof nextHeight === "number" &&
      Number.isFinite(nextHeight) &&
      nextHeight > 40 &&
      Math.abs(nextHeight - measuredCardHeight) >= 2
    ) {
      setMeasuredCardHeight(Math.round(nextHeight));
    }
  };

  const cutout = layout.cutout;
  const backdropPanels =
    layout.mode === "spotlight" && cutout
      ? computeSpotlightBackdropPanels(cutout, viewport)
      : null;

  return (
    <View
      ref={(node) => {
        overlayNodeRef.current = node as SpotlightMeasurableNode | null;
      }}
      collapsable={false}
      onLayout={handleOverlayLayout}
      testID="app-walkthrough-modal"
      accessibilityViewIsModal
      style={[
        StyleSheet.absoluteFill,
        layout.mode === "spotlight"
          ? styles.spotlightRoot
          : styles.centeredBackdrop
      ]}
    >
      {backdropPanels && cutout ? (
        <>
          {/* 4 strictly non-overlapping semi-transparent backdrop panels framing the live cutout */}
          <View
            testID="spotlight-backdrop-top"
            style={[styles.backdropPanel, backdropPanels.top]}
          />
          <View
            testID="spotlight-backdrop-bottom"
            style={[styles.backdropPanel, backdropPanels.bottom]}
          />
          <View
            testID="spotlight-backdrop-left"
            style={[styles.backdropPanel, backdropPanels.left]}
          />
          <View
            testID="spotlight-backdrop-right"
            style={[styles.backdropPanel, backdropPanels.right]}
          />

          {/* Crisp highlight ring outlining the live target cutout */}
          <View
            testID="spotlight-cutout-ring"
            pointerEvents="none"
            style={[
              styles.cutoutRing,
              {
                left: cutout.x,
                top: cutout.y,
                width: cutout.width,
                height: cutout.height,
                borderRadius: cutout.borderRadius
              }
            ]}
          />
        </>
      ) : null}

      {/* Floating Tooltip Coach-Mark Card */}
      <View
        testID="spotlight-tooltip-card"
        onLayout={handleCardLayout}
        style={[
          styles.card,
          layout.mode === "spotlight"
            ? {
                position: "absolute",
                left: layout.cardLeft,
                top: layout.cardTop,
                width: layout.cardWidth
              }
            : styles.centeredCard
        ]}
      >
        {layout.mode === "spotlight" &&
        layout.caretDirection === "up" &&
        layout.caretLeft !== null ? (
          <View
            testID="spotlight-caret-up"
            pointerEvents="none"
            style={[styles.caretUp, { left: layout.caretLeft }]}
          />
        ) : null}

        {layout.mode === "spotlight" &&
        layout.caretDirection === "down" &&
        layout.caretLeft !== null ? (
          <View
            testID="spotlight-caret-down"
            pointerEvents="none"
            style={[styles.caretDown, { left: layout.caretLeft }]}
          />
        ) : null}

        {/* Top Row: Step Counter (1 / 10) + Skip tour */}
        <View style={styles.topRow}>
          <View style={styles.stepCounterPill}>
            <Text testID="walkthrough-step-counter" style={styles.stepCounterText}>
              {stepIndex + 1} / {totalSteps}
            </Text>
          </View>
          <Pressable
            testID="walkthrough-skip-btn"
            accessibilityRole="button"
            accessibilityLabel="Skip tour"
            style={({ pressed }) => [
              styles.skipBtn,
              pressed ? styles.btnPressed : null
            ]}
            onPress={onComplete}
          >
            <Text style={styles.skipBtnText}>Skip tour</Text>
          </Pressable>
        </View>

        {/* Body: Bold Title + Concise 2-Line Description */}
        <Text style={styles.title}>{activeStep.title}</Text>
        <Text style={styles.description}>{activeStep.description}</Text>

        {/* Slim Horizontal Progress Bar */}
        <View
          testID="walkthrough-progress-track"
          style={styles.progressTrack}
        >
          <View
            testID="walkthrough-progress-fill"
            style={[styles.progressFill, { width: `${progressPct}%` }]}
          />
        </View>

        {/* Footer Row: Back + Filled Accent Next / Done */}
        <View style={styles.footerRow}>
          {!isFirstStep ? (
            <Pressable
              testID="walkthrough-back-btn"
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={({ pressed }) => [
                styles.backBtn,
                pressed ? styles.btnPressed : null
              ]}
              onPress={handleBack}
            >
              <AppIcon
                name="arrow-left"
                size={14}
                color={theme.colors.textPrimary}
              />
              <Text style={styles.backBtnText}>Back</Text>
            </Pressable>
          ) : (
            <View style={styles.footerSpacer} />
          )}

          <Pressable
            testID="walkthrough-next-btn"
            accessibilityRole="button"
            accessibilityLabel={isLastStep ? "Done" : "Next"}
            style={({ pressed }) => [
              styles.nextBtn,
              pressed ? styles.btnPressed : null
            ]}
            onPress={handleNextOrComplete}
          >
            <Text style={styles.nextBtnText}>
              {isLastStep ? "Done" : "Next →"}
            </Text>
            {isLastStep ? (
              <AppIcon
                name="check"
                size={14}
                color={theme.colors.accentText}
              />
            ) : null}
          </Pressable>
        </View>
      </View>
    </View>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows, typography, isDark } = theme;
  const backdropDimColor = isDark
    ? "rgba(2, 6, 23, 0.78)"
    : "rgba(15, 23, 42, 0.64)";
  const highlightRingColor = isDark
    ? "rgba(255, 255, 255, 0.9)"
    : colors.accent;

  return StyleSheet.create({
    spotlightRoot: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 1000
    },
    centeredBackdrop: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      zIndex: 1000,
      backgroundColor: backdropDimColor,
      justifyContent: "center",
      alignItems: "center",
      padding: 20
    },
    backdropPanel: {
      position: "absolute",
      backgroundColor: backdropDimColor
    },
    cutoutRing: {
      position: "absolute",
      borderWidth: 2,
      borderColor: highlightRingColor,
      backgroundColor: "transparent"
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 18,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      ...shadows.modal
    },
    centeredCard: {
      width: "100%",
      maxWidth: 344
    },
    caretUp: {
      position: "absolute",
      top: -9,
      width: 0,
      height: 0,
      borderLeftWidth: 8,
      borderRightWidth: 8,
      borderBottomWidth: 9,
      borderLeftColor: "transparent",
      borderRightColor: "transparent",
      borderBottomColor: colors.surface
    },
    caretDown: {
      position: "absolute",
      bottom: -9,
      width: 0,
      height: 0,
      borderLeftWidth: 8,
      borderRightWidth: 8,
      borderTopWidth: 9,
      borderLeftColor: "transparent",
      borderRightColor: "transparent",
      borderTopColor: colors.surface
    },
    topRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 10
    },
    stepCounterPill: {
      backgroundColor: colors.accentSoft,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    stepCounterText: {
      ...typography.tabularNums,
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent
    },
    skipBtn: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    skipBtnText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.textSecondary
    },
    title: {
      fontSize: 17,
      lineHeight: 22,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.25,
      marginBottom: 6
    },
    description: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.textSecondary,
      marginBottom: 14
    },
    progressTrack: {
      width: "100%",
      height: 4,
      borderRadius: radii.pill,
      backgroundColor: colors.surfaceMuted,
      overflow: "hidden",
      marginBottom: 14
    },
    progressFill: {
      height: "100%",
      borderRadius: radii.pill,
      backgroundColor: colors.accent
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10
    },
    footerSpacer: {
      flex: 1
    },
    backBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 40,
      paddingHorizontal: 14,
      paddingVertical: 9,
      borderRadius: radii.md,
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border
    },
    backBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    nextBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      minHeight: 40,
      minWidth: 104,
      paddingHorizontal: 16,
      paddingVertical: 9,
      borderRadius: radii.md,
      backgroundColor: colors.accent
    },
    nextBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accentText
    },
    btnPressed: {
      opacity: 0.78
    }
  });
}
