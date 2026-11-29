import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  copyTextToClipboard,
  resetClipboardAdapterForTesting,
  setClipboardAdapterForTesting,
  setClipboardModuleLoadersForTesting
} from "../services/clipboardService";

describe("clipboardService (Metro/Hermes native & fallback resolution)", () => {
  beforeEach(() => {
    resetClipboardAdapterForTesting();
  });

  afterEach(() => {
    resetClipboardAdapterForTesting();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("unwraps ESM/CJS `.default` and `.ExpoClipboard` envelopes from expo-clipboard import", async () => {
    const defaultSetStringAsync = vi.fn().mockResolvedValue(true);
    setClipboardModuleLoadersForTesting({
      importExpoClipboard: async () => ({
        default: {
          setStringAsync: defaultSetStringAsync
        }
      }),
      requireExpoClipboard: () => null,
      importReactNative: async () => null,
      requireReactNative: () => null
    });

    expect(await copyTextToClipboard("  0x1234567890abcdef  ")).toBe(true);
    expect(defaultSetStringAsync).toHaveBeenCalledTimes(1);
    expect(defaultSetStringAsync).toHaveBeenCalledWith("0x1234567890abcdef");

    const nestedExpoSetStringAsync = vi.fn().mockResolvedValue(undefined);
    setClipboardModuleLoadersForTesting({
      importExpoClipboard: async () => ({
        default: {
          ExpoClipboard: {
            setStringAsync: nestedExpoSetStringAsync
          }
        }
      }),
      requireExpoClipboard: () => null,
      importReactNative: async () => null,
      requireReactNative: () => null
    });

    expect(await copyTextToClipboard("wc:abc@2")).toBe(true);
    expect(nestedExpoSetStringAsync).toHaveBeenCalledWith("wc:abc@2");
  });

  it("falls back cleanly to synchronous require('expo-clipboard') when dynamic import fails or lacks methods", async () => {
    const requireSetStringAsync = vi.fn().mockResolvedValue(true);
    setClipboardModuleLoadersForTesting({
      importExpoClipboard: async () => {
        throw new Error("Dynamic import unsupported in Metro chunk");
      },
      requireExpoClipboard: () => ({
        default: {
          setStringAsync: requireSetStringAsync
        }
      }),
      importReactNative: async () => null,
      requireReactNative: () => null
    });

    expect(await copyTextToClipboard("0xabc")).toBe(true);
    expect(requireSetStringAsync).toHaveBeenCalledWith("0xabc");

    // Empty import object also falls back to synchronous require + legacy setString
    const legacySetString = vi.fn();
    setClipboardModuleLoadersForTesting({
      importExpoClipboard: async () => ({}),
      requireExpoClipboard: () => ({
        setString: legacySetString
      }),
      importReactNative: async () => null,
      requireReactNative: () => null
    });

    expect(await copyTextToClipboard("0xdef")).toBe(true);
    expect(legacySetString).toHaveBeenCalledWith("0xdef");
  });

  it("falls back to React Native Clipboard.setString when expo-clipboard is unavailable, throws, or returns false", async () => {
    const rnSetString = vi.fn();
    const failingExpoSetStringAsync = vi
      .fn()
      .mockRejectedValue(new Error("ExpoClipboard native module unavailable"));

    setClipboardModuleLoadersForTesting({
      importExpoClipboard: async () => ({
        setStringAsync: failingExpoSetStringAsync
      }),
      requireExpoClipboard: () => null,
      importReactNative: async () => {
        throw new Error("Async RN import failed");
      },
      requireReactNative: () => ({
        default: {
          Clipboard: {
            setString: rnSetString
          }
        }
      })
    });

    expect(await copyTextToClipboard("  0x7777  ")).toBe(true);
    expect(failingExpoSetStringAsync).toHaveBeenCalledWith("0x7777");
    expect(rnSetString).toHaveBeenCalledTimes(1);
    expect(rnSetString).toHaveBeenCalledWith("0x7777");

    // Returning false from expo-clipboard also delegates to RN Clipboard.setString
    const falseExpoSetStringAsync = vi.fn().mockResolvedValue(false);
    setClipboardModuleLoadersForTesting({
      importExpoClipboard: async () => ({
        setStringAsync: falseExpoSetStringAsync
      }),
      requireExpoClipboard: () => null,
      importReactNative: async () => ({
        Clipboard: {
          setString: rnSetString
        }
      }),
      requireReactNative: () => null
    });

    expect(await copyTextToClipboard("0x8888")).toBe(true);
    expect(falseExpoSetStringAsync).toHaveBeenCalledWith("0x8888");
    expect(rnSetString).toHaveBeenCalledTimes(2);
    expect(rnSetString).toHaveBeenLastCalledWith("0x8888");
  });

  it("returns false when no native or web clipboard backend succeeds so UI never falsely displays Copied", async () => {
    vi.stubGlobal("navigator", {});
    setClipboardModuleLoadersForTesting({
      importExpoClipboard: async () => {
        throw new Error("No expo-clipboard");
      },
      requireExpoClipboard: () => {
        throw new Error("No expo-clipboard require");
      },
      importReactNative: async () => ({}),
      requireReactNative: () => ({
        Clipboard: {}
      })
    });

    expect(await copyTextToClipboard("0x9999")).toBe(false);
    expect(await copyTextToClipboard("   ")).toBe(false);

    // Explicit null adapter still skips native loaders and respects web failure
    setClipboardAdapterForTesting(null);
    expect(await copyTextToClipboard("0x9999")).toBe(false);
  });
});
