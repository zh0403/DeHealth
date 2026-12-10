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
  buildTypography,
  DARK_THEME,
  FONT_FAMILIES,
  getThemeForMode,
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

  it("buildTypography(true) assigns exact 2-family font faces with fontWeight: undefined for Android safety", () => {
    const loaded = buildTypography(true);

    expect(loaded.hero.fontFamily).toBe(FONT_FAMILIES.sansExtraBold);
    expect(loaded.h1.fontFamily).toBe(FONT_FAMILIES.sansExtraBold);
    expect(loaded.h2.fontFamily).toBe(FONT_FAMILIES.sansBold);
    expect(loaded.h3.fontFamily).toBe(FONT_FAMILIES.sansBold);
    expect(loaded.body.fontFamily).toBe(FONT_FAMILIES.sansRegular);
    expect(loaded.bodySmall.fontFamily).toBe(FONT_FAMILIES.sansRegular);
    expect(loaded.caption.fontFamily).toBe(FONT_FAMILIES.sansMedium);
    expect(loaded.label.fontFamily).toBe(FONT_FAMILIES.sansBold);
    expect(loaded.mono.fontFamily).toBe(FONT_FAMILIES.monoRegular);
    expect(loaded.monoMedium.fontFamily).toBe(FONT_FAMILIES.monoMedium);

    const scaleTokens = [
      loaded.hero,
      loaded.h1,
      loaded.h2,
      loaded.h3,
      loaded.body,
      loaded.bodySmall,
      loaded.caption,
      loaded.label,
      loaded.mono,
      loaded.monoMedium,
      loaded.weightRegular,
      loaded.weightMedium,
      loaded.weightSemiBold,
      loaded.weightBold,
      loaded.weightExtraBold
    ];
    for (const token of scaleTokens) {
      expect(token.fontWeight).toBeUndefined();
    }
    expect(loaded.tabularNums.fontVariant).toEqual(["tabular-nums"]);
  });

  it("buildTypography(false) falls back to OS sans-serif and monospace with explicit fontWeight", () => {
    const fallback = buildTypography(false);

    expect(fallback.hero.fontFamily).toBeUndefined();
    expect(fallback.hero.fontWeight).toBe("800");
    expect(fallback.h1.fontWeight).toBe("800");
    expect(fallback.h2.fontWeight).toBe("700");
    expect(fallback.h3.fontWeight).toBe("700");
    expect(fallback.body.fontWeight).toBe("400");
    expect(fallback.bodySmall.fontWeight).toBe("400");
    expect(fallback.caption.fontWeight).toBe("500");
    expect(fallback.label.fontWeight).toBe("700");
    expect(fallback.mono.fontFamily).toBe("monospace");
    expect(fallback.mono.fontWeight).toBe("400");
    expect(fallback.monoMedium.fontFamily).toBe("monospace");
    expect(fallback.monoMedium.fontWeight).toBe("500");
    expect(fallback.weightSemiBold.fontWeight).toBe("600");
    expect(fallback.tabularNums.fontVariant).toEqual(["tabular-nums"]);
  });

  it("propagates fontsLoaded through ThemeProvider and updates typography and button labels", () => {
    const FontProbe: React.FC = () => {
      const { mode, fontsLoaded, theme } = useTheme();
      return React.createElement(
        "span",
        undefined,
        [
          mode,
          String(fontsLoaded),
          theme.typography.h1.fontFamily ?? "os-sans",
          String(theme.typography.h1.fontWeight ?? "none"),
          theme.typography.mono.fontFamily ?? "os-mono",
          theme.buttons.primary.label.fontFamily ?? "os-btn",
          String(theme.buttons.primary.label.fontWeight ?? "none"),
          theme.buttons.secondaryTonal.label.fontFamily ?? "os-sec"
        ].join("|")
      );
    };

    const standalone = renderToStaticMarkup(React.createElement(FontProbe));
    expect(standalone).toContain("light|false|os-sans|800|monospace|os-btn|700|os-sec");

    const loadedLight = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { initialMode: "light", storageAdapter: null, fontsLoaded: true },
        React.createElement(FontProbe)
      )
    );
    expect(loadedLight).toContain(
      "light|true|PlusJakartaSans_800ExtraBold|none|JetBrainsMono_400Regular|PlusJakartaSans_700Bold|none|PlusJakartaSans_600SemiBold"
    );

    const loadedDark = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { initialMode: "dark", storageAdapter: null, fontsLoaded: true },
        React.createElement(FontProbe)
      )
    );
    expect(loadedDark).toContain(
      "dark|true|PlusJakartaSans_800ExtraBold|none|JetBrainsMono_400Regular|PlusJakartaSans_700Bold|none|PlusJakartaSans_600SemiBold"
    );
  });

  it("resolves all 3-tier button presets cleanly across Light and Dark themes", () => {
    for (const mode of ["light", "dark"] as const) {
      for (const fontsLoaded of [false, true]) {
        const theme = getThemeForMode(mode, fontsLoaded);
        const { buttons, colors, radii } = theme;

        // Tier 1 — Primary
        expect(buttons.primary.container.backgroundColor).toBe(colors.accent);
        expect(buttons.primary.container.borderRadius).toBe(radii.md);
        expect(buttons.primary.container.minHeight).toBe(48);
        expect(buttons.primary.label.color).toBe(colors.accentText);
        expect(buttons.primary.label.fontSize).toBe(14);

        expect(buttons.primaryLocked.container.backgroundColor).toBe(colors.successSoft);
        expect(buttons.primaryLocked.container.borderWidth).toBe(1);
        expect(buttons.primaryLocked.container.borderColor).toBe(colors.success);
        expect(buttons.primaryLocked.label.color).toBe(colors.success);

        expect(buttons.primaryUnavailable.container.backgroundColor).toBe(colors.surfaceMuted);
        expect(buttons.primaryUnavailable.container.borderWidth).toBe(1);
        expect(buttons.primaryUnavailable.container.borderColor).toBe(colors.borderStrong);
        expect(buttons.primaryUnavailable.label.color).toBe(colors.textMuted);

        // Tier 2 — Secondary
        expect(buttons.secondaryTonal.container.backgroundColor).toBe(colors.accentSoft);
        expect(buttons.secondaryTonal.container.borderRadius).toBe(radii.md);
        expect(buttons.secondaryTonal.container.minHeight).toBe(44);
        expect(buttons.secondaryTonal.label.color).toBe(colors.accent);
        expect(buttons.secondaryTonal.label.fontSize).toBe(13);

        expect(buttons.secondaryOutlined.container.backgroundColor).toBe(colors.surface);
        expect(buttons.secondaryOutlined.container.borderWidth).toBe(1.5);
        expect(buttons.secondaryOutlined.container.borderColor).toBe(colors.borderStrong);
        expect(buttons.secondaryOutlined.container.minHeight).toBe(44);
        expect(buttons.secondaryOutlined.label.color).toBe(colors.textPrimary);

        // Tier 3 — Tertiary
        expect(buttons.tertiary.container.backgroundColor).toBe("transparent");
        expect(buttons.tertiary.container.borderRadius).toBe(radii.sm);
        expect(buttons.tertiary.container.minHeight).toBe(44);
        expect(buttons.tertiary.label.color).toBe(colors.accent);
        expect(buttons.tertiary.label.fontSize).toBe(12);

        expect(buttons.tertiaryDanger.container.backgroundColor).toBe("transparent");
        expect(buttons.tertiaryDanger.container.borderRadius).toBe(radii.sm);
        expect(buttons.tertiaryDanger.label.color).toBe(colors.danger);
        expect(buttons.tertiaryDanger.label.fontSize).toBe(12);

        if (fontsLoaded) {
          expect(buttons.primary.label.fontFamily).toBe(FONT_FAMILIES.sansBold);
          expect(buttons.primary.label.fontWeight).toBeUndefined();
          expect(buttons.secondaryTonal.label.fontFamily).toBe(FONT_FAMILIES.sansSemiBold);
          expect(buttons.secondaryTonal.label.fontWeight).toBeUndefined();
          expect(buttons.tertiary.label.fontFamily).toBe(FONT_FAMILIES.sansSemiBold);
          expect(buttons.tertiary.label.fontWeight).toBeUndefined();
        } else {
          expect(buttons.primary.label.fontWeight).toBe("700");
          expect(buttons.secondaryTonal.label.fontWeight).toBe("600");
          expect(buttons.tertiary.label.fontWeight).toBe("600");
        }
      }
    }
  });
});
