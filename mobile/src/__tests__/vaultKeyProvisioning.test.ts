import { DEFAULT_BASELINE_BIOMETRICS } from "@dehealth/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const secureStoreMock = vi.hoisted(() => ({
  available: false,
  items: new Map<string, string>(),
  isAvailableAsync: async (): Promise<boolean> => secureStoreMock.available,
  getItemAsync: async (key: string): Promise<string | null> =>
    secureStoreMock.items.get(key) ?? null,
  setItemAsync: async (key: string, value: string): Promise<void> => {
    secureStoreMock.items.set(key, value);
  },
  deleteItemAsync: async (key: string): Promise<void> => {
    secureStoreMock.items.delete(key);
  }
}));

vi.mock("expo-secure-store", () => ({
  isAvailableAsync: (): Promise<boolean> => secureStoreMock.isAvailableAsync(),
  getItemAsync: (key: string): Promise<string | null> => secureStoreMock.getItemAsync(key),
  setItemAsync: (key: string, value: string): Promise<void> =>
    secureStoreMock.setItemAsync(key, value),
  deleteItemAsync: (key: string): Promise<void> =>
    secureStoreMock.deleteItemAsync(key)
}));

vi.mock("@react-native-async-storage/async-storage", () => {
  const items = new Map<string, string>();
  return {
    default: {
      getItem: async (key: string): Promise<string | null> => items.get(key) ?? null,
      setItem: async (key: string, value: string): Promise<void> => {
        items.set(key, value);
      },
      removeItem: async (key: string): Promise<void> => {
        items.delete(key);
      }
    }
  };
});

import {
  AdaptiveStorage,
  getAdaptiveStorage,
  getUserBiometrics,
  initializeAdaptiveStorage,
  resetAdaptiveStorage,
  saveUserBiometrics
} from "../storage/adaptiveStorage";
import { KeyValueStorageBackend } from "../storage/encryptedStorageAdapter";
import {
  clearVaultSecret,
  createPlatformKeyStore,
  generateVaultSecret,
  InMemoryKeyStore,
  isValidVaultSecret,
  provisionVaultSecret,
  resetSecureStoreLoaderForTesting,
  SecureKeyStore,
  setSecureStoreLoaderForTesting,
  VAULT_SECRET_STORAGE_KEY,
  VaultKeyUnavailableError,
  WebLocalStorageKeyStore
} from "../storage/vaultKeyProvider";

class MemoryBackend implements KeyValueStorageBackend {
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

/** The literal that previously shipped in source. It must never open the vault again. */
const FORMER_HARDCODED_PASSPHRASE = "DeHealthLocalVaultSecretKey2026!";

describe("SOV-01: per-install vault key provisioning", () => {
  beforeEach(() => {
    resetAdaptiveStorage();
    secureStoreMock.available = false;
    secureStoreMock.items.clear();
  });

  afterEach(() => {
    resetSecureStoreLoaderForTesting();
    vi.unstubAllGlobals();
    resetAdaptiveStorage();
  });

  describe("secret generation and validation", () => {
    it("generates 32 random bytes as lowercase 0x hex", () => {
      const secret = generateVaultSecret();
      expect(secret).toMatch(/^0x[0-9a-f]{64}$/);
      expect(isValidVaultSecret(secret)).toBe(true);
    });

    it("never repeats across generations", () => {
      const secrets = new Set(Array.from({ length: 50 }, () => generateVaultSecret()));
      expect(secrets.size).toBe(50);
    });

    it("rejects malformed secrets", () => {
      const bad: unknown[] = [
        null,
        undefined,
        42,
        "",
        "0x",
        "0x1234",
        `0x${"g".repeat(64)}`,
        `0x${"A".repeat(64)}`,
        "a".repeat(64),
        `0x${"a".repeat(65)}`,
        DEFAULT_BASELINE_BIOMETRICS
      ];
      for (const value of bad) {
        expect(isValidVaultSecret(value)).toBe(false);
      }
    });
  });

  describe("provisionVaultSecret", () => {
    it("creates and persists a secret on first launch, then reuses it", async () => {
      const store = new InMemoryKeyStore();
      expect(await store.getItem(VAULT_SECRET_STORAGE_KEY)).toBeNull();

      const first = await provisionVaultSecret(store);
      const second = await provisionVaultSecret(store);

      expect(isValidVaultSecret(first)).toBe(true);
      expect(second).toBe(first);
      expect(await store.getItem(VAULT_SECRET_STORAGE_KEY)).toBe(first);
    });

    it("gives two independent installs different secrets", async () => {
      const a = await provisionVaultSecret(new InMemoryKeyStore());
      const b = await provisionVaultSecret(new InMemoryKeyStore());
      expect(a).not.toBe(b);
    });

    it("refuses, and does not overwrite, a malformed stored secret", async () => {
      const store = new InMemoryKeyStore();
      await store.setItem(VAULT_SECRET_STORAGE_KEY, "corrupted");

      await expect(provisionVaultSecret(store)).rejects.toBeInstanceOf(
        VaultKeyUnavailableError
      );
      expect(await store.getItem(VAULT_SECRET_STORAGE_KEY)).toBe("corrupted");
    });

    it("refuses when the secret cannot be read back after writing", async () => {
      const lossyStore: SecureKeyStore = {
        getItem: async () => null,
        setItem: async () => undefined
      };
      await expect(provisionVaultSecret(lossyStore)).rejects.toBeInstanceOf(
        VaultKeyUnavailableError
      );
    });

    it("propagates a failing keystore instead of falling back to a default", async () => {
      const brokenStore: SecureKeyStore = {
        getItem: async () => {
          throw new Error("keystore locked");
        },
        setItem: async () => undefined
      };
      await expect(provisionVaultSecret(brokenStore)).rejects.toThrow("keystore locked");
    });
  });

  describe("platform keystore selection", () => {
    it("prefers expo-secure-store when it is available", async () => {
      secureStoreMock.available = true;
      const store = await createPlatformKeyStore();
      await store.setItem("k", "v");
      expect(secureStoreMock.items.get("k")).toBe("v");
      expect(await store.getItem("k")).toBe("v");
    });

    it("uses localStorage on web when secure store is unavailable", async () => {
      const data = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => {
          data.set(k, v);
        }
      });
      const store = await createPlatformKeyStore();
      expect(store).toBeInstanceOf(WebLocalStorageKeyStore);
      await store.setItem("k", "v");
      expect(data.get("k")).toBe("v");
      expect(await store.getItem("k")).toBe("v");
      expect(await store.getItem("missing")).toBeNull();
    });

    it("provisions and then reuses the same secret through the web keystore", async () => {
      const data = new Map<string, string>();
      vi.stubGlobal("localStorage", {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => {
          data.set(k, v);
        }
      });
      const first = await provisionVaultSecret(await createPlatformKeyStore());
      const second = await provisionVaultSecret(await createPlatformKeyStore());
      expect(second).toBe(first);
      expect(data.get(VAULT_SECRET_STORAGE_KEY)).toBe(first);
    });

    it("falls back when expo-secure-store reports itself unavailable or throws", async () => {
      secureStoreMock.available = true;
      const original = secureStoreMock.isAvailableAsync;
      secureStoreMock.isAvailableAsync = async (): Promise<boolean> => {
        throw new Error("native module missing");
      };
      vi.stubGlobal("localStorage", undefined);
      vi.stubGlobal("navigator", { product: "Gecko" });
      try {
        expect(await createPlatformKeyStore()).toBeInstanceOf(InMemoryKeyStore);
      } finally {
        secureStoreMock.isAvailableAsync = original;
      }
    });

    it("falls back to memory only in a non-native, non-web runtime", async () => {
      vi.stubGlobal("localStorage", undefined);
      vi.stubGlobal("navigator", { product: "Gecko" });
      expect(await createPlatformKeyStore()).toBeInstanceOf(InMemoryKeyStore);
    });

    it("refuses on React Native when the secure keystore is unavailable and includes diagnostic reason", async () => {
      vi.stubGlobal("navigator", { product: "ReactNative" });
      await expect(createPlatformKeyStore()).rejects.toMatchObject({
        name: "VaultKeyUnavailableError",
        message:
          "Secure keystore is unavailable on this device; refusing to open the local vault. (ExpoSecureStore.isAvailableAsync() returned false)"
      });

      setSecureStoreLoaderForTesting({
        dynamicImport: async () => {
          throw new Error("Metro async chunk failed");
        },
        syncRequire: () => {
          throw new Error("Native module ExpoSecureStore not found");
        }
      });
      await expect(createPlatformKeyStore()).rejects.toThrow(
        /Secure keystore is unavailable on this device; refusing to open the local vault\. \(Native module ExpoSecureStore not found\)/
      );
    });

    it("unwraps { default: ... } module exports and falls back to synchronous require when dynamic import fails", async () => {
      vi.stubGlobal("navigator", { product: "ReactNative" });
      const items = new Map<string, string>();
      const fakeNativeStore = {
        isAvailableAsync: async () => true,
        getItemAsync: async (k: string) => items.get(k) ?? null,
        setItemAsync: async (k: string, v: string) => {
          items.set(k, v);
        }
      };

      // Case 1: dynamic import returns `{ default: SecureStore }` wrapper
      setSecureStoreLoaderForTesting({
        dynamicImport: async () => ({ default: fakeNativeStore }),
        syncRequire: () => {
          throw new Error("should not reach require");
        }
      });
      const fromDefault = await createPlatformKeyStore();
      await fromDefault.setItem("k1", "v1");
      expect(await fromDefault.getItem("k1")).toBe("v1");

      // Case 2: dynamic import fails in Metro/Hermes; falls back to synchronous CJS require
      setSecureStoreLoaderForTesting({
        dynamicImport: async () => {
          throw new Error("async import unsupported");
        },
        syncRequire: () => fakeNativeStore
      });
      const fromRequire = await createPlatformKeyStore();
      expect(await fromRequire.getItem("k1")).toBe("v1");
    });

    it("survives a localStorage that throws on access", async () => {
      vi.stubGlobal("navigator", { product: "Gecko" });
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get: () => {
          throw new Error("SecurityError");
        }
      });
      try {
        expect(await createPlatformKeyStore()).toBeInstanceOf(InMemoryKeyStore);
      } finally {
        Reflect.deleteProperty(globalThis, "localStorage");
      }
    });
  });

  describe("AdaptiveStorage refuses to run without a provisioned secret", () => {
    it("has no default instance before initialization", () => {
      expect(() => getAdaptiveStorage()).toThrow(VaultKeyUnavailableError);
    });

    it("cannot be constructed without a secret", () => {
      expect(
        () => new AdaptiveStorage(undefined as unknown as string)
      ).toThrow(VaultKeyUnavailableError);
    });

    it("still enforces a minimum passphrase length", () => {
      expect(() => new AdaptiveStorage("short")).toThrow();
    });

    it("provisions on first use and encrypts under the per-install secret", async () => {
      const backend = new MemoryBackend();
      const keyStore = new InMemoryKeyStore();
      const storage = await initializeAdaptiveStorage(keyStore, backend);

      await storage.saveUserBiometrics(DEFAULT_BASELINE_BIOMETRICS);
      const secret = await keyStore.getItem(VAULT_SECRET_STORAGE_KEY);
      expect(isValidVaultSecret(secret)).toBe(true);

      const sameSecret = new AdaptiveStorage(secret as string, backend);
      expect(await sameSecret.getUserBiometrics()).toEqual(DEFAULT_BASELINE_BIOMETRICS);
    });

    it("cannot be opened with the former hardcoded passphrase", async () => {
      const backend = new MemoryBackend();
      const storage = await initializeAdaptiveStorage(new InMemoryKeyStore(), backend);
      await storage.saveUserBiometrics(DEFAULT_BASELINE_BIOMETRICS);

      const attacker = new AdaptiveStorage(FORMER_HARDCODED_PASSPHRASE, backend);
      await expect(attacker.getUserBiometrics()).rejects.toThrow(/MAC verification failed/);
    });

    it("keeps one instance across repeated and concurrent initialization", async () => {
      const backend = new MemoryBackend();
      const keyStore = new InMemoryKeyStore();
      const [a, b] = await Promise.all([
        initializeAdaptiveStorage(keyStore, backend),
        initializeAdaptiveStorage(keyStore, backend)
      ]);
      const c = await initializeAdaptiveStorage(keyStore, backend);

      expect(a).toBe(b);
      expect(a).toBe(c);
      expect(getAdaptiveStorage()).toBe(a);
    });

    it("stays uninitialized and rejects reads when the secret is unusable", async () => {
      const badStore = new InMemoryKeyStore();
      await badStore.setItem(VAULT_SECRET_STORAGE_KEY, "corrupted");

      await expect(initializeAdaptiveStorage(badStore)).rejects.toBeInstanceOf(
        VaultKeyUnavailableError
      );
      expect(() => getAdaptiveStorage()).toThrow(VaultKeyUnavailableError);
    });

    it("allows a retry after a failed initialization", async () => {
      const badStore = new InMemoryKeyStore();
      await badStore.setItem(VAULT_SECRET_STORAGE_KEY, "corrupted");
      await expect(initializeAdaptiveStorage(badStore)).rejects.toBeDefined();

      const storage = await initializeAdaptiveStorage(new InMemoryKeyStore(), new MemoryBackend());
      expect(getAdaptiveStorage()).toBe(storage);
    });

    it("convenience functions provision lazily via the platform keystore", async () => {
      secureStoreMock.available = true;
      expect(await getUserBiometrics()).toBeNull();
      expect(isValidVaultSecret(secureStoreMock.items.get(VAULT_SECRET_STORAGE_KEY))).toBe(
        true
      );

      await saveUserBiometrics(DEFAULT_BASELINE_BIOMETRICS);
      expect(await getUserBiometrics()).toEqual(DEFAULT_BASELINE_BIOMETRICS);
    });

    it("deletes keys cleanly via deleteItem and clearVaultSecret across InMemory, WebLocalStorage, and expo-secure-store", async () => {
      const mem = new InMemoryKeyStore();
      await provisionVaultSecret(mem);
      expect(await mem.getItem(VAULT_SECRET_STORAGE_KEY)).not.toBeNull();
      await clearVaultSecret(mem);
      expect(await mem.getItem(VAULT_SECRET_STORAGE_KEY)).toBeNull();

      const webMap = new Map<string, string>();
      const webStore = new WebLocalStorageKeyStore({
        getItem: (k: string) => webMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          webMap.set(k, v);
        },
        removeItem: (k: string) => {
          webMap.delete(k);
        }
      });
      await provisionVaultSecret(webStore);
      expect(webMap.has(VAULT_SECRET_STORAGE_KEY)).toBe(true);
      await clearVaultSecret(webStore);
      expect(webMap.has(VAULT_SECRET_STORAGE_KEY)).toBe(false);

      secureStoreMock.available = true;
      const platformStore = await createPlatformKeyStore();
      await provisionVaultSecret(platformStore);
      expect(secureStoreMock.items.has(VAULT_SECRET_STORAGE_KEY)).toBe(true);
      await clearVaultSecret(platformStore);
      expect(secureStoreMock.items.has(VAULT_SECRET_STORAGE_KEY)).toBe(false);
    });
  });
});
