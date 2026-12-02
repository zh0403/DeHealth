import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

interface HarnessState {
  active: boolean;
  slots: unknown[];
  refs: { current: unknown }[];
  effects: { deps?: readonly unknown[]; cleanup?: (() => void) | void }[];
  pending: (() => void)[];
  stateIndex: number;
  refIndex: number;
  effectIndex: number;
  strictDoubleInvokeUpdater: boolean;
  functionalUpdaterCalls: number;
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
  strictDoubleInvokeUpdater: false,
  functionalUpdaterCalls: 0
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
      if (typeof next === "function") {
        harness.functionalUpdaterCalls += 1;
        const updater = next as (p: T) => T;
        if (harness.strictDoubleInvokeUpdater) {
          updater(prev);
        }
        harness.slots[i] = updater(prev);
      } else {
        harness.slots[i] = next;
      }
    };
    return [harness.slots[i] as T, setter];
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

  const useCallback = <T extends (...args: never[]) => unknown>(
    cb: T,
    deps: readonly unknown[]
  ): T => {
    if (!harness.active) {
      return actual.useCallback(cb, deps);
    }
    return cb;
  };

  return {
    ...actual,
    default: { ...actual, useState, useEffect, useMemo, useCallback, useRef },
    useState,
    useEffect,
    useMemo,
    useCallback,
    useRef
  };
});

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(s: T): T => s
  },
  View: (props: Record<string, unknown>) =>
    React.createElement("div", undefined, props.children as React.ReactNode),
  Text: (props: Record<string, unknown>) =>
    React.createElement("span", undefined, props.children as React.ReactNode),
  Pressable: (props: Record<string, unknown>) =>
    React.createElement("button", undefined, props.children as React.ReactNode),
  Modal: (props: Record<string, unknown>) =>
    props.visible === false
      ? null
      : React.createElement("div", undefined, props.children as React.ReactNode)
}));

import { AppIcon } from "../components/AppIcon";
import { WalletConnectQrModal } from "../components/WalletConnectQrModal";
import {
  DARK_THEME,
  LIGHT_THEME,
  THEME_MODE_STORAGE_KEY,
  ThemeContextValue,
  ThemeProvider,
  ThemeStorageAdapter,
  useTheme,
  useThemeController
} from "../theme";

function resetHarness(): void {
  harness.active = false;
  harness.slots = [];
  harness.refs = [];
  harness.effects = [];
  harness.pending = [];
  harness.stateIndex = 0;
  harness.refIndex = 0;
  harness.effectIndex = 0;
  harness.strictDoubleInvokeUpdater = false;
  harness.functionalUpdaterCalls = 0;
}

function runController(
  initialMode: "light" | "dark" = "light",
  storageAdapter?: ThemeStorageAdapter | null
): ThemeContextValue {
  harness.active = true;
  harness.stateIndex = 0;
  harness.refIndex = 0;
  harness.effectIndex = 0;
  const result = useThemeController(initialMode, storageAdapter);
  const toFlush = harness.pending.splice(0, harness.pending.length);
  for (const fx of toFlush) {
    fx();
  }
  harness.active = false;
  return result;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("Direction B Theme System & AppIcon", () => {
  it("defaults to light mode (LIGHT_THEME), toggles cleanly to dark (DARK_THEME), and persists via storage", async () => {
    resetHarness();
    const store = new Map<string, string>();
    const storageAdapter: ThemeStorageAdapter = {
      getItem: vi.fn(async (key: string) => store.get(key) ?? null),
      setItem: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
      })
    };

    const initial = runController("light", storageAdapter);
    await flushMicrotasks();

    expect(initial.mode).toBe("light");
    expect(initial.theme).toEqual(LIGHT_THEME);
    expect(initial.theme.colors.bg).toBe("#F6F7F9");
    expect(initial.theme.colors.accent).toBe("#0D9488");
    expect(initial.theme.statusBarStyle).toBe("dark-content");

    initial.toggleTheme();
    await flushMicrotasks();
    const darkState = runController("light", storageAdapter);

    expect(darkState.mode).toBe("dark");
    expect(darkState.theme).toEqual(DARK_THEME);
    expect(darkState.theme.colors.bg).toBe("#0B0D10");
    expect(darkState.theme.colors.accent).toBe("#14B8A6");
    expect(darkState.theme.statusBarStyle).toBe("light-content");
    expect(store.get(THEME_MODE_STORAGE_KEY)).toBe("dark");

    darkState.toggleTheme();
    await flushMicrotasks();
    const backToLight = runController("light", storageAdapter);

    expect(backToLight.mode).toBe("light");
    expect(backToLight.theme).toEqual(LIGHT_THEME);
    expect(store.get(THEME_MODE_STORAGE_KEY)).toBe("light");
  });

  it("hydrates persisted dark mode on mount and degrades gracefully on storage error", async () => {
    resetHarness();
    const hydratedStorage: ThemeStorageAdapter = {
      getItem: vi.fn(async () => "dark"),
      setItem: vi.fn(async () => undefined)
    };

    runController("light", hydratedStorage);
    await flushMicrotasks();
    const hydrated = runController("light", hydratedStorage);
    expect(hydrated.mode).toBe("dark");
    expect(hydrated.theme).toEqual(DARK_THEME);

    resetHarness();
    const failingStorage: ThemeStorageAdapter = {
      getItem: vi.fn(async () => {
        throw new Error("storage unavailable");
      }),
      setItem: vi.fn(async () => {
        throw new Error("write unavailable");
      })
    };

    const fallback = runController("light", failingStorage);
    await flushMicrotasks();
    expect(fallback.mode).toBe("light");
    expect(fallback.theme).toEqual(LIGHT_THEME);
    expect(() => fallback.toggleTheme()).not.toThrow();
  });

  it("falls back safely to LIGHT_THEME when useTheme() is called outside ThemeProvider", () => {
    const Probe: React.FC = () => {
      const { mode, theme } = useTheme();
      return React.createElement(
        "span",
        undefined,
        `${mode}:${theme.colors.bg}:${theme.colors.accent}`
      );
    };

    const standaloneMarkup = renderToStaticMarkup(React.createElement(Probe));
    expect(standaloneMarkup).toContain("light:#F6F7F9:#0D9488");

    const darkProvidedMarkup = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { initialMode: "dark", storageAdapter: null },
        React.createElement(Probe)
      )
    );
    expect(darkProvidedMarkup).toContain("dark:#0B0D10:#14B8A6");
  });

  it("renders AppIcon safely in Vitest without throwing", () => {
    const markup = renderToStaticMarkup(
      React.createElement(AppIcon, {
        name: "moon",
        size: 16,
        color: "#0D9488"
      })
    );
    expect(markup).toContain("☾");

    const sunMarkup = renderToStaticMarkup(
      React.createElement(AppIcon, {
        name: "sun",
        size: 16,
        color: "#14B8A6"
      })
    );
    expect(sunMarkup).toContain("☀");
  });

  it("keeps pure #FFFFFF QR quiet zone in WalletConnectQrModal across both Light and Dark themes", () => {
    expect(LIGHT_THEME.colors.qrQuietZone).toBe("#FFFFFF");
    expect(DARK_THEME.colors.qrQuietZone).toBe("#FFFFFF");

    const darkQrMarkup = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { initialMode: "dark", storageAdapter: null },
        React.createElement(WalletConnectQrModal, {
          visible: true,
          uri: "wc:abcdef1234567890@2?relay-protocol=irn&symKey=0123456789abcdef",
          onClose: () => undefined
        })
      )
    );
    expect(darkQrMarkup).toContain("WALLETCONNECT V2");
    expect(darkQrMarkup).toContain("Copy Pairing URI");
  });

  it("persists mode strictly once per toggleTheme() call without side effects inside a React state updater", async () => {
    resetHarness();
    harness.strictDoubleInvokeUpdater = true;
    const store = new Map<string, string>();
    const setItemSpy = vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    });
    const storageAdapter: ThemeStorageAdapter = {
      getItem: vi.fn(async (key: string) => store.get(key) ?? null),
      setItem: setItemSpy
    };

    const controller = runController("light", storageAdapter);
    await flushMicrotasks();

    controller.toggleTheme();
    await flushMicrotasks();

    expect(harness.functionalUpdaterCalls).toBe(0);
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(setItemSpy).toHaveBeenLastCalledWith(THEME_MODE_STORAGE_KEY, "dark");

    const afterFirstToggle = runController("light", storageAdapter);
    expect(afterFirstToggle.mode).toBe("dark");

    afterFirstToggle.toggleTheme();
    await flushMicrotasks();

    expect(harness.functionalUpdaterCalls).toBe(0);
    expect(setItemSpy).toHaveBeenCalledTimes(2);
    expect(setItemSpy).toHaveBeenLastCalledWith(THEME_MODE_STORAGE_KEY, "light");

    const afterSecondToggle = runController("light", storageAdapter);
    expect(afterSecondToggle.mode).toBe("light");
  });
});
