export interface ClipboardAdapter {
  readonly setStringAsync: (text: string) => Promise<boolean | void>;
}

export interface ClipboardModuleLoaders {
  readonly importExpoClipboard?: () => Promise<unknown>;
  readonly requireExpoClipboard?: () => unknown;
  readonly importReactNative?: () => Promise<unknown>;
  readonly requireReactNative?: () => unknown;
}

interface ClipboardModuleCandidate {
  readonly setStringAsync?: unknown;
  readonly setString?: unknown;
  readonly default?: unknown;
  readonly Clipboard?: unknown;
  readonly ExpoClipboard?: unknown;
}

let customClipboardAdapter: ClipboardAdapter | null | undefined = undefined;
let customClipboardModuleLoaders: ClipboardModuleLoaders | undefined = undefined;

/**
 * Injects a custom ClipboardAdapter for deterministic unit testing (pass null
 * to skip native clipboard adapters and exercise web fallback, or undefined
 * to restore default dynamic loading).
 */
export function setClipboardAdapterForTesting(
  adapter: ClipboardAdapter | null | undefined
): void {
  customClipboardAdapter = adapter;
}

/**
 * Injects custom Metro/Node module loaders for `expo-clipboard` and
 * `react-native` so ESM/CJS `.default` interop and native fallbacks can be
 * tested deterministically.
 */
export function setClipboardModuleLoadersForTesting(
  loaders: ClipboardModuleLoaders | undefined
): void {
  customClipboardModuleLoaders = loaders;
}

/**
 * Restores default dynamic `expo-clipboard` and `react-native` loading behavior.
 */
export function resetClipboardAdapterForTesting(): void {
  customClipboardAdapter = undefined;
  customClipboardModuleLoaders = undefined;
}

function asClipboardCandidate(
  value: unknown
): ClipboardModuleCandidate | null {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  ) {
    return null;
  }
  return value as ClipboardModuleCandidate;
}

function toAdapterFromCandidate(candidate: unknown): ClipboardAdapter | null {
  const shape = asClipboardCandidate(candidate);
  if (!shape) {
    return null;
  }
  if (typeof shape.setStringAsync === "function") {
    const rawSetStringAsync = shape.setStringAsync as (
      text: string
    ) => Promise<boolean | void>;
    return {
      setStringAsync: (text: string) => rawSetStringAsync.call(candidate, text)
    };
  }
  if (typeof shape.setString === "function") {
    const rawSetString = shape.setString as (text: string) => unknown;
    return {
      async setStringAsync(text: string): Promise<boolean> {
        const res = rawSetString.call(candidate, text);
        return res !== false;
      }
    };
  }
  return null;
}

function extractExpoClipboardAdapter(
  mod: unknown
): ClipboardAdapter | null {
  const queue: unknown[] = [mod];
  const visited = new Set<unknown>();

  while (queue.length > 0 && visited.size < 8) {
    const current = queue.shift();
    const shape = asClipboardCandidate(current);
    if (!shape || visited.has(current)) {
      continue;
    }
    visited.add(current);

    const direct = toAdapterFromCandidate(current);
    if (direct) {
      return direct;
    }
    if (shape.ExpoClipboard !== undefined) {
      queue.push(shape.ExpoClipboard);
    }
    if (shape.default !== undefined) {
      queue.push(shape.default);
    }
  }

  return null;
}

function extractReactNativeClipboardAdapter(
  mod: unknown
): ClipboardAdapter | null {
  const roots: unknown[] = [mod];
  const rootShape = asClipboardCandidate(mod);
  if (rootShape?.default !== undefined) {
    roots.push(rootShape.default);
  }

  for (const root of roots) {
    const shape = asClipboardCandidate(root);
    if (!shape || shape.Clipboard === undefined) {
      continue;
    }
    const clipboardShape = asClipboardCandidate(shape.Clipboard);
    const candidates: unknown[] = [shape.Clipboard];
    if (clipboardShape?.default !== undefined) {
      candidates.push(clipboardShape.default);
    }
    for (const candidate of candidates) {
      const adapter = toAdapterFromCandidate(candidate);
      if (adapter) {
        return adapter;
      }
    }
  }

  return null;
}

async function resolveExpoClipboardAdapter(): Promise<ClipboardAdapter | null> {
  const loadImport =
    customClipboardModuleLoaders?.importExpoClipboard ??
    (() => import("expo-clipboard"));
  const loadRequire =
    customClipboardModuleLoaders?.requireExpoClipboard ??
    (() => {
      if (typeof require === "function") {
        return require("expo-clipboard") as unknown;
      }
      return null;
    });

  try {
    const imported: unknown = await loadImport();
    const adapter = extractExpoClipboardAdapter(imported);
    if (adapter) {
      return adapter;
    }
  } catch {
    // Fall through to synchronous Metro/CJS require fallback.
  }

  try {
    const required: unknown = loadRequire();
    const adapter = extractExpoClipboardAdapter(required);
    if (adapter) {
      return adapter;
    }
  } catch {
    // Native expo-clipboard unavailable in this runtime.
  }

  return null;
}

async function resolveReactNativeClipboardAdapter(): Promise<ClipboardAdapter | null> {
  const loadImport =
    customClipboardModuleLoaders?.importReactNative ??
    (() => import("react-native"));
  const loadRequire =
    customClipboardModuleLoaders?.requireReactNative ??
    (() => {
      if (typeof require === "function") {
        return require("react-native") as unknown;
      }
      return null;
    });

  try {
    const imported: unknown = await loadImport();
    const adapter = extractReactNativeClipboardAdapter(imported);
    if (adapter) {
      return adapter;
    }
  } catch {
    // Fall through to synchronous Metro/CJS require fallback.
  }

  try {
    const required: unknown = loadRequire();
    const adapter = extractReactNativeClipboardAdapter(required);
    if (adapter) {
      return adapter;
    }
  } catch {
    // React Native Clipboard module unavailable in this runtime.
  }

  return null;
}

async function tryWriteAdapter(
  adapter: ClipboardAdapter | null,
  trimmedText: string
): Promise<boolean> {
  if (!adapter) {
    return false;
  }
  try {
    const result = await adapter.setStringAsync(trimmedText);
    return result !== false;
  } catch {
    return false;
  }
}

/**
 * Copies non-empty trimmed text to the device clipboard using native
 * `expo-clipboard` (with Metro/CJS interop unwrapping and `require` fallback),
 * falling back to React Native `Clipboard.setString` when `expo-clipboard` is
 * unavailable natively, and finally browser `navigator.clipboard.writeText`.
 * Returns `true` only when an actual clipboard backend succeeds.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return false;
  }

  if (customClipboardAdapter !== undefined) {
    if (await tryWriteAdapter(customClipboardAdapter, trimmed)) {
      return true;
    }
  } else {
    const expoAdapter = await resolveExpoClipboardAdapter();
    if (await tryWriteAdapter(expoAdapter, trimmed)) {
      return true;
    }

    const rnAdapter = await resolveReactNativeClipboardAdapter();
    if (await tryWriteAdapter(rnAdapter, trimmed)) {
      return true;
    }
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.clipboard?.writeText === "function"
    ) {
      await navigator.clipboard.writeText(trimmed);
      return true;
    }
  } catch {
    return false;
  }

  return false;
}
