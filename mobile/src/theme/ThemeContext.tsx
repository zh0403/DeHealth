import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getThemeForMode, LIGHT_THEME, ThemeMode, ThemeTokens } from "./tokens";

export const THEME_MODE_STORAGE_KEY = "dehealth.ui.theme_mode.v1";

export interface ThemeStorageAdapter {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
}

export interface ThemeContextValue {
  readonly mode: ThemeMode;
  readonly theme: ThemeTokens;
  readonly fontsLoaded: boolean;
  readonly setMode: (nextMode: ThemeMode) => void;
  readonly toggleTheme: () => void;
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
): ThemeStorageAdapter | null {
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
    const getItemFn = candidate.getItem as (key: string) => Promise<string | null>;
    const setItemFn = candidate.setItem as (key: string, value: string) => Promise<void>;
    return {
      getItem: (key: string) => getItemFn.call(candidate, key),
      setItem: (key: string, value: string) => setItemFn.call(candidate, key, value)
    };
  }
  if (candidate.default !== undefined && candidate.default !== mod) {
    return extractAsyncStorageAdapter(candidate.default, depth + 1);
  }
  return null;
}

async function resolveDefaultThemeStorage(): Promise<ThemeStorageAdapter | null> {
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

function parseStoredThemeMode(raw: string | null | undefined): ThemeMode | null {
  if (raw === "light" || raw === "dark") {
    return raw;
  }
  return null;
}

const DEFAULT_THEME_CONTEXT_VALUE: ThemeContextValue = {
  mode: "light",
  theme: LIGHT_THEME,
  fontsLoaded: false,
  setMode: () => undefined,
  toggleTheme: () => undefined
};

export const ThemeContext = createContext<ThemeContextValue>(
  DEFAULT_THEME_CONTEXT_VALUE
);

export function useThemeController(
  initialMode: ThemeMode = "light",
  storageAdapter?: ThemeStorageAdapter | null,
  fontsLoaded: boolean = false
): ThemeContextValue {
  const [mode, setModeState] = useState<ThemeMode>(initialMode);
  const modeRef = useRef<ThemeMode>(mode);
  modeRef.current = mode;

  useEffect(() => {
    let active = true;

    const hydrateThemeMode = async (): Promise<void> => {
      try {
        const adapter =
          storageAdapter === undefined
            ? await resolveDefaultThemeStorage()
            : storageAdapter;
        if (!adapter) {
          return;
        }
        const stored = await adapter.getItem(THEME_MODE_STORAGE_KEY);
        const parsed = parseStoredThemeMode(stored);
        if (active && parsed !== null) {
          modeRef.current = parsed;
          setModeState(parsed);
        }
      } catch {
        // Fail gracefully to default "light" mode.
      }
    };

    void hydrateThemeMode();
    return () => {
      active = false;
    };
  }, [storageAdapter]);

  const persistMode = useCallback(
    (nextMode: ThemeMode): void => {
      const write = async (): Promise<void> => {
        try {
          const adapter =
            storageAdapter === undefined
              ? await resolveDefaultThemeStorage()
              : storageAdapter;
          if (!adapter) {
            return;
          }
          await adapter.setItem(THEME_MODE_STORAGE_KEY, nextMode);
        } catch {
          // Non-fatal preference persistence failure.
        }
      };
      void write();
    },
    [storageAdapter]
  );

  const setMode = useCallback(
    (nextMode: ThemeMode): void => {
      modeRef.current = nextMode;
      setModeState(nextMode);
      persistMode(nextMode);
    },
    [persistMode]
  );

  const toggleTheme = useCallback((): void => {
    const next: ThemeMode = modeRef.current === "light" ? "dark" : "light";
    modeRef.current = next;
    setModeState(next);
    persistMode(next);
  }, [persistMode]);

  return useMemo<ThemeContextValue>(
    () => ({
      mode,
      theme: getThemeForMode(mode, fontsLoaded),
      fontsLoaded,
      setMode,
      toggleTheme
    }),
    [mode, fontsLoaded, setMode, toggleTheme]
  );
}

export interface ThemeProviderProps {
  readonly initialMode?: ThemeMode;
  readonly storageAdapter?: ThemeStorageAdapter | null;
  readonly fontsLoaded?: boolean;
  readonly value?: ThemeContextValue;
  readonly children?: React.ReactNode;
}

export function ThemeProvider({
  initialMode = "light",
  storageAdapter,
  fontsLoaded = false,
  value,
  children
}: ThemeProviderProps): React.ReactElement {
  const internalValue = useThemeController(
    initialMode,
    value ? null : storageAdapter,
    fontsLoaded
  );
  return React.createElement(
    ThemeContext.Provider,
    { value: value ?? internalValue },
    children
  );
}

/**
 * Reads the active DeHealth theme. Falls back safely to `LIGHT_THEME` when
 * rendered standalone outside `<ThemeProvider>` or inside direct-call unit
 * test harnesses without a React context dispatcher.
 */
export function useTheme(): ThemeContextValue {
  try {
    const context = useContext(ThemeContext);
    return context ?? DEFAULT_THEME_CONTEXT_VALUE;
  } catch {
    return DEFAULT_THEME_CONTEXT_VALUE;
  }
}
