import {
  AdaptivePlanCycle,
  AdaptivePlanCycleSchema,
  Address,
  ARBITRUM_SEPOLIA_CHAIN_ID,
  Bytes32,
  Bytes32Schema,
  createDeHealthDomain,
  SignedWorkoutClaimPayload,
  SignedWorkoutClaimPayloadSchema,
  TelemetryData,
  TelemetryDataSchema,
  UserBiometrics,
  UserBiometricsSchema,
  WeightLogEntry,
  WeightLogEntrySchema,
  WORKOUT_PROOF_EIP712_TYPES,
  WorkoutProof,
  WorkoutProofSchema
} from "@dehealth/shared";
import { gcm } from "@noble/ciphers/aes";
import { pbkdf2Async } from "@noble/hashes/pbkdf2";
import { sha256 } from "@noble/hashes/sha256";
import {
  computeAddress,
  computeHmac,
  concat,
  getBytes,
  hexlify,
  keccak256,
  randomBytes,
  Signer,
  toUtf8Bytes,
  toUtf8String,
  TypedDataEncoder,
  verifyTypedData
} from "ethers";
import { z } from "zod";

export type TypedDataSigner = Signer;

function getMutableWorkoutProofTypes(): {
  WorkoutProof: Array<{ name: string; type: string }>;
} {
  return {
    WorkoutProof: WORKOUT_PROOF_EIP712_TYPES.WorkoutProof.map((field) => ({
      name: field.name,
      type: field.type
    }))
  };
}

export const TELEMETRY_COMMITMENT_DOMAIN = "dehealth.telemetry.commitment.v2";
export const DAILY_CHECKIN_COMMITMENT_DOMAIN = "dehealth.daily.checkin.v2";

export interface TelemetryCommitment {
  readonly telemetryHash: Bytes32;
  readonly salt: Bytes32;
}

export interface DailyCheckInCommitmentInput {
  readonly vaultSecretHex: string;
  readonly cycleId: string;
  readonly dayIndex: number;
  readonly planDate: string;
  /** Accepted for retry call sites; excluded from the preimage so retries remain invariant. */
  readonly timestampMs?: number;
}

/**
 * Generates a fresh 32-byte random salt for one telemetry commitment.
 */
export function generateTelemetrySalt(): Bytes32 {
  return hexlify(randomBytes(32)) as Bytes32;
}

/**
 * Derives a cryptographically unguessable, deterministic daily salt for one day of a cycle.
 *
 * Uses HMAC-SHA256 over the cycle ID and day index keyed by the device's vault secret:
 * `HMAC("sha256", vaultSecret, "${cycleId}:${dayIndex}")`.
 *
 * This guarantees that:
 * 1. Retrying a claim for the same cycle and day yields the identical telemetryHash,
 *    enforcing on-chain duplicate-claim rejection.
 * 2. An external observer cannot compute or predict salts without the vault secret.
 * 3. Salts across different days or cycles are uncorrelated.
 */
export function deriveDeterministicDailySalt(
  vaultSecretHex: string,
  cycleId: string,
  dayIndex: number
): Bytes32 {
  const validatedSecret = Bytes32Schema.parse(vaultSecretHex);
  if (typeof cycleId !== "string" || cycleId.trim().length === 0) {
    throw new Error("cycleId must be a non-empty string");
  }
  if (typeof dayIndex !== "number" || !Number.isInteger(dayIndex) || dayIndex < 0) {
    throw new Error("dayIndex must be a non-negative integer");
  }

  const message = `${cycleId}:${dayIndex}`;
  return computeHmac(
    "sha256",
    getBytes(validatedSecret),
    toUtf8Bytes(message)
  ) as Bytes32;
}

function canonicalizeTelemetry(validated: TelemetryData): string {
  return JSON.stringify({
    timestampMs: validated.timestampMs,
    stepCount: validated.stepCount,
    activeMinutes: validated.activeMinutes,
    avgHeartRateBpm: Number(validated.avgHeartRateBpm.toFixed(2)),
    caloriesBurnedKcal: Number(validated.caloriesBurnedKcal.toFixed(2)),
    profileSnapshot: {
      age: validated.profileSnapshot.age,
      gender: validated.profileSnapshot.gender.toLowerCase(),
      bodyFatPct: Number(validated.profileSnapshot.bodyFatPct.toFixed(2)),
      muscleMassKg: Number(validated.profileSnapshot.muscleMassKg.toFixed(2))
    }
  });
}

function computeCommitment(validated: TelemetryData, salt: Bytes32): Bytes32 {
  // Fixed-length prefix + fixed-length salt + variable payload: no ambiguity
  // between where one field ends and the next begins.
  return keccak256(
    concat([
      toUtf8Bytes(TELEMETRY_COMMITMENT_DOMAIN),
      getBytes(salt),
      toUtf8Bytes(canonicalizeTelemetry(validated))
    ])
  ) as Bytes32;
}

/**
 * Produces a salted Keccak-256 commitment to canonical TelemetryData.
 *
 * Without a salt, the preimage space (a few bounded integers plus a known claim
 * time) is small enough to brute-force from a published hash. A per-claim random
 * 32-byte salt makes the digest infeasible to reverse or rainbow-table.
 *
 * The caller must store `salt` locally (encrypted) if it ever wants to reveal
 * and verify the commitment later. Pass an explicit `salt` only for
 * deterministic tests; production callers should let one be generated.
 */
export function hashTelemetry(
  metrics: TelemetryData,
  salt?: Bytes32
): TelemetryCommitment {
  const validated = TelemetryDataSchema.parse(metrics);
  const effectiveSalt = salt !== undefined ? Bytes32Schema.parse(salt) : generateTelemetrySalt();
  return {
    telemetryHash: computeCommitment(validated, effectiveSalt),
    salt: effectiveSalt
  };
}

/**
 * Verifies that `telemetryHash` is the commitment to `metrics` under `salt`.
 */
export function verifyTelemetryCommitment(
  metrics: TelemetryData,
  salt: Bytes32,
  telemetryHash: Bytes32
): boolean {
  try {
    const validated = TelemetryDataSchema.parse(metrics);
    const expected = computeCommitment(validated, Bytes32Schema.parse(salt));
    return expected.toLowerCase() === Bytes32Schema.parse(telemetryHash).toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Produces a deterministic daily check-in commitment from day-level inputs
 * (`cycleId`, `dayIndex`, `planDate`) keyed by `deriveDeterministicDailySalt`.
 *
 * Intentionally ignores volatile `timestampMs` so retries within the same day
 * produce the byte-identical `telemetryHash` and engage on-chain replay protection.
 */
export function buildDailyCheckInCommitment(
  input: DailyCheckInCommitmentInput
): TelemetryCommitment {
  if (typeof input.planDate !== "string" || input.planDate.trim().length === 0) {
    throw new Error("planDate must be a non-empty string");
  }
  const salt = deriveDeterministicDailySalt(
    input.vaultSecretHex,
    input.cycleId,
    input.dayIndex
  );
  const canonicalDay = JSON.stringify({
    cycleId: input.cycleId.trim(),
    dayIndex: input.dayIndex,
    planDate: input.planDate.trim()
  });
  const telemetryHash = keccak256(
    concat([
      toUtf8Bytes(DAILY_CHECKIN_COMMITMENT_DOMAIN),
      getBytes(salt),
      toUtf8Bytes(canonicalDay)
    ])
  ) as Bytes32;

  return { telemetryHash, salt };
}
/**
 * Computes the EIP-712 typed data digest for a WorkoutProof struct.
 */
export function computeWorkoutProofDigest(
  proof: WorkoutProof,
  verifyingContract: Address,
  chainId: number = ARBITRUM_SEPOLIA_CHAIN_ID
): Bytes32 {
  const validatedProof = WorkoutProofSchema.parse(proof);
  const domain = createDeHealthDomain(verifyingContract, chainId);
  const types = getMutableWorkoutProofTypes();

  return TypedDataEncoder.hash(domain, types, validatedProof) as Bytes32;
}

/**
 * Signs a WorkoutProof using EIP-712 typed data signing via ethers.js v6.
 */
export async function signWorkoutProof(
  signer: Signer,
  proof: WorkoutProof,
  verifyingContract: Address,
  chainId: number = ARBITRUM_SEPOLIA_CHAIN_ID
): Promise<SignedWorkoutClaimPayload> {
  const validatedProof = WorkoutProofSchema.parse(proof);
  const domain = createDeHealthDomain(verifyingContract, chainId);
  const types = getMutableWorkoutProofTypes();

  const rawSignature = await signer.signTypedData(
    domain,
    types,
    validatedProof as unknown as Record<string, unknown>
  );

  return SignedWorkoutClaimPayloadSchema.parse({
    proof: validatedProof,
    signature: rawSignature
  });
}

/**
 * Recovers the signer address from a SignedWorkoutClaimPayload and verifies
 * that it matches proof.user.
 */
export function verifyWorkoutProofSignature(
  payload: SignedWorkoutClaimPayload,
  verifyingContract: Address,
  chainId: number = ARBITRUM_SEPOLIA_CHAIN_ID
): boolean {
  try {
    const validated = SignedWorkoutClaimPayloadSchema.parse(payload);
    const domain = createDeHealthDomain(verifyingContract, chainId);
    const types = getMutableWorkoutProofTypes();

    const recovered = verifyTypedData(
      domain,
      types,
      validated.proof as unknown as Record<string, unknown>,
      validated.signature
    );

    return recovered.toLowerCase() === validated.proof.user.toLowerCase();
  } catch {
    return false;
  }
}

export const E2EE_VAULT_SCHEMA_VERSION = 1 as const;
export const E2EE_VAULT_KEY_SIGN_MESSAGE =
  "DeHealth Zero-Knowledge E2EE Vault Key Derivation v1";

const E2EE_AES_KEY_HEX_REGEX = /^0x[0-9a-fA-F]{64}$/;
const E2EE_WALLET_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP: ReadonlyMap<string, number> = new Map(
  Array.from(BASE64_ALPHABET).map((ch, idx) => [ch, idx])
);

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f] ?? "A";
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f] ?? "A";
    out += hasB1 ? (BASE64_ALPHABET[(triple >> 6) & 0x3f] ?? "A") : "=";
    out += hasB2 ? (BASE64_ALPHABET[triple & 0x3f] ?? "A") : "=";
  }
  return out;
}

function base64ToBytes(encoded: string): Uint8Array {
  const cleaned = encoded.replace(/\s+/g, "");
  if (cleaned.length === 0 || cleaned.length % 4 !== 0) {
    throw new Error("Invalid base64 payload length for E2EE vault data.");
  }
  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  const outputLen = (cleaned.length / 4) * 3 - padding;
  const bytes = new Uint8Array(outputLen);
  let outIdx = 0;
  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = cleaned[i] ?? "A";
    const c1 = cleaned[i + 1] ?? "A";
    const c2 = cleaned[i + 2] ?? "A";
    const c3 = cleaned[i + 3] ?? "A";
    const v0 = BASE64_LOOKUP.get(c0);
    const v1 = BASE64_LOOKUP.get(c1);
    const v2 = c2 === "=" ? 0 : BASE64_LOOKUP.get(c2);
    const v3 = c3 === "=" ? 0 : BASE64_LOOKUP.get(c3);
    if (
      v0 === undefined ||
      v1 === undefined ||
      v2 === undefined ||
      v3 === undefined
    ) {
      throw new Error("Invalid base64 character in E2EE vault payload.");
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < outputLen) {
      bytes[outIdx++] = (triple >> 16) & 0xff;
    }
    if (c2 !== "=" && outIdx < outputLen) {
      bytes[outIdx++] = (triple >> 8) & 0xff;
    }
    if (c3 !== "=" && outIdx < outputLen) {
      bytes[outIdx++] = triple & 0xff;
    }
  }
  return bytes;
}

function normalizeE2eeWalletAddress(walletAddress: Address): string {
  if (!E2EE_WALLET_ADDRESS_REGEX.test(walletAddress.trim())) {
    throw new Error("Invalid Ethereum address for E2EE vault encryption.");
  }
  return walletAddress.trim().toLowerCase();
}

function normalizeE2eeKeyBytes(keyHex: string): Uint8Array {
  const trimmed = keyHex.trim();
  if (!E2EE_AES_KEY_HEX_REGEX.test(trimmed)) {
    throw new Error("E2EE vault key must be a 32-byte 0x-prefixed hex string.");
  }
  return getBytes(trimmed);
}

function encodeUtf8String(input: string): Uint8Array {
  return toUtf8Bytes(input);
}

function decodeUtf8String(bytes: Uint8Array): string {
  return toUtf8String(bytes);
}

/**
 * Normalizes ECDSA `personal_sign` signatures across mobile/web providers:
 * enforces lowercase `0x` prefix and maps 65-byte compact `v` bytes (`00`/`01`)
 * to canonical legacy `1b`/`1c` before deterministic KDF hashing.
 */
export function normalizePersonalSignSignature(signature: string): string {
  const trimmed = signature.trim();
  const withoutPrefix =
    trimmed.startsWith("0x") || trimmed.startsWith("0X")
      ? trimmed.slice(2)
      : trimmed;

  if (/^[0-9a-fA-F]+$/.test(withoutPrefix) && withoutPrefix.length % 2 === 0) {
    const lower = withoutPrefix.toLowerCase();
    if (lower.length === 130) {
      const rAndS = lower.slice(0, 128);
      const rawV = lower.slice(128, 130);
      const canonicalV = rawV === "00" ? "1b" : rawV === "01" ? "1c" : rawV;
      return `0x${rAndS}${canonicalV}`;
    }
    return `0x${lower}`;
  }

  return trimmed;
}

export interface EncryptedVaultSnapshotPayload {
  readonly profile: UserBiometrics;
  readonly activeCycle: AdaptivePlanCycle;
  readonly weightLogs: readonly WeightLogEntry[];
  readonly proofSignedMap: Readonly<Record<string, boolean>>;
  readonly updatedAtMs: number;
}

export const EncryptedVaultSnapshotPayloadSchema = z
  .object({
    profile: UserBiometricsSchema,
    activeCycle: AdaptivePlanCycleSchema,
    weightLogs: z.array(WeightLogEntrySchema),
    proofSignedMap: z.record(z.string(), z.boolean()),
    updatedAtMs: z.number().finite().positive()
  })
  .strict();

export interface E2eeCipherBundle {
  readonly ciphertext: string;
  readonly iv: string;
  readonly schemaVersion: number;
}

export interface DeriveE2eeVaultKeyParams {
  readonly walletAddress: Address;
  readonly embeddedPrivateKey?: string | null;
  readonly signer?: Signer | null;
}

/**
 * Derives a deterministic 256-bit (32-byte) AES-GCM vault encryption key strictly on-device.
 * Embedded wallets derive deterministically from their private key + domain separator;
 * external EIP-1193 wallets derive deterministically from a `personal_sign` signature over
 * `E2EE_VAULT_KEY_SIGN_MESSAGE`. The derived key never leaves the device.
 */
export async function deriveE2eeVaultKey(
  params: DeriveE2eeVaultKeyParams
): Promise<Bytes32> {
  const normalizedAddress = normalizeE2eeWalletAddress(params.walletAddress);
  const domainTag = `dehealth.e2ee.aes256gcm.v1:${normalizedAddress}`;

  if (
    typeof params.embeddedPrivateKey === "string" &&
    E2EE_AES_KEY_HEX_REGEX.test(params.embeddedPrivateKey.trim())
  ) {
    const trimmedKey = params.embeddedPrivateKey.trim();
    if (computeAddress(trimmedKey).toLowerCase() === normalizedAddress) {
      const derived = keccak256(
        concat([getBytes(trimmedKey), toUtf8Bytes(domainTag)])
      );
      return Bytes32Schema.parse(derived);
    }
  }

  if (params.signer) {
    const signature = await params.signer.signMessage(
      E2EE_VAULT_KEY_SIGN_MESSAGE
    );
    const canonicalSignature = normalizePersonalSignSignature(signature);
    const derived = keccak256(
      concat([toUtf8Bytes(canonicalSignature), toUtf8Bytes(domainTag)])
    );
    return Bytes32Schema.parse(derived);
  }

  throw new Error(
    "Unable to derive E2EE vault key: embedded private key or external signer is required."
  );
}

/**
 * Encrypts a validated longitudinal vault snapshot using AES-256-GCM (96-bit CSPRNG IV)
 * bound with Associated Authenticated Data (`dehealth.e2ee.v1:<walletAddress>`).
 * Ephemeral daily raw logs are excluded by schema.
 */
export function encryptVaultSnapshot(
  snapshot: EncryptedVaultSnapshotPayload,
  keyHex: string,
  walletAddress: Address
): E2eeCipherBundle {
  const normalizedAddress = normalizeE2eeWalletAddress(walletAddress);
  const keyBytes = normalizeE2eeKeyBytes(keyHex);
  const validatedSnapshot = EncryptedVaultSnapshotPayloadSchema.parse(snapshot);

  const ivBytes = randomBytes(12);
  const aadBytes = toUtf8Bytes(`dehealth.e2ee.v1:${normalizedAddress}`);
  const plaintextBytes = encodeUtf8String(JSON.stringify(validatedSnapshot));
  const encryptedBytes = gcm(keyBytes, ivBytes, aadBytes).encrypt(plaintextBytes);

  return {
    ciphertext: bytesToBase64(encryptedBytes),
    iv: bytesToBase64(ivBytes),
    schemaVersion: E2EE_VAULT_SCHEMA_VERSION
  };
}

/**
 * Decrypts and strictly validates an AES-256-GCM vault backup bundle.
 * Rejects tampered ciphertext, wrong key, or cross-wallet AAD mismatches.
 */
export function decryptVaultSnapshot(
  bundle: E2eeCipherBundle,
  keyHex: string,
  walletAddress: Address
): EncryptedVaultSnapshotPayload {
  const normalizedAddress = normalizeE2eeWalletAddress(walletAddress);
  if (bundle.schemaVersion !== E2EE_VAULT_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported E2EE vault schema version: ${String(bundle.schemaVersion)}`
    );
  }

  const keyBytes = normalizeE2eeKeyBytes(keyHex);
  const ivBytes = base64ToBytes(bundle.iv);
  if (ivBytes.length !== 12) {
    throw new Error("Invalid E2EE vault IV length: expected 12 bytes.");
  }
  const cipherBytes = base64ToBytes(bundle.ciphertext);
  const aadBytes = toUtf8Bytes(`dehealth.e2ee.v1:${normalizedAddress}`);
  const decryptedBytes = gcm(keyBytes, ivBytes, aadBytes).decrypt(cipherBytes);
  const parsedJson: unknown = JSON.parse(decodeUtf8String(decryptedBytes));
  return EncryptedVaultSnapshotPayloadSchema.parse(parsedJson);
}

export const GOOGLE_PIN_PBKDF2_ITERATIONS = 100_000 as const;
export const GOOGLE_PIN_REGEX = /^\d{6}$/;
export const GOOGLE_EMBEDDED_WALLET_SCHEMA_VERSION = 1 as const;

export interface EncryptedEmbeddedWalletBundle {
  readonly walletAddress: Address;
  readonly encryptedPrivateKey: string;
  readonly iv: string;
  readonly schemaVersion: number;
}

const DecryptedEmbeddedWalletPayloadSchema = z
  .object({
    privateKey: z
      .string()
      .regex(
        E2EE_AES_KEY_HEX_REGEX,
        "Decrypted embedded private key must be a 32-byte 0x-prefixed hex string."
      ),
    walletAddress: z
      .string()
      .regex(
        E2EE_WALLET_ADDRESS_REGEX,
        "Decrypted wallet address must be a valid EVM address."
      )
  })
  .strict();

function normalizeGoogleUserId(googleUserId: string): string {
  if (typeof googleUserId !== "string" || googleUserId.trim().length === 0) {
    throw new Error("Google user ID must be a non-empty string.");
  }
  return googleUserId.trim().toLowerCase();
}

/**
 * Validates that a recovery PIN is exactly 6 ASCII digits.
 */
export function isValidRecoveryPin(pin: string): boolean {
  return typeof pin === "string" && GOOGLE_PIN_REGEX.test(pin.trim());
}

/**
 * Derives a 256-bit (32-byte) AES-GCM key from a 6-digit recovery PIN and
 * normalized Google user ID using PBKDF2-HMAC-SHA256.
 */
export async function deriveGooglePinKeyBytes(
  pin: string,
  googleUserId: string,
  iterations?: number
): Promise<Uint8Array> {
  if (!isValidRecoveryPin(pin)) {
    throw new Error("Recovery PIN must be exactly 6 digits.");
  }
  const normalizedUserId = normalizeGoogleUserId(googleUserId);
  const effectiveIterations = iterations ?? GOOGLE_PIN_PBKDF2_ITERATIONS;
  if (
    typeof effectiveIterations !== "number" ||
    !Number.isInteger(effectiveIterations) ||
    effectiveIterations < 1
  ) {
    throw new Error("PBKDF2 iteration count must be a positive integer.");
  }

  const saltBytes = toUtf8Bytes(`dehealth.google.pin.kdf.v1:${normalizedUserId}`);
  return await pbkdf2Async(sha256, toUtf8Bytes(pin.trim()), saltBytes, {
    c: effectiveIterations,
    dkLen: 32,
    asyncTick: 10
  });
}

/**
 * Encrypts a Google-embedded wallet private key with a user-chosen 6-digit recovery PIN
 * using PBKDF2-HMAC-SHA256 + AES-256-GCM bound to `(googleUserId, walletAddress)` AAD.
 */
export async function encryptEmbeddedWalletWithPin(params: {
  readonly privateKey: string;
  readonly googleUserId: string;
  readonly pin: string;
  readonly iterations?: number;
}): Promise<EncryptedEmbeddedWalletBundle> {
  const trimmedKey =
    typeof params.privateKey === "string" ? params.privateKey.trim() : "";
  if (!E2EE_AES_KEY_HEX_REGEX.test(trimmedKey)) {
    throw new Error(
      "Embedded wallet private key must be a 32-byte 0x-prefixed hex string."
    );
  }
  const normalizedUserId = normalizeGoogleUserId(params.googleUserId);
  const walletAddress = computeAddress(trimmedKey).toLowerCase() as Address;
  const keyBytes = await deriveGooglePinKeyBytes(
    params.pin,
    normalizedUserId,
    params.iterations
  );
  const ivBytes = randomBytes(12);
  const aadBytes = toUtf8Bytes(
    `dehealth.google.wallet.v1:${normalizedUserId}:${walletAddress}`
  );
  const plaintextBytes = encodeUtf8String(
    JSON.stringify({ privateKey: trimmedKey, walletAddress })
  );
  const encryptedBytes = gcm(keyBytes, ivBytes, aadBytes).encrypt(plaintextBytes);

  return {
    walletAddress,
    encryptedPrivateKey: bytesToBase64(encryptedBytes),
    iv: bytesToBase64(ivBytes),
    schemaVersion: GOOGLE_EMBEDDED_WALLET_SCHEMA_VERSION
  };
}

/**
 * Decrypts and verifies a PIN-protected Google-embedded wallet backup bundle.
 * Rejects wrong PINs, tampered ciphertext, schema mismatches, and address mismatches.
 */
export async function decryptEmbeddedWalletWithPin(params: {
  readonly bundle: EncryptedEmbeddedWalletBundle;
  readonly googleUserId: string;
  readonly pin: string;
  readonly iterations?: number;
}): Promise<{ readonly privateKey: string; readonly walletAddress: Address }> {
  if (params.bundle.schemaVersion !== GOOGLE_EMBEDDED_WALLET_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported Google embedded wallet schema version: ${String(
        params.bundle.schemaVersion
      )}`
    );
  }
  const normalizedWalletAddress = normalizeE2eeWalletAddress(
    params.bundle.walletAddress
  ) as Address;
  const normalizedUserId = normalizeGoogleUserId(params.googleUserId);
  const ivBytes = base64ToBytes(params.bundle.iv);
  if (ivBytes.length !== 12) {
    throw new Error(
      "Invalid Google embedded wallet IV length: expected 12 bytes."
    );
  }

  const keyBytes = await deriveGooglePinKeyBytes(
    params.pin,
    normalizedUserId,
    params.iterations
  );
  const cipherBytes = base64ToBytes(params.bundle.encryptedPrivateKey);
  const aadBytes = toUtf8Bytes(
    `dehealth.google.wallet.v1:${normalizedUserId}:${normalizedWalletAddress}`
  );
  const decryptedBytes = gcm(keyBytes, ivBytes, aadBytes).decrypt(cipherBytes);
  const parsedJson: unknown = JSON.parse(decodeUtf8String(decryptedBytes));
  const payload = DecryptedEmbeddedWalletPayloadSchema.parse(parsedJson);

  if (
    computeAddress(payload.privateKey).toLowerCase() !== normalizedWalletAddress ||
    payload.walletAddress.toLowerCase() !== normalizedWalletAddress
  ) {
    throw new Error(
      "Decrypted embedded private key does not match bundle wallet address."
    );
  }

  return {
    privateKey: payload.privateKey,
    walletAddress: normalizedWalletAddress
  };
}
