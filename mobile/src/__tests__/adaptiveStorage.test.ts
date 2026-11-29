import {
  Address,
  DEFAULT_BASELINE_BIOMETRICS,
  UserBiometrics,
  UserBiometricsSchema,
  WeightLogEntry
} from "@dehealth/shared";
import { Signer, Wallet } from "ethers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { generate14DayPlan } from "../services/adaptivePlanEngine";
import {
  decryptEmbeddedWalletWithPin,
  decryptVaultSnapshot,
  deriveE2eeVaultKey,
  E2EE_VAULT_KEY_SIGN_MESSAGE,
  E2EE_VAULT_SCHEMA_VERSION,
  encryptEmbeddedWalletWithPin,
  encryptVaultSnapshot,
  GOOGLE_EMBEDDED_WALLET_SCHEMA_VERSION,
  isValidRecoveryPin,
  normalizePersonalSignSignature
} from "../services/cryptoService";
import {
  ADAPTIVE_STORAGE_KEYS,
  AdaptiveStorage,
  getActiveAdaptiveWalletAddress,
  initializeAdaptiveStorage,
  makeScopedStorageKey,
  normalizeWalletNamespace,
  purgeAdaptiveStorageKeys,
  resetAdaptiveStorage,
  setActiveAdaptiveWalletAddress
} from "../storage/adaptiveStorage";
import { KeyValueStorageBackend } from "../storage/encryptedStorageAdapter";
import { InMemoryKeyStore } from "../storage/vaultKeyProvider";

class InMemoryStorageBackend implements KeyValueStorageBackend {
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

describe("Per-wallet AdaptiveStorage isolation & Zero-Knowledge E2EE vault crypto", () => {
  beforeEach(() => {
    resetAdaptiveStorage();
  });

  it("normalizes valid 0x wallet addresses and namespaces storage keys cleanly", () => {
    const mixed = "0xAbCdEf1234567890aBcDeF1234567890AbCdEf12" as Address;
    expect(normalizeWalletNamespace(mixed)).toBe(mixed.toLowerCase());
    expect(normalizeWalletNamespace(null)).toBeNull();
    expect(normalizeWalletNamespace("not-an-address")).toBeNull();

    expect(
      makeScopedStorageKey(ADAPTIVE_STORAGE_KEYS.USER_BIOMETRICS, mixed)
    ).toBe(`${ADAPTIVE_STORAGE_KEYS.USER_BIOMETRICS}:${mixed.toLowerCase()}`);
    expect(makeScopedStorageKey(ADAPTIVE_STORAGE_KEYS.USER_BIOMETRICS, null)).toBe(
      ADAPTIVE_STORAGE_KEYS.USER_BIOMETRICS
    );
  });

  it("isolates biometrics, active cycle, weight logs, proof maps, and ephemeral buffer across wallets", async () => {
    const keyStore = new InMemoryKeyStore();
    const backend = new InMemoryStorageBackend();
    await initializeAdaptiveStorage(keyStore, backend);

    const walletA = Wallet.createRandom().address as Address;
    const walletB = Wallet.createRandom().address as Address;

    const bioA: UserBiometrics = {
      ...DEFAULT_BASELINE_BIOMETRICS,
      age: 29,
      weightKg: 71.5
    };
    const cycleA = generate14DayPlan(bioA, 1_700_000_000_000);
    const weightA: WeightLogEntry = {
      id: "wlog_a",
      timestampMs: 1_700_000_050_000,
      weightKg: 71.2
    };

    const {
      saveUserBiometrics,
      getUserBiometrics,
      saveActivePlanCycle,
      getActivePlanCycle,
      saveWeightLog,
      getWeightLogs,
      saveDailyProofSigned,
      getDailyProofSignedMap,
      appendEphemeralFoodLog,
      getDailyEphemeralLogBuffer
    } = await import("../storage/adaptiveStorage");

    setActiveAdaptiveWalletAddress(walletA);
    expect(getActiveAdaptiveWalletAddress()).toBe(walletA.toLowerCase());
    await saveUserBiometrics(bioA);
    await saveActivePlanCycle(cycleA);
    await saveWeightLog(weightA);
    await saveDailyProofSigned(cycleA.id, 0, true);
    await appendEphemeralFoodLog({
      dateKey: "2026-11-26",
      cycleId: cycleA.id,
      dayNumber: 1,
      entry: {
        id: "food_a",
        presetId: "oats",
        name: "Oats",
        grams: 100,
        caloriesKcal: 420,
        proteinGrams: 14,
        carbsGrams: 68,
        fatGrams: 8,
        loggedAtMs: 1_700_000_100_000
      }
    });

    // Switch to Wallet B: zero records from Wallet A must be visible
    setActiveAdaptiveWalletAddress(walletB);
    expect(getActiveAdaptiveWalletAddress()).toBe(walletB.toLowerCase());
    expect(await getUserBiometrics()).toBeNull();
    expect(await getActivePlanCycle()).toBeNull();
    expect(await getWeightLogs()).toEqual([]);
    expect(await getDailyProofSignedMap()).toEqual({});
    expect(await getDailyEphemeralLogBuffer()).toBeNull();

    // Write distinct Wallet B biometrics and verify Wallet A remains untouched
    const bioB: UserBiometrics = {
      ...DEFAULT_BASELINE_BIOMETRICS,
      age: 34,
      weightKg: 82.0
    };
    await saveUserBiometrics(bioB);
    expect((await getUserBiometrics())?.weightKg).toBe(82.0);

    setActiveAdaptiveWalletAddress(walletA);
    expect((await getUserBiometrics())?.weightKg).toBe(71.5);
    expect((await getWeightLogs()).map((w) => w.id)).toEqual(["wlog_a"]);

    // Verify purge removes scoped keys cleanly
    await purgeAdaptiveStorageKeys(backend, walletA);
    expect(
      backend.items.has(
        `${ADAPTIVE_STORAGE_KEYS.USER_BIOMETRICS}:${walletA.toLowerCase()}`
      )
    ).toBe(false);
  });

  it("derives deterministic AES-256-GCM keys from embedded private keys and external personal_sign", async () => {
    const embedded = Wallet.createRandom();
    const key1 = await deriveE2eeVaultKey({
      walletAddress: embedded.address as Address,
      embeddedPrivateKey: embedded.privateKey
    });
    const key2 = await deriveE2eeVaultKey({
      walletAddress: embedded.address.toLowerCase() as Address,
      embeddedPrivateKey: embedded.privateKey
    });
    expect(key1).toMatch(/^0x[0-9a-f]{64}$/);
    expect(key1).toBe(key2);

    const extWallet = Wallet.createRandom();
    const signSpy = vi.spyOn(extWallet, "signMessage");
    const extKey1 = await deriveE2eeVaultKey({
      walletAddress: extWallet.address as Address,
      signer: extWallet
    });
    const extKey2 = await deriveE2eeVaultKey({
      walletAddress: extWallet.address as Address,
      signer: extWallet
    });
    expect(signSpy).toHaveBeenCalledWith(E2EE_VAULT_KEY_SIGN_MESSAGE);
    expect(extKey1).toBe(extKey2);
    expect(extKey1).not.toBe(key1);
  });

  it("encrypts and decrypts vault snapshots via AES-256-GCM while rejecting wrong keys, cross-wallet AAD, and tampered ciphertext", async () => {
    const walletA = Wallet.createRandom();
    const walletB = Wallet.createRandom();
    const keyA = await deriveE2eeVaultKey({
      walletAddress: walletA.address as Address,
      embeddedPrivateKey: walletA.privateKey
    });
    const keyB = await deriveE2eeVaultKey({
      walletAddress: walletB.address as Address,
      embeddedPrivateKey: walletB.privateKey
    });

    const bio = UserBiometricsSchema.parse({
      ...DEFAULT_BASELINE_BIOMETRICS,
      age: 31,
      weightKg: 68.4,
      targetWeightKg: 65.0
    });
    const cycle = generate14DayPlan(bio, 1_700_000_000_000);
    const snapshot = {
      profile: bio,
      activeCycle: cycle,
      weightLogs: [
        {
          id: "w_1",
          timestampMs: 1_700_000_001_000,
          weightKg: 68.4,
          note: "Baseline"
        }
      ],
      proofSignedMap: {
        [`daily_proof_signed:${cycle.id}:0`]: true
      },
      updatedAtMs: 1_700_000_050_000
    };

    const bundle = encryptVaultSnapshot(
      snapshot,
      keyA,
      walletA.address as Address
    );
    expect(bundle.schemaVersion).toBe(E2EE_VAULT_SCHEMA_VERSION);
    expect(bundle.ciphertext).not.toContain("68.4");
    expect(bundle.ciphertext).not.toContain("Baseline");

    const decrypted = decryptVaultSnapshot(
      bundle,
      keyA,
      walletA.address as Address
    );
    expect(decrypted).toEqual(snapshot);

    // Wrong key fails authentication
    expect(() =>
      decryptVaultSnapshot(bundle, keyB, walletA.address as Address)
    ).toThrow();

    // Cross-wallet AAD transplant fails authentication even with same key
    expect(() =>
      decryptVaultSnapshot(bundle, keyA, walletB.address as Address)
    ).toThrow();

    // Ciphertext bit-flip fails GCM tag verification
    const flippedChar = bundle.ciphertext[0] === "A" ? "B" : "A";
    expect(() =>
      decryptVaultSnapshot(
        { ...bundle, ciphertext: flippedChar + bundle.ciphertext.slice(1) },
        keyA,
        walletA.address as Address
      )
    ).toThrow();
  });

  it("caches derived E2EE keys and sync timestamps per instance safely", async () => {
    const keyStore = new InMemoryKeyStore();
    const backend = new InMemoryStorageBackend();
    const storage = new AdaptiveStorage(
      (await initializeAdaptiveStorage(keyStore, backend)).getAdapter()
    );
    const addr = Wallet.createRandom().address as Address;
    const keyHex =
      "0x1111111111111111111111111111111111111111111111111111111111111111" as const;

    storage.setWalletAddress(addr);
    await storage.saveE2eeSyncUpdatedAtMs(1_700_000_123_456);
    await storage.saveCachedE2eeVaultKey(addr, keyHex);

    expect(await storage.getE2eeSyncUpdatedAtMs()).toBe(1_700_000_123_456);
    expect(await storage.getCachedE2eeVaultKey(addr)).toBe(keyHex);

    const otherAddr = Wallet.createRandom().address as Address;
    await storage.saveCachedE2eeVaultKey(otherAddr, keyHex);
    await storage.clearCachedE2eeVaultKey(addr);
    expect(await storage.getCachedE2eeVaultKey(addr)).toBeNull();
    expect(await storage.getCachedE2eeVaultKey(otherAddr)).toBe(keyHex);

    await storage.clearAllAdaptiveData();
    expect(await storage.getCachedE2eeVaultKey(otherAddr)).toBeNull();

    storage.setWalletAddress(otherAddr);
    expect(await storage.getE2eeSyncUpdatedAtMs()).toBeNull();
  });

  it("canonicalizes 65-byte ECDSA personal_sign signatures across v=00/01 vs v=1b/1c, missing 0x, and mixed hex casing", async () => {
    const addr = Wallet.createRandom().address as Address;
    const baseBody = "a1b2c3d4".repeat(16); // 128 hex chars (r + s)

    const sigLower1b = `0x${baseBody}1b`;
    const sigUpper00 = `0X${baseBody.toUpperCase()}00`;
    const sigNoPrefix00 = `${baseBody}00`;

    expect(normalizePersonalSignSignature(sigUpper00)).toBe(sigLower1b);
    expect(normalizePersonalSignSignature(sigNoPrefix00)).toBe(sigLower1b);
    expect(normalizePersonalSignSignature(`0x${baseBody}01`)).toBe(
      `0x${baseBody}1c`
    );

    const makeMockSigner = (sig: string): Signer =>
      ({
        signMessage: vi.fn().mockResolvedValue(sig)
      }) as unknown as Signer;

    const k1 = await deriveE2eeVaultKey({
      walletAddress: addr,
      signer: makeMockSigner(sigLower1b)
    });
    const k2 = await deriveE2eeVaultKey({
      walletAddress: addr,
      signer: makeMockSigner(sigUpper00)
    });
    const k3 = await deriveE2eeVaultKey({
      walletAddress: addr,
      signer: makeMockSigner(sigNoPrefix00)
    });

    expect(k1).toBe(k2);
    expect(k2).toBe(k3);

    const kOtherV = await deriveE2eeVaultKey({
      walletAddress: addr,
      signer: makeMockSigner(`0x${baseBody}1c`)
    });
    expect(kOtherV).toBe(
      await deriveE2eeVaultKey({
        walletAddress: addr,
        signer: makeMockSigner(`0x${baseBody.toUpperCase()}01`)
      })
    );
    expect(kOtherV).not.toBe(k1);
  });

  it("ignores mismatched device-local embeddedPrivateKey and prompts signer.signMessage for external wallet addresses", async () => {
    const localEmbeddedWallet = Wallet.createRandom();
    const externalWallet = Wallet.createRandom();
    const signSpy = vi.spyOn(externalWallet, "signMessage");

    const derived = await deriveE2eeVaultKey({
      walletAddress: externalWallet.address as Address,
      embeddedPrivateKey: localEmbeddedWallet.privateKey,
      signer: externalWallet
    });

    expect(signSpy).toHaveBeenCalledWith(E2EE_VAULT_KEY_SIGN_MESSAGE);

    const matchingKey = await deriveE2eeVaultKey({
      walletAddress: externalWallet.address as Address,
      signer: externalWallet
    });
    expect(derived).toBe(matchingKey);
  });

  it("encrypts and decrypts a Google embedded wallet private key with a 6-digit PIN and rejects wrong PIN, wrong googleUserId, or invalid PIN formats", async () => {
    expect(isValidRecoveryPin("042819")).toBe(true);
    expect(isValidRecoveryPin("12345")).toBe(false);
    expect(isValidRecoveryPin("1234567")).toBe(false);
    expect(isValidRecoveryPin("abcdef")).toBe(false);
    expect(isValidRecoveryPin("")).toBe(false);

    const embeddedWallet = Wallet.createRandom();
    const googleUserIdMixed = "  Google_Sub_ABC123  ";
    const googleUserIdNormalized = "google_sub_abc123";
    const validPin = "482910";

    const bundle = await encryptEmbeddedWalletWithPin({
      privateKey: embeddedWallet.privateKey,
      googleUserId: googleUserIdMixed,
      pin: validPin
    });

    expect(bundle.walletAddress).toBe(embeddedWallet.address.toLowerCase());
    expect(bundle.schemaVersion).toBe(GOOGLE_EMBEDDED_WALLET_SCHEMA_VERSION);
    expect(bundle.encryptedPrivateKey).not.toContain(
      embeddedWallet.privateKey.slice(2)
    );

    const decrypted = await decryptEmbeddedWalletWithPin({
      bundle,
      googleUserId: googleUserIdNormalized,
      pin: validPin
    });
    expect(decrypted.privateKey).toBe(embeddedWallet.privateKey);
    expect(decrypted.walletAddress).toBe(embeddedWallet.address.toLowerCase());

    await expect(
      decryptEmbeddedWalletWithPin({
        bundle,
        googleUserId: googleUserIdNormalized,
        pin: "482911"
      })
    ).rejects.toThrow();

    await expect(
      decryptEmbeddedWalletWithPin({
        bundle,
        googleUserId: "other-google-user",
        pin: validPin
      })
    ).rejects.toThrow();

    for (const badPin of ["12345", "1234567", "abcdef", ""]) {
      await expect(
        encryptEmbeddedWalletWithPin({
          privateKey: embeddedWallet.privateKey,
          googleUserId: googleUserIdNormalized,
          pin: badPin
        })
      ).rejects.toThrow(/6 digits/i);

      await expect(
        decryptEmbeddedWalletWithPin({
          bundle,
          googleUserId: googleUserIdNormalized,
          pin: badPin
        })
      ).rejects.toThrow(/6 digits/i);
    }
  });
});
