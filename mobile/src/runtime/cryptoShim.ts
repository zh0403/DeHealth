/**
 * Secure-randomness shim for runtimes without Web Crypto (React Native / Hermes).
 *
 * ethers' `randomBytes` reads `globalThis.crypto.getRandomValues`, and that call
 * produces the wallet private key, the per-install vault secret, and every
 * per-claim telemetry salt. It must therefore be a CSPRNG.
 *
 * Order of preference:
 *  1. Native Web Crypto, when the runtime provides it (browsers, Node).
 *  2. `expo-crypto`, backed by the platform's secure random source.
 *  3. Nothing. There is deliberately NO `Math.random` fallback: if no secure
 *     source exists, key generation throws instead of silently producing
 *     predictable keys.
 */

import { sha256 } from "@noble/hashes/sha256";

type SubtleDigestAlgorithm = string | { readonly name: string };
type SubtleDigestInput = ArrayBuffer | ArrayBufferView;

interface SubtleCryptoLike {
  digest(
    algorithm: SubtleDigestAlgorithm,
    data: SubtleDigestInput
  ): Promise<ArrayBuffer>;
}

interface CryptoLike {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
  subtle?: Partial<SubtleCryptoLike>;
}

interface CryptoHost {
  crypto?: Partial<CryptoLike>;
  msCrypto?: Partial<CryptoLike>;
}

export class SecureRandomUnavailableError extends Error {
  constructor() {
    super(
      "No secure random source is available (Web Crypto and expo-crypto are both missing); refusing to generate keys."
    );
    this.name = "SecureRandomUnavailableError";
  }
}

function hasGetRandomValues(candidate: Partial<CryptoLike> | undefined): boolean {
  return Boolean(candidate && typeof candidate.getRandomValues === "function");
}

function hasSubtleDigest(candidate: Partial<CryptoLike> | undefined): boolean {
  return Boolean(candidate?.subtle && typeof candidate.subtle.digest === "function");
}

function resolveDigestAlgorithmName(algorithm: SubtleDigestAlgorithm): string {
  if (typeof algorithm === "string") {
    return algorithm.trim().toUpperCase();
  }
  if (
    typeof algorithm === "object" &&
    algorithm !== null &&
    typeof algorithm.name === "string"
  ) {
    return algorithm.name.trim().toUpperCase();
  }
  return "";
}

function toDigestInputBytes(data: SubtleDigestInput): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  throw new TypeError("WebCrypto digest input must be an ArrayBuffer or ArrayBufferView.");
}

async function nobleSha256Digest(
  algorithm: SubtleDigestAlgorithm,
  data: SubtleDigestInput
): Promise<ArrayBuffer> {
  const algoName = resolveDigestAlgorithmName(algorithm);
  if (algoName !== "SHA-256") {
    throw new Error(
      `Unsupported WebCrypto digest algorithm "${algoName || String(algorithm)}": only SHA-256 is polyfilled.`
    );
  }
  const digestBytes = sha256(toDigestInputBytes(data));
  const copy = new Uint8Array(digestBytes.byteLength);
  copy.set(digestBytes);
  return copy.buffer;
}

/**
 * Installs a lightweight WebCrypto `crypto.subtle.digest("SHA-256", ...)` shim
 * backed by `@noble/hashes/sha256` on runtimes (such as Expo Go / Hermes) where
 * native `crypto.subtle.digest` is unavailable, enabling Supabase OAuth S256 PKCE
 * without downgrading to `plain`. Leaves native `crypto.subtle` untouched.
 */
export function installSubtleSha256Shim(
  root: CryptoHost = globalThis as CryptoHost
): "native" | "noble-sha256" {
  const targetCrypto = root.crypto ?? root.msCrypto;
  if (hasSubtleDigest(targetCrypto)) {
    return "native";
  }

  let cryptoObj = root.crypto;
  if (!cryptoObj) {
    cryptoObj = {};
    Object.defineProperty(root, "crypto", {
      value: cryptoObj,
      configurable: true,
      writable: true
    });
  }

  const existingSubtle = cryptoObj.subtle;
  if (existingSubtle && typeof existingSubtle === "object") {
    try {
      existingSubtle.digest = nobleSha256Digest;
      return "noble-sha256";
    } catch {
      // Fall through to defineProperty if existingSubtle is frozen/read-only
    }
  }

  try {
    Object.defineProperty(cryptoObj, "subtle", {
      value: { ...(existingSubtle ?? {}), digest: nobleSha256Digest },
      configurable: true,
      writable: true
    });
  } catch {
    cryptoObj.subtle = { digest: nobleSha256Digest };
  }

  return "noble-sha256";
}

function loadExpoGetRandomValues(): CryptoLike["getRandomValues"] | null {
  try {
    const mod = require("expo-crypto") as {
      getRandomValues?: CryptoLike["getRandomValues"];
    };
    return typeof mod.getRandomValues === "function" ? mod.getRandomValues : null;
  } catch {
    return null;
  }
}

function failClosed(): never {
  throw new SecureRandomUnavailableError();
}

/**
 * Installs a secure `getRandomValues` and SHA-256 `subtle.digest` on `root`
 * if not already present. Exported for tests; invoked at boot via `polyfills.ts`.
 */
export function installCryptoShim(
  root: CryptoHost = globalThis as CryptoHost,
  loadExpo: () => CryptoLike["getRandomValues"] | null = loadExpoGetRandomValues
): "native" | "expo-crypto" | "fail-closed" {
  const nativeCrypto = root.crypto ?? root.msCrypto;
  if (hasGetRandomValues(nativeCrypto)) {
    if (!root.crypto) {
      Object.defineProperty(root, "crypto", {
        value: nativeCrypto,
        configurable: true,
        writable: true
      });
    }
    installSubtleSha256Shim(root);
    return "native";
  }

  const expoGetRandomValues = loadExpo();
  const getRandomValues = expoGetRandomValues ?? failClosed;
  const source: "expo-crypto" | "fail-closed" = expoGetRandomValues
    ? "expo-crypto"
    : "fail-closed";

  if (!root.crypto) {
    Object.defineProperty(root, "crypto", {
      value: { getRandomValues },
      configurable: true,
      writable: true
    });
  } else {
    root.crypto.getRandomValues = getRandomValues;
  }
  installSubtleSha256Shim(root);
  return source;
}
