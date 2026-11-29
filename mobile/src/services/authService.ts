import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  Address,
  AddressSchema,
  AuthSessionMetadata,
  AuthSessionMetadataSchema
} from "@dehealth/shared";
import {
  AbstractSigner,
  hexlify,
  Provider,
  resolveAddress,
  Signature,
  Signer,
  toQuantity,
  toUtf8Bytes,
  TransactionRequest,
  TransactionResponse,
  TypedDataDomain,
  TypedDataEncoder,
  TypedDataField,
  Wallet
} from "ethers";
import {
  EncryptedStorageAdapter,
  KeyValueStorageBackend
} from "../storage/encryptedStorageAdapter";
import {
  createPlatformKeyStore,
  provisionVaultSecret,
  SecureKeyStore,
  VaultKeyUnavailableError
} from "../storage/vaultKeyProvider";
import {
  DEFAULT_LOCAL_WALLET_ACCOUNT_ID,
  getOrCreatePersistentWallet
} from "../storage/walletStorage";
import { assertZeroRawBiometrics, getSupabaseClient } from "./supabaseService";

export const AUTH_SESSION_STORAGE_KEY = "@dehealth/auth_session";
export const BOUND_WALLET_ADDRESS_METADATA_KEY = "bound_wallet_address";

const ZERO_ADDRESS_REGEX = /^0x0{40}$/i;
const GOOGLE_UNVERIFIED_MESSAGE =
  "Google sign-in was not verified. Complete Google authentication in the browser and try again.";

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export type AuthServiceMode = "live" | "local-fallback";

export interface Eip1193RequestArgs {
  readonly method: string;
  readonly params?: readonly unknown[];
}

export interface Eip1193Provider {
  readonly isMetaMask?: boolean;
  request(args: Eip1193RequestArgs): Promise<unknown>;
}

export interface ExternalWalletConnection {
  readonly address: string;
  readonly provider?: Eip1193Provider;
}

export interface MetaMaskAdapter {
  connect(): Promise<ExternalWalletConnection>;
  restoreSession?(expectedAddress: Address): Promise<ExternalWalletConnection | null>;
}

export interface WalletConnectAdapter {
  connect(
    projectId: string,
    onDisplayUri?: (uri: string) => void
  ): Promise<ExternalWalletConnection>;
  restoreSession?(
    projectId: string,
    expectedAddress: Address
  ): Promise<ExternalWalletConnection | null>;
  disconnect?(): Promise<void>;
}

export interface OAuthBrowserSessionResult {
  readonly type: string;
  readonly url?: string;
}

export interface OAuthBrowserAdapter {
  openAuthSessionAsync(
    url: string,
    redirectUrl?: string | null
  ): Promise<OAuthBrowserSessionResult>;
  maybeCompleteAuthSession?: () => unknown;
}

export interface UniversalProviderInitOptions {
  readonly projectId: string;
  readonly metadata: {
    readonly name: string;
    readonly description: string;
    readonly url: string;
    readonly icons: string[];
  };
}

export interface WalletConnectEventEmitterLike {
  readonly on?: (event: string, listener: (payload: unknown) => void) => void;
  readonly off?: (event: string, listener: (payload: unknown) => void) => void;
  readonly removeListener?: (
    event: string,
    listener: (payload: unknown) => void
  ) => void;
}

export type ExternalWalletRpcPhase =
  | "reconnecting-relay"
  | "sending-to-relay"
  | "relay-published"
  | "wallet-foregrounded";

export interface ExternalWalletRpcStatusEvent {
  readonly method: string;
  readonly phase: ExternalWalletRpcPhase;
  readonly relayConfirmed: boolean;
  readonly targetUrl?: string | null;
  readonly peerName?: string | null;
}

export type ExternalWalletRpcStatusListener = (
  event: ExternalWalletRpcStatusEvent
) => void;

export interface UniversalProviderLike {
  readonly session?: {
    readonly topic?: string;
    readonly expiry?: number;
    readonly peer?: {
      readonly metadata?: {
        readonly name?: string;
        readonly redirect?: {
          readonly native?: string;
          readonly universal?: string;
        };
      };
    };
    readonly namespaces?: Readonly<
      Record<
        string,
        | {
            readonly accounts?: readonly string[];
            readonly methods?: readonly string[];
            readonly chains?: readonly string[];
          }
        | undefined
      >
    >;
  };
  readonly client?: {
    readonly on?: (event: string, listener: (payload: unknown) => void) => void;
    readonly off?: (event: string, listener: (payload: unknown) => void) => void;
    readonly removeListener?: (
      event: string,
      listener: (payload: unknown) => void
    ) => void;
    readonly events?: WalletConnectEventEmitterLike;
    readonly core?: {
      readonly relayer?: {
        readonly connected?: boolean;
        readonly connecting?: boolean;
        readonly on?: (
          event: string,
          listener: (payload: unknown) => void
        ) => void;
        readonly off?: (
          event: string,
          listener: (payload: unknown) => void
        ) => void;
        readonly removeListener?: (
          event: string,
          listener: (payload: unknown) => void
        ) => void;
        readonly events?: WalletConnectEventEmitterLike;
        readonly restartTransport?: (relayUrl?: string) => Promise<void>;
        readonly transportOpen?: (relayUrl?: string) => Promise<void>;
      };
    };
  };
  on(event: string, listener: (payload: string) => void): void;
  off?(event: string, listener: (payload: string) => void): void;
  removeListener?(event: string, listener: (payload: string) => void): void;
  connect(params: {
    readonly optionalNamespaces: {
      readonly eip155: {
        readonly methods: string[];
        readonly chains: string[];
        readonly events: string[];
      };
    };
  }): Promise<unknown>;
  request(
    args: {
      readonly method: string;
      readonly params?: unknown[] | Record<string, unknown>;
    },
    chain?: string
  ): Promise<unknown>;
  setDefaultChain?(chain: string, rpcUrl?: string): void;
  enable?(): Promise<readonly string[]>;
  disconnect?(): Promise<void>;
  abortPairingAttempt?(): void;
}

export type UniversalProviderFactory = (
  options: UniversalProviderInitOptions
) => Promise<UniversalProviderLike>;

export type DeepLinkOpener = (url: string) => Promise<void>;
export type DeepLinkAvailabilityChecker = (url: string) => Promise<boolean>;

export interface AuthSignInResult {
  readonly session: AuthSessionMetadata;
  readonly wallet: Wallet | null;
  readonly signer: Signer | null;
  readonly walletAddress: Address;
  readonly mode: AuthServiceMode;
  readonly oauthUrl?: string | null;
  readonly boundWalletAddress?: Address | null;
  readonly hasWalletMismatch?: boolean;
}

export interface LocalSessionOptions {
  readonly keyStore?: SecureKeyStore;
  readonly storage?: AuthSessionStorage;
  readonly localDisplayLabel?: string;
  readonly nowMs?: number;
}

export interface GoogleSignInOptions {
  readonly keyStore?: SecureKeyStore;
  readonly storage?: AuthSessionStorage;
  readonly redirectTo?: string;
  readonly localGoogleHint?: string;
  readonly localDisplayLabel?: string;
  readonly verifyOAuthCallback?: () => Promise<void>;
  readonly browserAdapter?: OAuthBrowserAdapter | null;
  readonly dismissGraceMs?: number;
  readonly nowMs?: number;
}

export interface MetaMaskSignInOptions {
  readonly adapter?: MetaMaskAdapter;
  readonly projectId?: string;
  readonly storage?: AuthSessionStorage;
  readonly onDisplayUri?: (uri: string) => void;
  readonly platformOs?: string;
  readonly nowMs?: number;
}

export interface WalletConnectSignInOptions {
  readonly projectId?: string;
  readonly adapter?: WalletConnectAdapter;
  readonly storage?: AuthSessionStorage;
  readonly onDisplayUri?: (uri: string) => void;
  readonly platformOs?: string;
  readonly pairingTimeoutMs?: number;
  readonly nowMs?: number;
}

let customMetaMaskAdapter: MetaMaskAdapter | null | undefined = undefined;
let customWalletConnectAdapter: WalletConnectAdapter | null | undefined =
  undefined;
let customOAuthBrowserAdapter: OAuthBrowserAdapter | null | undefined = undefined;
let customUniversalProviderFactory: UniversalProviderFactory | null | undefined =
  undefined;
let customUniversalProviderModuleLoader:
  | (() => Promise<unknown>)
  | undefined = undefined;
let customDeepLinkOpener: DeepLinkOpener | undefined = undefined;
let customCanOpenUrl: DeepLinkAvailabilityChecker | undefined = undefined;
let customWalletForegroundDelayMs: number | undefined = undefined;
let customWalletRpcTimeoutMs: number | undefined = undefined;
let customPlatformOs: string | undefined = undefined;
let activeUniversalProvider: UniversalProviderLike | null = null;
let activeUniversalProviderProjectId: string | null = null;
let activeWalletConnectAbort: (() => void) | null = null;
const activeWalletRpcCancelCallbacks = new Set<(reason: Error) => void>();
const externalWalletRpcStatusListeners =
  new Set<ExternalWalletRpcStatusListener>();

/**
 * Subscribes to live WalletConnect / external wallet RPC delivery status
 * events (relay reconnect, relay publish confirmation, wallet foregrounding).
 * Returns an unsubscribe callback.
 */
export function subscribeExternalWalletRpcStatus(
  listener: ExternalWalletRpcStatusListener
): () => void {
  externalWalletRpcStatusListeners.add(listener);
  return () => {
    externalWalletRpcStatusListeners.delete(listener);
  };
}

function emitExternalWalletRpcStatus(
  event: ExternalWalletRpcStatusEvent
): void {
  for (const listener of Array.from(externalWalletRpcStatusListeners)) {
    try {
      listener(event);
    } catch {
      // Non-fatal: diagnostic UI listeners must never disrupt RPC dispatch
    }
  }
}

/**
 * Injects a custom MetaMask connection adapter for hermetic tests or native bridges.
 * Pass `null` to disable native WalletConnect fallback in unavailable-provider tests.
 */
export function setMetaMaskAdapterForTesting(
  adapter: MetaMaskAdapter | null | undefined
): void {
  customMetaMaskAdapter = adapter;
}

/**
 * Resets any injected MetaMask connection adapter back to default discovery.
 */
export function resetMetaMaskAdapterForTesting(): void {
  customMetaMaskAdapter = undefined;
}

/**
 * Injects a custom WalletConnect v2 adapter for hermetic tests or native bridges.
 * Pass `null` to simulate an unavailable WalletConnect v2 provider.
 */
export function setWalletConnectAdapterForTesting(
  adapter: WalletConnectAdapter | null | undefined
): void {
  customWalletConnectAdapter = adapter;
}

/**
 * Resets any injected WalletConnect v2 adapter back to default native UniversalProvider discovery.
 */
export function resetWalletConnectAdapterForTesting(): void {
  customWalletConnectAdapter = undefined;
  customWalletRpcTimeoutMs = undefined;
  activeUniversalProvider = null;
  activeUniversalProviderProjectId = null;
  activeWalletConnectAbort = null;
  activeWalletRpcCancelCallbacks.clear();
}

/**
 * Overrides the detected platform OS (`"web"`, `"ios"`, `"android"`, etc.) for tests.
 */
export function setPlatformOsForTesting(os: string | undefined): void {
  customPlatformOs = os;
}

/**
 * Restores default `react-native` `Platform.OS` detection.
 */
export function resetPlatformOsForTesting(): void {
  customPlatformOs = undefined;
}

/**
 * Cancels an in-flight WalletConnect v2 pairing attempt (e.g. when the user
 * closes the web QR modal). Safe to call when no pairing is active.
 */
export function cancelActiveWalletConnectPairing(): void {
  if (activeWalletConnectAbort) {
    const abort = activeWalletConnectAbort;
    activeWalletConnectAbort = null;
    abort();
  }
}

/**
 * Injects a custom Expo WebBrowser adapter for deterministic OAuth browser redirect tests.
 */
export function setOAuthBrowserAdapterForTesting(
  adapter: OAuthBrowserAdapter | null | undefined
): void {
  customOAuthBrowserAdapter = adapter;
}

/**
 * Restores dynamic `expo-web-browser` resolution for OAuth browser sessions.
 */
export function resetOAuthBrowserAdapterForTesting(): void {
  customOAuthBrowserAdapter = undefined;
  pendingGoogleOAuthAttempt = false;
  activeGoogleSignInCalls = 0;
  oauthCallbackGeneration = 0;
  oauthCallbackActivityWaiters.clear();
  inFlightOAuthExchanges.clear();
  completedOAuthExchanges.clear();
}

/**
 * Injects a custom `@walletconnect/universal-provider` initializer for tests.
 */
export function setUniversalProviderFactoryForTesting(
  factory: UniversalProviderFactory | null | undefined
): void {
  customUniversalProviderFactory = factory;
  activeUniversalProvider = null;
  activeUniversalProviderProjectId = null;
}

/**
 * Restores dynamic `@walletconnect/universal-provider` initialization.
 */
export function resetUniversalProviderFactoryForTesting(): void {
  customUniversalProviderFactory = undefined;
  activeUniversalProvider = null;
  activeUniversalProviderProjectId = null;
}

/**
 * Injects a custom module loader for `@walletconnect/universal-provider` tests.
 */
export function setUniversalProviderModuleLoaderForTesting(
  loader: (() => Promise<unknown>) | undefined
): void {
  customUniversalProviderModuleLoader = loader;
}

/**
 * Restores default `@walletconnect/universal-provider` module resolution.
 */
export function resetUniversalProviderModuleLoaderForTesting(): void {
  customUniversalProviderModuleLoader = undefined;
}

/**
 * Injects a custom URL opener (replaces `Linking.openURL`) for deterministic deep-link tests.
 */
export function setDeepLinkOpenerForTesting(
  opener: DeepLinkOpener | undefined
): void {
  customDeepLinkOpener = opener;
}

/**
 * Injects a custom URL availability checker (replaces `Linking.canOpenURL`) for tests.
 */
export function setCanOpenUrlForTesting(
  checker: DeepLinkAvailabilityChecker | undefined
): void {
  customCanOpenUrl = checker;
}

/**
 * Restores default `react-native` `Linking.openURL` and `Linking.canOpenURL` dispatch.
 */
export function resetDeepLinkOpenerForTesting(): void {
  customDeepLinkOpener = undefined;
  customCanOpenUrl = undefined;
  customWalletForegroundDelayMs = undefined;
  customWalletRpcTimeoutMs = undefined;
  activeWalletRpcCancelCallbacks.clear();
}

/**
 * Overrides the delay before foregrounding an external wallet app on interactive RPCs in tests.
 */
export function setWalletForegroundDelayMsForTesting(
  delayMs: number | undefined
): void {
  customWalletForegroundDelayMs = delayMs;
}

/**
 * Restores the default wallet RPC foregrounding delay.
 */
export function resetWalletForegroundDelayMsForTesting(): void {
  customWalletForegroundDelayMs = undefined;
}

export const DEFAULT_WALLET_RPC_APPROVAL_TIMEOUT_MS = 90_000;
const DEFAULT_RELAY_RECONNECT_TIMEOUT_MS = 10_000;

/**
 * Overrides the bounded wallet approval timeout for external EIP-1193 signing/tx RPCs in tests.
 */
export function setWalletRpcTimeoutMsForTesting(
  timeoutMs: number | undefined
): void {
  customWalletRpcTimeoutMs = timeoutMs;
}

/**
 * Restores the default bounded external wallet approval timeout (90s).
 */
export function resetWalletRpcTimeoutMsForTesting(): void {
  customWalletRpcTimeoutMs = undefined;
}

/**
 * Cancels any pending external wallet signing or transaction approval wait,
 * immediately releasing UI loading locks and clearing pending timers.
 */
export function cancelActiveExternalWalletRpc(reason?: string): void {
  const cancelError = new AuthError(
    reason && reason.trim().length > 0
      ? reason.trim()
      : "External wallet approval was cancelled. Retry signing or reconnect WalletConnect if your wallet did not prompt."
  );
  for (const cancel of Array.from(activeWalletRpcCancelCallbacks)) {
    activeWalletRpcCancelCallbacks.delete(cancel);
    cancel(cancelError);
  }
}

/**
 * Resolves the configured WalletConnect v2 Project ID from
 * `EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID`, returning `null` if blank or unset.
 */
export function getWalletConnectProjectId(): string | null {
  const raw =
    typeof process !== "undefined"
      ? process.env?.EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim()
      : undefined;
  return raw && raw.length > 0 ? raw : null;
}

/**
 * Formats an EVM address into a compact display label (e.g. `0x1234…abcd`).
 * Returns the trimmed input unchanged when shorter than 10 characters.
 */
export function formatShortAddress(address: string): string {
  const trimmed = typeof address === "string" ? address.trim() : "";
  if (trimmed.length < 10) {
    return trimmed;
  }
  return `${trimmed.slice(0, 6)}\u2026${trimmed.slice(-4)}`;
}

function toAuthErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  if (typeof err === "string" && err.trim().length > 0) {
    return err.trim();
  }
  if (
    typeof err === "object" &&
    err !== null &&
    !Array.isArray(err) &&
    "message" in err &&
    typeof (err as { readonly message?: unknown }).message === "string"
  ) {
    const msg = (err as { readonly message: string }).message.trim();
    if (msg.length > 0) {
      return msg;
    }
  }
  return fallback;
}

function extractStringProperty(obj: unknown, key: string): string | null {
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
    return null;
  }
  const record = obj as Record<string, unknown>;
  const value = record[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateNonZeroEvmAddress(
  rawAddress: unknown,
  errorMessage: string
): Address {
  const candidate = typeof rawAddress === "string" ? rawAddress.trim() : rawAddress;
  const parsed = AddressSchema.safeParse(candidate);
  if (!parsed.success || ZERO_ADDRESS_REGEX.test(parsed.data)) {
    throw new AuthError(errorMessage);
  }
  return parsed.data;
}

function isEip1193Provider(candidate: unknown): candidate is Eip1193Provider {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  const record = candidate as { readonly request?: unknown };
  return typeof record.request === "function";
}

function resolveGlobalEthereumProvider(): Eip1193Provider | null {
  const globalObj = globalThis as {
    readonly ethereum?: unknown;
    readonly window?: { readonly ethereum?: unknown };
  };
  if (isEip1193Provider(globalObj.ethereum)) {
    return globalObj.ethereum;
  }
  if (isEip1193Provider(globalObj.window?.ethereum)) {
    return globalObj.window.ethereum;
  }
  return null;
}

function resolveEffectiveWalletRpcTimeoutMs(explicitMs?: number): number {
  const candidate =
    explicitMs ??
    customWalletRpcTimeoutMs ??
    DEFAULT_WALLET_RPC_APPROVAL_TIMEOUT_MS;
  return Number.isFinite(candidate) && candidate > 0
    ? candidate
    : DEFAULT_WALLET_RPC_APPROVAL_TIMEOUT_MS;
}

function runBoundedWalletRpc<T>(
  operation: () => Promise<T>,
  options: {
    readonly timeoutMs?: number;
    readonly timeoutMessage: string;
  }
): Promise<T> {
  const timeoutMs = resolveEffectiveWalletRpcTimeoutMs(options.timeoutMs);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      activeWalletRpcCancelCallbacks.delete(onCancel);
    };

    const finishResolve = (value: T): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(value);
    };

    const finishReject = (err: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(err);
    };

    const onCancel = (reason: Error): void => {
      finishReject(reason);
    };

    activeWalletRpcCancelCallbacks.add(onCancel);
    timer = setTimeout(() => {
      finishReject(new AuthError(options.timeoutMessage));
    }, timeoutMs);

    let opPromise: Promise<T>;
    try {
      opPromise = operation();
    } catch (syncErr: unknown) {
      finishReject(syncErr);
      return;
    }

    opPromise.then(finishResolve, finishReject);
  });
}

function isRpcMethodNotFoundError(err: unknown): boolean {
  const inspect = (value: unknown, depth: number): boolean => {
    if (value === null || value === undefined || depth > 5) {
      return false;
    }
    if (typeof value === "string") {
      return (
        value.includes("-32601") ||
        /method\s+not\s+found|method\s+is\s+not\s+supported|unsupported\s+method/i.test(
          value
        )
      );
    }
    if (typeof value !== "object") {
      return false;
    }
    const record = value as Record<string, unknown>;
    if (record.code === -32601 || record.code === "-32601") {
      return true;
    }
    if (
      typeof record.message === "string" &&
      inspect(record.message, depth + 1)
    ) {
      return true;
    }
    for (const nestedKey of ["error", "cause", "data"] as const) {
      if (nestedKey in record && inspect(record[nestedKey], depth + 1)) {
        return true;
      }
    }
    return false;
  };

  return inspect(err, 0);
}

function normalizeEip712PayloadJson(
  domain: TypedDataDomain,
  mutableTypes: Record<string, Array<TypedDataField>>,
  value: Record<string, unknown>
): string {
  const rawPayload: unknown = TypedDataEncoder.getPayload(
    domain,
    mutableTypes,
    value
  );

  // Normalize ethers v6 hex-string domain.chainId (e.g. "0x66eee") to a JSON
  // decimal integer (421614) so strict mobile WalletConnect v2 wallets
  // (Bitget, MetaMask Mobile, Trust) match domain.chainId against activeChainId.
  let normalizedPayload: unknown = rawPayload;
  if (
    typeof rawPayload === "object" &&
    rawPayload !== null &&
    !Array.isArray(rawPayload) &&
    "domain" in rawPayload
  ) {
    const payloadRecord = rawPayload as Record<string, unknown>;
    const rawDomain = payloadRecord.domain;
    if (
      typeof rawDomain === "object" &&
      rawDomain !== null &&
      !Array.isArray(rawDomain) &&
      "chainId" in rawDomain
    ) {
      const domainRecord = rawDomain as Record<string, unknown>;
      const rawChainId = domainRecord.chainId;
      if (
        typeof rawChainId === "string" &&
        /^0x[0-9a-fA-F]+$/i.test(rawChainId.trim())
      ) {
        const parsedBigInt = BigInt(rawChainId.trim());
        const normalizedChainId =
          parsedBigInt <= BigInt(Number.MAX_SAFE_INTEGER)
            ? Number(parsedBigInt)
            : parsedBigInt.toString();
        normalizedPayload = {
          ...payloadRecord,
          domain: {
            ...domainRecord,
            chainId: normalizedChainId
          }
        };
      }
    }
  }

  return (
    JSON.stringify(normalizedPayload, (_key: string, item: unknown): unknown =>
      typeof item === "bigint" ? item.toString() : item
    ) ?? "{}"
  );
}

class Eip1193TypedDataSigner extends AbstractSigner {
  private readonly walletAddress: Address;
  private readonly eip1193Provider: Eip1193Provider;

  constructor(
    walletAddress: Address,
    eip1193Provider: Eip1193Provider,
    ethersProvider: null | Provider = null
  ) {
    super(ethersProvider);
    this.walletAddress = walletAddress;
    this.eip1193Provider = eip1193Provider;
  }

  async getAddress(): Promise<string> {
    return this.walletAddress;
  }

  connect(provider: null | Provider): Signer {
    return new Eip1193TypedDataSigner(
      this.walletAddress,
      this.eip1193Provider,
      provider
    );
  }

  async signTransaction(_tx: TransactionRequest): Promise<string> {
    throw new AuthError(
      "External EIP-1193 wallets do not support raw offline signTransaction."
    );
  }

  override async sendTransaction(
    tx: TransactionRequest
  ): Promise<TransactionResponse> {
    const resolvedTo =
      typeof tx.to === "string"
        ? tx.to
        : tx.to !== undefined && tx.to !== null
          ? await resolveAddress(tx.to, this.provider)
          : undefined;
    const txData =
      typeof tx.data === "string" && tx.data.trim().length > 0
        ? tx.data.trim()
        : undefined;

    const rpcTxParams: Record<string, string> = {
      from: this.walletAddress
    };
    if (resolvedTo) {
      rpcTxParams.to = resolvedTo;
    }
    if (txData) {
      rpcTxParams.data = txData;
    }
    if (tx.value !== undefined && tx.value !== null) {
      rpcTxParams.value = toQuantity(tx.value);
    }
    if (tx.gasLimit !== undefined && tx.gasLimit !== null) {
      rpcTxParams.gas = toQuantity(tx.gasLimit);
    }
    if (tx.gasPrice !== undefined && tx.gasPrice !== null) {
      rpcTxParams.gasPrice = toQuantity(tx.gasPrice);
    }
    if (tx.maxFeePerGas !== undefined && tx.maxFeePerGas !== null) {
      rpcTxParams.maxFeePerGas = toQuantity(tx.maxFeePerGas);
    }
    if (
      tx.maxPriorityFeePerGas !== undefined &&
      tx.maxPriorityFeePerGas !== null
    ) {
      rpcTxParams.maxPriorityFeePerGas = toQuantity(tx.maxPriorityFeePerGas);
    }
    if (tx.nonce !== undefined && tx.nonce !== null) {
      rpcTxParams.nonce = toQuantity(tx.nonce);
    }
    if (tx.chainId !== undefined && tx.chainId !== null) {
      rpcTxParams.chainId = toQuantity(tx.chainId);
    }

    let rawHash: unknown;
    try {
      rawHash = await runBoundedWalletRpc(
        () =>
          this.eip1193Provider.request({
            method: "eth_sendTransaction",
            params: [rpcTxParams]
          }),
        {
          timeoutMessage:
            "External wallet transaction approval timed out. Open your wallet app to approve, or sign out and reconnect WalletConnect if the session is stale."
        }
      );
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      throw new AuthError(
        toAuthErrorMessage(
          err,
          "External wallet transaction submission was rejected."
        )
      );
    }

    if (
      typeof rawHash !== "string" ||
      !/^0x[0-9a-fA-F]{64}$/.test(rawHash.trim())
    ) {
      throw new AuthError(
        "External wallet did not return a valid transaction hash."
      );
    }
    const txHash = rawHash.trim();

    const attachedProvider = this.provider;
    const responseProvider =
      attachedProvider ??
      ({
        waitForTransaction: async () => null
      } as unknown as Provider);

    const response = new TransactionResponse(
      {
        hash: txHash,
        blockNumber: null,
        blockHash: null,
        index: 0,
        type: tx.type ?? 2,
        to: resolvedTo ?? null,
        from: this.walletAddress,
        nonce: typeof tx.nonce === "number" ? tx.nonce : 0,
        gasLimit: tx.gasLimit != null ? BigInt(tx.gasLimit) : 0n,
        gasPrice: tx.gasPrice != null ? BigInt(tx.gasPrice) : 0n,
        maxPriorityFeePerGas:
          tx.maxPriorityFeePerGas != null
            ? BigInt(tx.maxPriorityFeePerGas)
            : null,
        maxFeePerGas:
          tx.maxFeePerGas != null ? BigInt(tx.maxFeePerGas) : null,
        maxFeePerBlobGas: null,
        data: txData ?? "0x",
        value: tx.value != null ? BigInt(tx.value) : 0n,
        chainId: tx.chainId != null ? BigInt(tx.chainId) : 421614n,
        signature: Signature.from({
          r: `0x${"00".repeat(32)}`,
          s: `0x${"00".repeat(32)}`,
          v: 27
        }),
        accessList: null,
        authorizationList: null
      },
      responseProvider
    );

    if (attachedProvider) {
      response.wait = async (confirms?: number, timeout?: number) => {
        const boundedTimeout =
          typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0
            ? timeout
            : 45_000;
        if (typeof attachedProvider.waitForTransaction === "function") {
          const receipt = await attachedProvider.waitForTransaction(
            txHash,
            confirms ?? 1,
            boundedTimeout
          );
          if (
            !receipt &&
            typeof attachedProvider.getTransactionReceipt === "function"
          ) {
            return await attachedProvider.getTransactionReceipt(txHash);
          }
          return receipt;
        }
        if (typeof attachedProvider.getTransactionReceipt === "function") {
          return await attachedProvider.getTransactionReceipt(txHash);
        }
        return null;
      };
    } else {
      response.wait = async () => null;
    }

    return response;
  }

  async signMessage(message: string | Uint8Array): Promise<string> {
    const encoded = hexlify(
      typeof message === "string" ? toUtf8Bytes(message) : message
    );
    let signature: unknown;
    try {
      signature = await runBoundedWalletRpc(
        () =>
          this.eip1193Provider.request({
            method: "personal_sign",
            params: [encoded, this.walletAddress]
          }),
        {
          timeoutMessage:
            "External wallet message signature timed out. Open your wallet app to approve, or reconnect WalletConnect if the session is stale."
        }
      );
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      throw new AuthError(
        toAuthErrorMessage(
          err,
          "External wallet message signature was rejected."
        )
      );
    }

    if (typeof signature !== "string" || signature.trim().length === 0) {
      throw new AuthError(
        "External wallet did not return a valid message signature."
      );
    }
    return signature.trim();
  }

  async signTypedData(
    domain: TypedDataDomain,
    types: Record<string, Array<TypedDataField>>,
    value: Record<string, unknown>
  ): Promise<string> {
    const mutableTypes: Record<string, Array<TypedDataField>> = {};
    for (const [typeName, fields] of Object.entries(types)) {
      mutableTypes[typeName] = fields.map((field) => ({
        name: field.name,
        type: field.type
      }));
    }

    const payloadJson = normalizeEip712PayloadJson(domain, mutableTypes, value);
    const timeoutMessage =
      "External wallet EIP-712 signature timed out. Open your wallet app to approve, or sign out and reconnect WalletConnect if the session is stale.";

    let signature: unknown;
    try {
      try {
        signature = await runBoundedWalletRpc(
          () =>
            this.eip1193Provider.request({
              method: "eth_signTypedData_v4",
              params: [this.walletAddress, payloadJson]
            }),
          { timeoutMessage }
        );
      } catch (primaryErr) {
        if (!isRpcMethodNotFoundError(primaryErr)) {
          throw primaryErr;
        }
        signature = await runBoundedWalletRpc(
          () =>
            this.eip1193Provider.request({
              method: "eth_signTypedData",
              params: [this.walletAddress, payloadJson]
            }),
          { timeoutMessage }
        );
      }
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      throw new AuthError(
        toAuthErrorMessage(
          err,
          "External wallet EIP-712 typed data signature was rejected."
        )
      );
    }

    if (typeof signature !== "string" || signature.trim().length === 0) {
      throw new AuthError(
        "External wallet did not return a valid EIP-712 signature."
      );
    }
    return signature.trim();
  }
}

/**
 * Returns true when `signer` is an external EIP-1193 signer (WalletConnect / MetaMask).
 */
export function isExternalEip1193Signer(
  signer: Signer | null | undefined
): boolean {
  return signer instanceof Eip1193TypedDataSigner;
}

/**
 * Wraps an EIP-1193 wallet provider into an ethers v6 `Signer` that dispatches
 * EIP-712 typed data signing via `eth_signTypedData_v4`.
 */
export function createEip1193Signer(
  address: Address,
  provider: Eip1193Provider
): Signer {
  const validatedAddress = validateNonZeroEvmAddress(
    address,
    "External wallet did not provide a valid EVM wallet address."
  );
  return new Eip1193TypedDataSigner(validatedAddress, provider);
}

/**
 * AuthSessionStorage provides encrypted, schema-validated, zero-biometric
 * persistence for active session metadata using the device vault secret.
 */
export class AuthSessionStorage {
  private readonly adapter: EncryptedStorageAdapter;

  constructor(
    adapterOrPassphrase: EncryptedStorageAdapter | string,
    backend?: KeyValueStorageBackend
  ) {
    if (adapterOrPassphrase instanceof EncryptedStorageAdapter) {
      this.adapter = adapterOrPassphrase;
    } else if (typeof adapterOrPassphrase === "string") {
      this.adapter = new EncryptedStorageAdapter(adapterOrPassphrase, backend);
    } else {
      throw new VaultKeyUnavailableError(
        "AuthSessionStorage requires a provisioned vault secret."
      );
    }
  }

  getAdapter(): EncryptedStorageAdapter {
    return this.adapter;
  }

  /**
   * Retrieves the persisted AuthSessionMetadata. Returns `null` when absent or
   * when payload fails Zod schema validation; MAC tampering errors propagate.
   */
  async getPersistedAuthSession(): Promise<AuthSessionMetadata | null> {
    const raw = await this.adapter.getEncryptedItem<unknown>(
      AUTH_SESSION_STORAGE_KEY
    );
    if (raw === null || raw === undefined) {
      return null;
    }
    const parsed = AuthSessionMetadataSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }

  /**
   * Enforces zero raw biometric leakage and Zod schema validation before
   * encrypting and persisting AuthSessionMetadata on-device.
   */
  async savePersistedAuthSession(
    session: AuthSessionMetadata
  ): Promise<AuthSessionMetadata> {
    assertZeroRawBiometrics(session);
    const validated = AuthSessionMetadataSchema.parse(session);
    await this.adapter.setEncryptedItem(AUTH_SESSION_STORAGE_KEY, validated);
    return validated;
  }

  /**
   * Removes the encrypted auth session key without affecting wallet or biometric data.
   */
  async clearPersistedAuthSession(): Promise<void> {
    await this.adapter.removeEncryptedItem(AUTH_SESSION_STORAGE_KEY);
  }
}

let defaultAuthStorage: AuthSessionStorage | null = null;
let authInitPromise: Promise<AuthSessionStorage> | null = null;

/**
 * Initializes the process-wide AuthSessionStorage using the device's vault secret.
 */
export function initializeAuthSessionStorage(
  keyStore?: SecureKeyStore,
  backend?: KeyValueStorageBackend
): Promise<AuthSessionStorage> {
  if (defaultAuthStorage) {
    return Promise.resolve(defaultAuthStorage);
  }
  if (authInitPromise) {
    return authInitPromise;
  }

  let pending!: Promise<AuthSessionStorage>;
  pending = (async (): Promise<AuthSessionStorage> => {
    const store = keyStore ?? (await createPlatformKeyStore());
    const secret = await provisionVaultSecret(store);
    const storage = new AuthSessionStorage(secret, backend);
    if (authInitPromise === pending) {
      defaultAuthStorage = storage;
    }
    return storage;
  })();

  authInitPromise = pending;
  pending.catch(() => {
    if (authInitPromise === pending) {
      authInitPromise = null;
    }
  });
  return pending;
}

export function getAuthSessionStorage(): AuthSessionStorage {
  if (!defaultAuthStorage) {
    throw new VaultKeyUnavailableError(
      "AuthSessionStorage is not initialized; call initializeAuthSessionStorage() first."
    );
  }
  return defaultAuthStorage;
}

export function setAuthSessionStorage(storage: AuthSessionStorage): void {
  defaultAuthStorage = storage;
  authInitPromise = null;
}

export function resetAuthSessionStorage(): void {
  defaultAuthStorage = null;
  authInitPromise = null;
  pendingGoogleOAuthAttempt = false;
  activeGoogleSignInCalls = 0;
  oauthCallbackGeneration = 0;
  oauthCallbackActivityWaiters.clear();
  inFlightOAuthExchanges.clear();
  completedOAuthExchanges.clear();
}

async function resolveAuthStorage(
  storage?: AuthSessionStorage,
  keyStore?: SecureKeyStore
): Promise<AuthSessionStorage> {
  if (storage) {
    return storage;
  }
  return defaultAuthStorage ?? initializeAuthSessionStorage(keyStore);
}

export async function getPersistedAuthSession(
  storage?: AuthSessionStorage
): Promise<AuthSessionMetadata | null> {
  return (await resolveAuthStorage(storage)).getPersistedAuthSession();
}

export async function savePersistedAuthSession(
  session: AuthSessionMetadata,
  storage?: AuthSessionStorage
): Promise<AuthSessionMetadata> {
  return (await resolveAuthStorage(storage)).savePersistedAuthSession(session);
}

export async function clearPersistedAuthSession(
  storage?: AuthSessionStorage
): Promise<void> {
  return (await resolveAuthStorage(storage)).clearPersistedAuthSession();
}

/**
 * Removes the raw auth session storage key from the underlying backend without
 * requiring a valid vault key (used during vault reset recovery).
 */
export async function purgeAuthSessionStorageKey(
  backend?: KeyValueStorageBackend
): Promise<void> {
  const targetBackend =
    backend ?? (AsyncStorage as unknown as KeyValueStorageBackend);
  await targetBackend.removeItem(AUTH_SESSION_STORAGE_KEY);
  resetAuthSessionStorage();
}

/**
 * Starts or resumes an on-device sovereign local session using the encrypted
 * embedded wallet without cloud identity claims.
 */
export async function startLocalSession(
  options?: LocalSessionOptions
): Promise<AuthSignInResult> {
  const wallet = await getOrCreatePersistentWallet(
    options?.keyStore,
    DEFAULT_LOCAL_WALLET_ACCOUNT_ID
  );
  const walletAddress = wallet.address as Address;
  const trimmedLabel = options?.localDisplayLabel?.trim();
  const displayLabel = (
    trimmedLabel && trimmedLabel.length > 0
      ? trimmedLabel
      : `Local Session (${formatShortAddress(walletAddress)})`
  ).slice(0, 128);

  const sessionPayload: AuthSessionMetadata = {
    authMethod: "local",
    accountId: `local:${walletAddress.toLowerCase()}`,
    displayLabel,
    walletAddress,
    signedInAtMs: options?.nowMs ?? Date.now()
  };

  const targetStorage = await resolveAuthStorage(
    options?.storage,
    options?.keyStore
  );
  const session = await savePersistedAuthSession(sessionPayload, targetStorage);
  return {
    session,
    wallet,
    signer: wallet,
    walletAddress,
    mode: "local-fallback",
    oauthUrl: null,
    boundWalletAddress: walletAddress,
    hasWalletMismatch: false
  };
}

const DEFAULT_OAUTH_REDIRECT_URI = "dehealth://auth-callback";
const DEFAULT_OAUTH_DISMISS_GRACE_MS = 1_500;
const ARBITRUM_SEPOLIA_CAIP2 = "eip155:421614";
const BOOT_RESTORE_TIMEOUT_MS = 2_500;
const DEHEALTH_WALLETCONNECT_METADATA = {
  name: "DeHealth Protocol",
  description: "Zero-Egress Biometric Sovereignty & Arbitrum Sepolia Habit Proofs",
  url: "https://dehealth.app",
  icons: [] as string[]
};

function isReactNativeRuntime(): boolean {
  return (
    typeof navigator !== "undefined" && navigator.product === "ReactNative"
  );
}

function isOAuthBrowserAdapterLike(
  candidate: unknown
): candidate is OAuthBrowserAdapter {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  const record = candidate as { readonly openAuthSessionAsync?: unknown };
  return typeof record.openAuthSessionAsync === "function";
}

function unwrapDefaultExport(candidate: unknown): unknown {
  if (
    typeof candidate === "object" &&
    candidate !== null &&
    "default" in candidate &&
    (candidate as { readonly default?: unknown }).default !== undefined
  ) {
    return (candidate as { readonly default: unknown }).default;
  }
  return candidate;
}

async function resolveOAuthBrowserAdapter(
  explicitAdapter?: OAuthBrowserAdapter | null
): Promise<OAuthBrowserAdapter | null> {
  if (explicitAdapter !== undefined) {
    return explicitAdapter;
  }
  if (customOAuthBrowserAdapter !== undefined) {
    return customOAuthBrowserAdapter;
  }
  if (typeof require === "function") {
    try {
      const cjsMod = unwrapDefaultExport(require("expo-web-browser"));
      return isOAuthBrowserAdapterLike(cjsMod) ? cjsMod : null;
    } catch {
      return null;
    }
  }
  try {
    const mod = unwrapDefaultExport(await import("expo-web-browser"));
    return isOAuthBrowserAdapterLike(mod) ? mod : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the platform OAuth redirect URI using `expo-auth-session` with custom
 * scheme `"dehealth"`, normalizing standalone/dev builds to `dehealth://auth-callback`
 * and Expo Go URLs without trailing slash mismatches.
 */
export async function resolveGoogleOAuthRedirectUri(): Promise<string> {
  interface AuthSessionModuleShape {
    readonly makeRedirectUri?: (options?: {
      readonly scheme?: string;
      readonly path?: string;
      readonly native?: string;
    }) => string;
  }

  let authSessionMod: AuthSessionModuleShape | null = null;
  if (typeof require === "function") {
    try {
      authSessionMod = unwrapDefaultExport(
        require("expo-auth-session")
      ) as AuthSessionModuleShape;
    } catch {
      authSessionMod = null;
    }
  } else {
    try {
      authSessionMod = unwrapDefaultExport(
        await import("expo-auth-session")
      ) as AuthSessionModuleShape;
    } catch {
      authSessionMod = null;
    }
  }

  try {
    if (authSessionMod && typeof authSessionMod.makeRedirectUri === "function") {
      const uri = authSessionMod.makeRedirectUri({
        scheme: "dehealth",
        path: "auth-callback",
        native: DEFAULT_OAUTH_REDIRECT_URI
      });
      if (typeof uri === "string" && uri.trim().length > 0) {
        const trimmed = uri.trim().replace(/\/+$/, "");
        if (trimmed.startsWith("dehealth:///")) {
          return `dehealth://${trimmed.slice("dehealth:///".length)}`;
        }
        return trimmed;
      }
    }
  } catch {
    // Fallback cleanly in Node / headless test environments
  }
  return DEFAULT_OAUTH_REDIRECT_URI;
}

interface ParsedOAuthCallbackParams {
  readonly code: string | null;
  readonly accessToken: string | null;
  readonly refreshToken: string | null;
  readonly error: string | null;
  readonly errorDescription: string | null;
}

function parseOAuthCallbackParams(
  callbackUrl: string
): ParsedOAuthCallbackParams {
  const empty: ParsedOAuthCallbackParams = {
    code: null,
    accessToken: null,
    refreshToken: null,
    error: null,
    errorDescription: null
  };
  if (typeof callbackUrl !== "string" || callbackUrl.trim().length === 0) {
    return empty;
  }

  const trimmed = callbackUrl.trim();
  const hashIndex = trimmed.indexOf("#");
  const beforeHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const rawHash = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) : "";
  const queryIndex = beforeHash.indexOf("?");
  const rawQuery = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : "";

  const queryParams = new URLSearchParams(rawQuery);
  const hashParams = new URLSearchParams(rawHash);
  const readParam = (name: string): string | null => {
    const val = queryParams.get(name) ?? hashParams.get(name);
    if (val === null) {
      return null;
    }
    const clean = val.trim();
    return clean.length > 0 ? clean : null;
  };

  return {
    code: readParam("code"),
    accessToken: readParam("access_token"),
    refreshToken: readParam("refresh_token"),
    error: readParam("error"),
    errorDescription: readParam("error_description")
  };
}

const inFlightOAuthExchanges = new Map<string, Promise<boolean>>();
const completedOAuthExchanges = new Set<string>();
const oauthCallbackActivityWaiters = new Set<() => void>();
let oauthCallbackGeneration = 0;
let pendingGoogleOAuthAttempt = false;
let activeGoogleSignInCalls = 0;

function notifyOAuthCallbackActivity(): void {
  for (const notify of Array.from(oauthCallbackActivityWaiters)) {
    notify();
  }
}

/**
 * Returns true while a user-initiated Google OAuth flow is awaiting redirect
 * verification, preventing unsolicited `dehealth://auth-callback` deep links.
 */
export function hasPendingGoogleOAuthAttempt(): boolean {
  return pendingGoogleOAuthAttempt;
}

/**
 * Arms or clears the pending Google OAuth attempt flag for deterministic tests.
 */
export function setPendingGoogleOAuthAttemptForTesting(
  pending: boolean
): void {
  pendingGoogleOAuthAttempt = pending;
}

function isAuthCallbackRedirectUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase();
  return (
    normalized.startsWith("dehealth://auth-callback") ||
    normalized.includes("/auth-callback")
  );
}

/**
 * Extracts Supabase PKCE authorization `code` from a redirect callback URL and
 * exchanges it via `client.auth.exchangeCodeForSession`. Rejects unsolicited
 * OAuth callbacks when `hasPendingGoogleOAuthAttempt()` is false and rejects raw
 * implicit URL tokens (`access_token` / `refresh_token`) in favor of strict PKCE.
 */
export async function completeOAuthRedirectCallback(
  callbackUrl: string,
  supabaseClient?: ReturnType<typeof getSupabaseClient>
): Promise<boolean> {
  const params = parseOAuthCallbackParams(callbackUrl);
  const hasOAuthCredentialOrError = Boolean(
    params.code ||
      params.accessToken ||
      params.error ||
      params.errorDescription
  );

  // The OS can deliver a redirect through the link listener after the active
  // sign-in already consumed it (for example Android Custom Tabs). Treat a
  // repeat of a completed authorization code as a quiet no-op. Anything else
  // that arrives with no sign-in pending is still rejected below.
  if (
    !pendingGoogleOAuthAttempt &&
    params.code &&
    !params.accessToken &&
    !params.error &&
    !params.errorDescription &&
    completedOAuthExchanges.has(`code:${params.code}`)
  ) {
    return false;
  }

  if (
    !pendingGoogleOAuthAttempt &&
    (hasOAuthCredentialOrError || isAuthCallbackRedirectUrl(callbackUrl))
  ) {
    throw new AuthError(
      "Unsolicited Google OAuth callback rejected: no sign-in flow is active."
    );
  }

  if (params.errorDescription || params.error) {
    throw new AuthError(
      params.errorDescription ?? params.error ?? "Google sign-in failed."
    );
  }

  if (params.accessToken && !params.code) {
    throw new AuthError(
      "Google sign-in requires a PKCE authorization code; implicit URL tokens are rejected."
    );
  }

  if (!params.code) {
    return false;
  }

  const client =
    supabaseClient !== undefined ? supabaseClient : getSupabaseClient();
  if (!client) {
    return false;
  }

  const dedupKey = `code:${params.code}`;
  if (completedOAuthExchanges.has(dedupKey)) {
    return true;
  }
  const existingFlight = inFlightOAuthExchanges.get(dedupKey);
  if (existingFlight) {
    return existingFlight;
  }

  const runExchange = (async (): Promise<boolean> => {
    if (typeof client.auth?.exchangeCodeForSession !== "function") {
      throw new AuthError(GOOGLE_UNVERIFIED_MESSAGE);
    }
    const exchangeResult = await client.auth.exchangeCodeForSession(
      params.code!
    );
    if (exchangeResult?.error) {
      throw new AuthError(
        exchangeResult.error.message || "Google OAuth code exchange failed."
      );
    }
    completedOAuthExchanges.add(dedupKey);
    oauthCallbackGeneration += 1;
    notifyOAuthCallbackActivity();
    return true;
  })();

  inFlightOAuthExchanges.set(dedupKey, runExchange);
  try {
    return await runExchange;
  } finally {
    inFlightOAuthExchanges.delete(dedupKey);
    notifyOAuthCallbackActivity();
  }
}

async function waitForOAuthDismissRecovery(
  client: NonNullable<ReturnType<typeof getSupabaseClient>>,
  baselineCallbackGeneration: number,
  graceMs: number
): Promise<boolean> {
  const awaitInFlight = async (): Promise<void> => {
    if (inFlightOAuthExchanges.size === 0) {
      return;
    }
    const settled = await Promise.allSettled(
      Array.from(inFlightOAuthExchanges.values())
    );
    for (const item of settled) {
      if (item.status === "rejected") {
        throw item.reason;
      }
    }
  };

  await awaitInFlight();
  if (oauthCallbackGeneration > baselineCallbackGeneration) {
    return true;
  }

  if (graceMs > 0) {
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        oauthCallbackActivityWaiters.delete(onActivity);
        resolve();
      };
      const onActivity = (): void => {
        finish();
      };
      oauthCallbackActivityWaiters.add(onActivity);
      const timer = setTimeout(finish, graceMs);
    });
  }

  await awaitInFlight();
  if (oauthCallbackGeneration > baselineCallbackGeneration) {
    return true;
  }

  if (typeof client.auth?.getUser === "function") {
    try {
      const userCheck = await client.auth.getUser();
      if (
        !userCheck?.error &&
        userCheck?.data?.user &&
        typeof userCheck.data.user.id === "string" &&
        userCheck.data.user.id.trim().length > 0
      ) {
        return true;
      }
    } catch {
      // No verified user yet; caller will treat as cancelled
    }
  }
  return false;
}

function parseBoundWalletAddressFromMetadata(
  metadata: unknown
): Address | null {
  const raw = extractStringProperty(metadata, BOUND_WALLET_ADDRESS_METADATA_KEY);
  if (!raw) {
    return null;
  }
  const parsed = AddressSchema.safeParse(raw);
  if (!parsed.success || ZERO_ADDRESS_REGEX.test(parsed.data)) {
    return null;
  }
  return parsed.data;
}

/**
 * Persists only the public `bound_wallet_address` (`0x...`) in Supabase
 * `user_metadata` for the authenticated Google user. Never transmits private keys
 * or raw biometrics.
 */
export async function syncGoogleBoundWalletAddress(
  walletAddress: Address,
  supabaseClient?: ReturnType<typeof getSupabaseClient>
): Promise<boolean> {
  const validatedAddress = validateNonZeroEvmAddress(
    walletAddress,
    "Cannot sync invalid EVM wallet address to Google account metadata."
  );
  const client =
    supabaseClient !== undefined ? supabaseClient : getSupabaseClient();
  if (!client || typeof client.auth?.updateUser !== "function") {
    return false;
  }

  try {
    const res = await client.auth.updateUser({
      data: {
        [BOUND_WALLET_ADDRESS_METADATA_KEY]: validatedAddress
      }
    });
    return !res?.error;
  } catch {
    return false;
  }
}

/**
 * Retrieves the public `bound_wallet_address` from Supabase `user_metadata`
 * for the active Google user, or returns `null` if unavailable or unset.
 */
export async function getGoogleBoundWalletAddress(
  supabaseClient?: ReturnType<typeof getSupabaseClient>
): Promise<Address | null> {
  const client =
    supabaseClient !== undefined ? supabaseClient : getSupabaseClient();
  if (!client || typeof client.auth?.getUser !== "function") {
    return null;
  }

  try {
    const userResult = await client.auth.getUser();
    if (userResult?.error || !userResult?.data?.user) {
      return null;
    }
    return parseBoundWalletAddressFromMetadata(
      userResult.data.user.user_metadata as unknown
    );
  } catch {
    return null;
  }
}

/**
 * Verifies an active Supabase user (`client.auth.getUser()`), provisions the
 * per-account persistent embedded wallet, syncs/checks `bound_wallet_address`
 * in `user_metadata`, and encrypts/saves the `"google"` auth session.
 */
export async function hydrateVerifiedGoogleSession(
  options?: Pick<GoogleSignInOptions, "keyStore" | "storage" | "nowMs"> & {
    readonly oauthUrl?: string | null;
    readonly supabaseClient?: ReturnType<typeof getSupabaseClient>;
  }
): Promise<AuthSignInResult> {
  const client =
    options?.supabaseClient !== undefined
      ? options.supabaseClient
      : getSupabaseClient();
  if (!client || typeof client.auth?.getUser !== "function") {
    throw new AuthError(GOOGLE_UNVERIFIED_MESSAGE);
  }

  let verifiedUserId: string;
  let email: string | null = null;
  let fullName: string | null = null;
  let remoteBoundAddress: Address | null = null;
  try {
    const userResult = await client.auth.getUser();
    if (userResult?.error) {
      throw new AuthError(GOOGLE_UNVERIFIED_MESSAGE);
    }
    const user = userResult?.data?.user ?? null;
    if (!user || typeof user.id !== "string" || user.id.trim().length === 0) {
      throw new AuthError(GOOGLE_UNVERIFIED_MESSAGE);
    }
    verifiedUserId = user.id.trim().slice(0, 128);
    email =
      typeof user.email === "string" && user.email.trim().length > 0
        ? user.email.trim()
        : null;
    fullName = extractStringProperty(
      user.user_metadata as unknown,
      "full_name"
    );
    remoteBoundAddress = parseBoundWalletAddressFromMetadata(
      user.user_metadata as unknown
    );
  } catch (err) {
    if (err instanceof AuthError) {
      throw err;
    }
    throw new AuthError(GOOGLE_UNVERIFIED_MESSAGE);
  }

  const wallet = await getOrCreatePersistentWallet(
    options?.keyStore,
    verifiedUserId
  );
  const walletAddress = wallet.address as Address;

  let boundWalletAddress: Address = walletAddress;
  let hasWalletMismatch = false;
  if (!remoteBoundAddress) {
    await syncGoogleBoundWalletAddress(walletAddress, client);
  } else if (remoteBoundAddress.toLowerCase() === walletAddress.toLowerCase()) {
    boundWalletAddress = remoteBoundAddress;
  } else {
    boundWalletAddress = remoteBoundAddress;
    hasWalletMismatch = true;
  }

  const displayLabel = (
    email ??
    fullName ??
    `Google (${formatShortAddress(walletAddress)})`
  ).slice(0, 128);

  const sessionPayload: AuthSessionMetadata = {
    authMethod: "google",
    accountId: verifiedUserId,
    displayLabel,
    walletAddress,
    signedInAtMs: options?.nowMs ?? Date.now()
  };

  const targetStorage = await resolveAuthStorage(
    options?.storage,
    options?.keyStore
  );
  const session = await savePersistedAuthSession(sessionPayload, targetStorage);
  return {
    session,
    wallet,
    signer: wallet,
    walletAddress,
    mode: "live",
    oauthUrl: options?.oauthUrl ?? null,
    boundWalletAddress,
    hasWalletMismatch
  };
}

/**
 * Handles an incoming cold or warm OAuth redirect URL (via `Linking`), completing
 * PKCE code exchange and hydrating the verified `"google"` session ONLY when a
 * Google OAuth attempt is active. Returns `null` for non-OAuth URLs.
 */
export async function handleIncomingOAuthRedirectUrl(
  callbackUrl: string,
  options?: Pick<GoogleSignInOptions, "keyStore" | "storage" | "nowMs">
): Promise<AuthSignInResult | null> {
  try {
    const handled = await completeOAuthRedirectCallback(callbackUrl);
    if (!handled) {
      return null;
    }
    return await hydrateVerifiedGoogleSession(options);
  } finally {
    if (activeGoogleSignInCalls === 0) {
      pendingGoogleOAuthAttempt = false;
    }
  }
}

/**
 * Signs in with Google via verified Supabase OAuth (`client.auth.getUser()`),
 * opening the system browser via `expo-web-browser` when an OAuth URL is returned
 * and exchanging PKCE authorization codes, or delegates explicitly to `startLocalSession`
 * (`authMethod: "local"`) when Supabase is offline/unconfigured. Never provisions a
 * wallet or persists a `"google"` session unless `getUser()` returns a verified user ID.
 */
export async function signInWithGoogle(
  options?: GoogleSignInOptions
): Promise<AuthSignInResult> {
  const client = getSupabaseClient();

  if (client === null) {
    const fallbackLabel =
      options?.localDisplayLabel?.trim() || options?.localGoogleHint?.trim();
    return startLocalSession({
      keyStore: options?.keyStore,
      storage: options?.storage,
      ...(fallbackLabel ? { localDisplayLabel: fallbackLabel } : {}),
      nowMs: options?.nowMs
    });
  }

  const signedInAtMs = options?.nowMs ?? Date.now();
  const redirectTo =
    options?.redirectTo?.trim() || (await resolveGoogleOAuthRedirectUri());

  activeGoogleSignInCalls += 1;
  pendingGoogleOAuthAttempt = true;
  try {
    let oauthUrl: string | null = null;
    try {
      const oauthResponse = await client.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: {
            prompt: "select_account"
          }
        }
      });
      if (oauthResponse.error) {
        throw new AuthError(
          oauthResponse.error.message || "Google sign-in failed."
        );
      }
      oauthUrl = oauthResponse.data?.url ?? null;
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      throw new AuthError(toAuthErrorMessage(err, "Google sign-in failed."));
    }

    if (options?.verifyOAuthCallback) {
      try {
        await options.verifyOAuthCallback();
      } catch (err) {
        if (err instanceof AuthError) {
          throw err;
        }
        throw new AuthError(
          toAuthErrorMessage(
            err,
            "Google sign-in callback verification failed."
          )
        );
      }
    } else if (oauthUrl && oauthUrl.trim().length > 0) {
      const browserAdapter = await resolveOAuthBrowserAdapter(
        options?.browserAdapter
      );
      if (browserAdapter) {
        const baselineCallbackGen = oauthCallbackGeneration;
        let browserResult: OAuthBrowserSessionResult;
        try {
          browserResult = await browserAdapter.openAuthSessionAsync(
            oauthUrl,
            redirectTo
          );
        } catch (err) {
          if (err instanceof AuthError) {
            throw err;
          }
          throw new AuthError(
            toAuthErrorMessage(
              err,
              "Unable to open browser for Google authentication."
            )
          );
        }

        if (browserResult.type === "cancel") {
          throw new AuthError("Google sign-in was cancelled.");
        }

        if (browserResult.type === "dismiss") {
          const recovered = await waitForOAuthDismissRecovery(
            client,
            baselineCallbackGen,
            options?.dismissGraceMs ?? DEFAULT_OAUTH_DISMISS_GRACE_MS
          );
          if (!recovered) {
            throw new AuthError("Google sign-in was cancelled.");
          }
        } else if (
          browserResult.type !== "success" &&
          browserResult.type !== "opened"
        ) {
          throw new AuthError(GOOGLE_UNVERIFIED_MESSAGE);
        }

        if (
          browserResult.type === "success" &&
          typeof browserResult.url === "string" &&
          browserResult.url.trim().length > 0
        ) {
          await completeOAuthRedirectCallback(browserResult.url, client);
        }
      }
    }

    return await hydrateVerifiedGoogleSession({
      keyStore: options?.keyStore,
      storage: options?.storage,
      nowMs: signedInAtMs,
      oauthUrl,
      supabaseClient: client
    });
  } finally {
    activeGoogleSignInCalls = Math.max(0, activeGoogleSignInCalls - 1);
    if (activeGoogleSignInCalls === 0) {
      pendingGoogleOAuthAttempt = false;
    }
  }
}

interface ReactNativeRuntimeModule {
  readonly Linking?: {
    readonly openURL?: (targetUrl: string) => Promise<unknown>;
    readonly canOpenURL?: (targetUrl: string) => Promise<boolean>;
  };
  readonly Platform?: {
    readonly OS?: unknown;
  };
  readonly AppState?: {
    readonly currentState?: unknown;
    readonly addEventListener?: (
      event: string,
      listener: (nextState: string) => void
    ) => unknown;
  };
}

function tryRequireReactNativeSync(): ReactNativeRuntimeModule | null {
  if (typeof require !== "function") {
    return null;
  }
  try {
    const required = unwrapDefaultExport(require("react-native"));
    return typeof required === "object" && required !== null
      ? (required as ReactNativeRuntimeModule)
      : null;
  } catch {
    return null;
  }
}

async function loadReactNativeModule(): Promise<ReactNativeRuntimeModule> {
  if (typeof require === "function") {
    return tryRequireReactNativeSync() ?? {};
  }
  const imported = unwrapDefaultExport(await import("react-native"));
  return (
    typeof imported === "object" && imported !== null ? imported : {}
  ) as ReactNativeRuntimeModule;
}

async function canOpenDeepLinkUrl(url: string): Promise<boolean> {
  if (customCanOpenUrl) {
    try {
      return Boolean(await customCanOpenUrl(url));
    } catch {
      return false;
    }
  }
  if (customDeepLinkOpener) {
    return true;
  }
  try {
    const rn = await loadReactNativeModule();
    if (typeof rn.Linking?.canOpenURL === "function") {
      return Boolean(await rn.Linking.canOpenURL(url));
    }
    return typeof rn.Linking?.openURL === "function";
  } catch {
    return false;
  }
}

async function openDeepLinkUrl(url: string): Promise<void> {
  if (customDeepLinkOpener) {
    await customDeepLinkOpener(url);
    return;
  }
  const rn = await loadReactNativeModule();
  if (typeof rn.Linking?.openURL !== "function") {
    throw new AuthError(
      "React Native Linking.openURL is unavailable to launch external wallet."
    );
  }
  await rn.Linking.openURL(url);
}

/**
 * Builds the official MetaMask Mobile universal deep link for a WalletConnect v2 URI.
 */
export function buildMetaMaskWalletConnectDeepLink(wcUri: string): string {
  return `https://metamask.app.link/wc?uri=${encodeURIComponent(wcUri)}`;
}

type UniversalProviderInitFn = (
  opts: UniversalProviderInitOptions
) => Promise<UniversalProviderLike>;

interface UniversalProviderCandidateShape {
  readonly init?: unknown;
  readonly default?: unknown;
  readonly UniversalProvider?: unknown;
}

function asUniversalProviderCandidateShape(
  value: unknown
): UniversalProviderCandidateShape | null {
  if (
    (typeof value !== "object" && typeof value !== "function") ||
    value === null
  ) {
    return null;
  }
  return value as UniversalProviderCandidateShape;
}

/**
 * Unwraps ESM/CJS/Metro module interop envelopes (`mod`, `mod.UniversalProvider`,
 * `mod.default`, `mod.default.UniversalProvider`, `mod.default.default`) to find a
 * callable `UniversalProvider.init` entrypoint.
 */
function extractUniversalProviderInit(
  candidate: unknown
): UniversalProviderInitFn | null {
  const queue: unknown[] = [candidate];
  const visited = new Set<unknown>();

  while (queue.length > 0 && visited.size < 12) {
    const current = queue.shift();
    const shape = asUniversalProviderCandidateShape(current);
    if (!shape || visited.has(current)) {
      continue;
    }
    visited.add(current);

    if (typeof shape.init === "function") {
      const rawInit = shape.init as UniversalProviderInitFn;
      return (opts) => rawInit.call(current, opts);
    }
    if (shape.UniversalProvider !== undefined) {
      queue.push(shape.UniversalProvider);
    }
    if (shape.default !== undefined) {
      queue.push(shape.default);
    }
  }

  return null;
}

async function loadUniversalProviderModule(): Promise<unknown> {
  if (customUniversalProviderModuleLoader !== undefined) {
    return await customUniversalProviderModuleLoader();
  }

  // Prefer synchronous CJS require() when available (Metro / React Native) so
  // Metro bundles @walletconnect/universal-provider inline without emitting an
  // async split-bundle HTTP fetch relative to projectRoot.
  if (typeof require === "function") {
    try {
      const required: unknown = require("@walletconnect/universal-provider");
      if (extractUniversalProviderInit(required)) {
        return required;
      }
    } catch (reqErr) {
      throw new AuthError(
        `WalletConnect v2 module failed to load: ${toAuthErrorMessage(
          reqErr,
          "Unable to load @walletconnect/universal-provider."
        )}`
      );
    }
    throw new AuthError(
      "WalletConnect v2 module failed to load: UniversalProvider.init is unavailable."
    );
  }

  try {
    const imported: unknown = await import(
      "@walletconnect/universal-provider"
    );
    if (extractUniversalProviderInit(imported)) {
      return imported;
    }
  } catch (err) {
    throw new AuthError(
      `WalletConnect v2 module failed to load: ${toAuthErrorMessage(
        err,
        "Unable to load @walletconnect/universal-provider."
      )}`
    );
  }
  throw new AuthError(
    "WalletConnect v2 module failed to load: UniversalProvider.init is unavailable."
  );
}

async function createOrReuseUniversalProvider(
  projectId: string
): Promise<UniversalProviderLike | null> {
  if (customUniversalProviderFactory !== undefined) {
    if (customUniversalProviderFactory === null) {
      return null;
    }
    const created = await customUniversalProviderFactory({
      projectId,
      metadata: DEHEALTH_WALLETCONNECT_METADATA
    });
    activeUniversalProvider = created;
    activeUniversalProviderProjectId = projectId;
    return created;
  }

  if (
    activeUniversalProvider &&
    activeUniversalProviderProjectId === projectId
  ) {
    return activeUniversalProvider;
  }

  if (isReactNativeRuntime()) {
    try {
      if (typeof require === "function") {
        require("@walletconnect/react-native-compat");
      } else {
        await import("@walletconnect/react-native-compat");
      }
    } catch {
      // Non-fatal if shims already installed via polyfills
    }
  }

  const mod = await loadUniversalProviderModule();
  const initFn = extractUniversalProviderInit(mod);
  if (typeof initFn !== "function") {
    throw new AuthError(
      "WalletConnect v2 module failed to load: UniversalProvider.init is unavailable."
    );
  }

  try {
    const instance = await initFn({
      projectId,
      metadata: DEHEALTH_WALLETCONNECT_METADATA
    });
    activeUniversalProvider = instance;
    activeUniversalProviderProjectId = projectId;
    return instance;
  } catch (err) {
    if (err instanceof AuthError) {
      throw err;
    }
    throw new AuthError(
      `WalletConnect v2 initialization failed: ${toAuthErrorMessage(
        err,
        "Unable to initialize WalletConnect v2 session provider."
      )}`
    );
  }
}

export const DEFAULT_WALLET_RPC_FOREGROUND_DELAY_MS = 750;
export const DEFAULT_WALLET_RPC_POST_PUBLISH_FLUSH_MS = 200;
export const DEFAULT_RELAY_PUBLISH_SAFETY_FALLBACK_MS = 8_000;

const CHAIN_SCOPED_WALLET_RPC_METHODS = new Set<string>([
  "eth_signTypedData_v4",
  "eth_signTypedData",
  "eth_sendTransaction"
]);

const INTERACTIVE_WALLET_RPC_METHODS = new Set<string>([
  "personal_sign",
  "eth_signTypedData_v4",
  "eth_signTypedData",
  "eth_sendTransaction"
]);

const PEER_FALLBACK_SCHEME_MAPPINGS: ReadonlyArray<readonly [string, string]> = [
  ["bitget", "bitget://"],
  ["bitkeep", "bitget://"],
  ["metamask", "metamask://"],
  ["trust", "trust://"],
  ["rainbow", "rainbow://"],
  ["coinbase", "cbwallet://"],
  ["okx", "okx://"],
  ["phantom", "phantom://"]
];

/**
 * Resolves a known wallet deep-link scheme from WalletConnect peer metadata name.
 */
export function resolvePeerFallbackScheme(peerName?: string): string | null {
  if (typeof peerName !== "string") {
    return null;
  }
  const normalized = peerName.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  for (const [substring, scheme] of PEER_FALLBACK_SCHEME_MAPPINGS) {
    if (normalized.includes(substring)) {
      return scheme;
    }
  }
  return null;
}

/**
 * Normalizes a WalletConnect peer native redirect scheme (for example `"bitget"` -> `"bitget://"`,
 * `"metamask:"` -> `"metamask://"`) while preserving full URIs (`"bitget://wc"`).
 */
export function normalizeWalletRedirectUri(
  rawRedirect: string | null | undefined
): string | null {
  if (typeof rawRedirect !== "string") {
    return null;
  }
  const trimmed = rawRedirect.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.includes("://")) {
    return trimmed;
  }
  if (trimmed.endsWith(":")) {
    return `${trimmed}//`;
  }
  return `${trimmed}://`;
}

/**
 * Builds a WalletConnect v2 session-aware deep-link URL from a normalized wallet
 * redirect URI and active `sessionTopic` without introducing double slashes:
 * - `"bitget://"` + `"topic-1"` -> `"bitget://wc?sessionTopic=topic-1"`
 * - `"bitget://wc"` + `"topic-1"` -> `"bitget://wc?sessionTopic=topic-1"`
 * - `"https://metamask.app.link/"` + `"topic-1"` -> `"https://metamask.app.link/wc?sessionTopic=topic-1"`
 */
export function buildWalletConnectSessionRedirectUrl(
  baseRedirectUri: string,
  sessionTopic?: string | null
): string {
  const normalizedBase =
    normalizeWalletRedirectUri(baseRedirectUri) ?? baseRedirectUri.trim();
  const trimmedTopic =
    typeof sessionTopic === "string" ? sessionTopic.trim() : "";
  if (normalizedBase.length === 0 || trimmedTopic.length === 0) {
    return normalizedBase;
  }

  const encodedTopic = encodeURIComponent(trimmedTopic);
  if (normalizedBase.includes("?")) {
    if (/(?:[?&])sessionTopic=/i.test(normalizedBase)) {
      return normalizedBase;
    }
    return `${normalizedBase}&sessionTopic=${encodedTopic}`;
  }

  if (normalizedBase.endsWith("://")) {
    return `${normalizedBase}wc?sessionTopic=${encodedTopic}`;
  }

  const withoutTrailingSlashes = normalizedBase.replace(/\/+$/, "");
  if (/(?::\/\/|\/)wc$/i.test(withoutTrailingSlashes)) {
    return `${withoutTrailingSlashes}?sessionTopic=${encodedTopic}`;
  }

  return `${withoutTrailingSlashes}/wc?sessionTopic=${encodedTopic}`;
}

function isDisallowedGenericWcRedirect(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower === "wc:" || lower === "wc://";
}

function isHttpUniversalRedirect(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

interface WalletForegroundAttemptResult {
  readonly opened: boolean;
  readonly url: string | null;
  readonly peerName: string | null;
}

async function openConnectedExternalWalletAppWithDetail(
  providerOverride?: UniversalProviderLike | null,
  platformOsOverride?: string
): Promise<WalletForegroundAttemptResult> {
  const targetProvider = providerOverride ?? activeUniversalProvider;
  const peerMetadata = targetProvider?.session?.peer?.metadata;
  const peerName =
    typeof peerMetadata?.name === "string" && peerMetadata.name.trim().length > 0
      ? peerMetadata.name.trim()
      : null;

  const platformOs = await detectPlatformOs(platformOsOverride);
  if (platformOs === "web") {
    return { opened: false, url: null, peerName };
  }

  const sessionTopic =
    typeof targetProvider?.session?.topic === "string" &&
    targetProvider.session.topic.trim().length > 0
      ? targetProvider.session.topic.trim()
      : null;

  const normalizedNativeRedirect = normalizeWalletRedirectUri(
    peerMetadata?.redirect?.native
  );
  const fallbackScheme = resolvePeerFallbackScheme(peerMetadata?.name);
  const rawUniversal =
    typeof peerMetadata?.redirect?.universal === "string"
      ? peerMetadata.redirect.universal.trim()
      : "";
  const normalizedUniversalRedirect =
    rawUniversal.length > 0 && isHttpUniversalRedirect(rawUniversal)
      ? rawUniversal
      : null;

  const baseUrls: string[] = [];
  if (
    normalizedNativeRedirect &&
    !isDisallowedGenericWcRedirect(normalizedNativeRedirect)
  ) {
    baseUrls.push(normalizedNativeRedirect);
  }
  if (fallbackScheme && !baseUrls.includes(fallbackScheme)) {
    baseUrls.push(fallbackScheme);
  }
  if (
    normalizedUniversalRedirect &&
    !baseUrls.includes(normalizedUniversalRedirect)
  ) {
    baseUrls.push(normalizedUniversalRedirect);
  }

  const candidateUrls: string[] = [];
  const pushUniqueCandidate = (url: string): void => {
    if (url.length > 0 && !candidateUrls.includes(url)) {
      candidateUrls.push(url);
    }
  };

  for (const baseUrl of baseUrls) {
    if (sessionTopic) {
      pushUniqueCandidate(
        buildWalletConnectSessionRedirectUrl(baseUrl, sessionTopic)
      );
    }
    pushUniqueCandidate(baseUrl);
  }

  for (const candidateUrl of candidateUrls) {
    try {
      const canOpen = await canOpenDeepLinkUrl(candidateUrl);
      if (!canOpen) {
        continue;
      }
      await openDeepLinkUrl(candidateUrl);
      return { opened: true, url: candidateUrl, peerName };
    } catch {
      // Non-fatal: deep link failures must never abort an active WalletConnect RPC call
    }
  }

  return { opened: false, url: null, peerName };
}

/**
 * Attempts to foreground the connected mobile wallet app (Bitget Wallet, MetaMask, etc.)
 * using WalletConnect v2 session-aware deep links (`<scheme>wc?sessionTopic=<topic>`)
 * built from `session.peer.metadata.redirect.native`, `resolvePeerFallbackScheme`, and
 * `session.peer.metadata.redirect.universal` fallback when running on native mobile.
 * Returns false on web or if no explicit wallet URL can be opened; never throws.
 */
export async function openConnectedExternalWalletApp(
  providerOverride?: UniversalProviderLike | null,
  platformOsOverride?: string
): Promise<boolean> {
  const result = await openConnectedExternalWalletAppWithDetail(
    providerOverride,
    platformOsOverride
  );
  return result.opened;
}

function resolveTypedDataMethodForSession(
  wcProvider: UniversalProviderLike
): "eth_signTypedData_v4" | "eth_signTypedData" {
  const methods = wcProvider.session?.namespaces?.eip155?.methods;
  if (
    Array.isArray(methods) &&
    methods.length > 0 &&
    !methods.includes("eth_signTypedData_v4") &&
    methods.includes("eth_signTypedData")
  ) {
    return "eth_signTypedData";
  }
  return "eth_signTypedData_v4";
}

function attachEmitterListener(
  emitter: WalletConnectEventEmitterLike | undefined,
  event: string,
  listener: (payload: unknown) => void
): (() => void) | null {
  if (!emitter || typeof emitter.on !== "function") {
    return null;
  }
  emitter.on(event, listener);
  return () => {
    try {
      if (typeof emitter.off === "function") {
        emitter.off(event, listener);
      } else if (typeof emitter.removeListener === "function") {
        emitter.removeListener(event, listener);
      }
    } catch {
      // Non-fatal cleanup
    }
  };
}

function extractPublishedTopic(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.topic === "string" && record.topic.trim().length > 0) {
    return record.topic.trim();
  }
  const params = record.params;
  if (typeof params === "object" && params !== null && !Array.isArray(params)) {
    const paramsRecord = params as Record<string, unknown>;
    if (
      typeof paramsRecord.topic === "string" &&
      paramsRecord.topic.trim().length > 0
    ) {
      return paramsRecord.topic.trim();
    }
  }
  return null;
}

function matchesRelayerPublishPayload(
  payload: unknown,
  expectedTopic: string | null
): boolean {
  if (typeof payload === "object" && payload !== null && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    if (
      typeof record.method === "string" &&
      record.method.trim().length > 0 &&
      !/publish/i.test(record.method)
    ) {
      return false;
    }
  }
  const publishedTopic = extractPublishedTopic(payload);
  if (expectedTopic && publishedTopic) {
    return publishedTopic === expectedTopic;
  }
  return true;
}

function matchesSessionRequestSentPayload(
  payload: unknown,
  expectedTopic: string | null,
  expectedMethod: string
): boolean {
  const sentTopic = extractPublishedTopic(payload);
  if (expectedTopic && sentTopic && sentTopic !== expectedTopic) {
    return false;
  }
  if (typeof payload === "object" && payload !== null && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    const req = record.request;
    if (typeof req === "object" && req !== null && !Array.isArray(req)) {
      const reqMethod = (req as Record<string, unknown>).method;
      if (
        typeof reqMethod === "string" &&
        reqMethod.trim().length > 0 &&
        reqMethod.trim() !== expectedMethod
      ) {
        return false;
      }
    }
  }
  return true;
}

function subscribeToRelayPublishConfirmation(
  wcProvider: UniversalProviderLike,
  expectedTopic: string | null,
  expectedMethod: string,
  onConfirmed: () => void
): { readonly hasPublishHook: boolean; readonly cleanup: () => void } {
  const cleanups: Array<() => void> = [];
  let fired = false;
  const triggerOnce = (): void => {
    if (fired) {
      return;
    }
    fired = true;
    cleanup();
    onConfirmed();
  };

  const cleanup = (): void => {
    while (cleanups.length > 0) {
      const detach = cleanups.pop();
      detach?.();
    }
  };

  const client = wcProvider.client;
  const clientEmitter: WalletConnectEventEmitterLike | undefined =
    typeof client?.on === "function"
      ? client
      : typeof client?.events?.on === "function"
        ? client.events
        : undefined;
  if (clientEmitter) {
    const detachClient = attachEmitterListener(
      clientEmitter,
      "session_request_sent",
      (payload: unknown) => {
        if (
          matchesSessionRequestSentPayload(
            payload,
            expectedTopic,
            expectedMethod
          )
        ) {
          triggerOnce();
        }
      }
    );
    if (detachClient) {
      cleanups.push(detachClient);
    }
  }

  const relayer = wcProvider.client?.core?.relayer;
  const relayerEmitter: WalletConnectEventEmitterLike | undefined =
    typeof relayer?.on === "function"
      ? relayer
      : typeof relayer?.events?.on === "function"
        ? relayer.events
        : undefined;
  if (relayerEmitter) {
    const detachRelayer = attachEmitterListener(
      relayerEmitter,
      "relayer_publish",
      (payload: unknown) => {
        if (matchesRelayerPublishPayload(payload, expectedTopic)) {
          triggerOnce();
        }
      }
    );
    if (detachRelayer) {
      cleanups.push(detachRelayer);
    }
  }

  return {
    hasPublishHook: cleanups.length > 0,
    cleanup
  };
}

async function ensureWalletConnectSessionAndRelayReady(
  wcProvider: UniversalProviderLike,
  effectiveMethod: string
): Promise<void> {
  if (!wcProvider.session) {
    throw new AuthError(
      "WalletConnect session is no longer active. Please sign out and reconnect your wallet."
    );
  }
  if (
    typeof wcProvider.session.expiry === "number" &&
    Number.isFinite(wcProvider.session.expiry) &&
    wcProvider.session.expiry > 0 &&
    wcProvider.session.expiry * 1000 <= Date.now()
  ) {
    throw new AuthError(
      "WalletConnect session has expired. Please sign out and reconnect your wallet."
    );
  }

  const relayer = wcProvider.client?.core?.relayer;
  // Never tear down an already-connected relay socket via restartTransport().
  if (!relayer || relayer.connected !== false) {
    return;
  }

  const hasTransportOpen = typeof relayer.transportOpen === "function";
  const hasRestartTransport = typeof relayer.restartTransport === "function";

  if (!hasTransportOpen && !hasRestartTransport) {
    throw new AuthError(
      "WalletConnect relay is disconnected. Please sign out and reconnect your wallet."
    );
  }

  const peerName =
    typeof wcProvider.session?.peer?.metadata?.name === "string" &&
    wcProvider.session.peer.metadata.name.trim().length > 0
      ? wcProvider.session.peer.metadata.name.trim()
      : null;
  emitExternalWalletRpcStatus({
    method: effectiveMethod,
    phase: "reconnecting-relay",
    relayConfirmed: false,
    peerName
  });

  const reconnectFn = async (): Promise<void> => {
    if (hasTransportOpen) {
      try {
        await relayer.transportOpen!();
        if (relayer.connected !== false) {
          return;
        }
      } catch (openErr: unknown) {
        if (!hasRestartTransport) {
          throw openErr;
        }
      }
    }
    if (hasRestartTransport) {
      await relayer.restartTransport!();
    }
  };

  try {
    await runBoundedWalletRpc(reconnectFn, {
      timeoutMs: DEFAULT_RELAY_RECONNECT_TIMEOUT_MS,
      timeoutMessage:
        "WalletConnect relay reconnection timed out. Please reconnect your wallet via WalletConnect."
    });
  } catch (err) {
    if (err instanceof AuthError) {
      throw err;
    }
    throw new AuthError(
      `WalletConnect relay reconnection failed: ${toAuthErrorMessage(
        err,
        "Please reconnect your wallet via WalletConnect."
      )}`
    );
  }
}

export function wrapUniversalProviderAsEip1193(
  wcProvider: UniversalProviderLike,
  options?: {
    readonly foregroundDelayMs?: number;
    readonly requestTimeoutMs?: number;
    readonly publishFallbackTimeoutMs?: number;
  }
): Eip1193Provider {
  return {
    async request(args: Eip1193RequestArgs): Promise<unknown> {
      const effectiveMethod =
        args.method === "eth_signTypedData_v4"
          ? resolveTypedDataMethodForSession(wcProvider)
          : args.method;
      const isInteractive = INTERACTIVE_WALLET_RPC_METHODS.has(effectiveMethod);

      if (isInteractive) {
        await ensureWalletConnectSessionAndRelayReady(
          wcProvider,
          effectiveMethod
        );
      }

      const requestPayload = {
        method: effectiveMethod,
        ...(args.params !== undefined
          ? { params: [...args.params] }
          : {})
      };
      const targetChain =
        CHAIN_SCOPED_WALLET_RPC_METHODS.has(effectiveMethod) &&
        sessionIncludesArbitrumSepolia(wcProvider)
          ? ARBITRUM_SEPOLIA_CAIP2
          : undefined;

      const dispatchRpc = (): Promise<unknown> =>
        targetChain
          ? wcProvider.request(requestPayload, targetChain)
          : wcProvider.request(requestPayload);

      if (!isInteractive) {
        return await dispatchRpc();
      }

      const sessionTopic =
        typeof wcProvider.session?.topic === "string" &&
        wcProvider.session.topic.trim().length > 0
          ? wcProvider.session.topic.trim()
          : null;
      const peerName =
        typeof wcProvider.session?.peer?.metadata?.name === "string" &&
        wcProvider.session.peer.metadata.name.trim().length > 0
          ? wcProvider.session.peer.metadata.name.trim()
          : null;

      emitExternalWalletRpcStatus({
        method: effectiveMethod,
        phase: "sending-to-relay",
        relayConfirmed: false,
        peerName
      });

      let settled = false;
      let foregroundTriggered = false;
      let foregroundTimer: ReturnType<typeof setTimeout> | null = null;
      let safetyFallbackTimer: ReturnType<typeof setTimeout> | null = null;

      const clearForegroundTimers = (): void => {
        if (foregroundTimer !== null) {
          clearTimeout(foregroundTimer);
          foregroundTimer = null;
        }
        if (safetyFallbackTimer !== null) {
          clearTimeout(safetyFallbackTimer);
          safetyFallbackTimer = null;
        }
      };

      const triggerWalletForeground = (relayConfirmed: boolean): void => {
        if (settled || foregroundTriggered) {
          return;
        }
        foregroundTriggered = true;
        clearForegroundTimers();
        void openConnectedExternalWalletAppWithDetail(wcProvider)
          .then((result) => {
            if (settled || !result.opened) {
              return;
            }
            emitExternalWalletRpcStatus({
              method: effectiveMethod,
              phase: "wallet-foregrounded",
              relayConfirmed,
              targetUrl: result.url,
              peerName: result.peerName ?? peerName
            });
          })
          .catch(() => undefined);
      };

      const explicitOverrideDelay =
        options?.foregroundDelayMs ?? customWalletForegroundDelayMs;
      const postPublishFlushMs =
        explicitOverrideDelay !== undefined &&
        Number.isFinite(explicitOverrideDelay)
          ? Math.max(0, explicitOverrideDelay)
          : DEFAULT_WALLET_RPC_POST_PUBLISH_FLUSH_MS;

      const publishSub = subscribeToRelayPublishConfirmation(
        wcProvider,
        sessionTopic,
        effectiveMethod,
        () => {
          if (settled) {
            return;
          }
          if (safetyFallbackTimer !== null) {
            clearTimeout(safetyFallbackTimer);
            safetyFallbackTimer = null;
          }
          emitExternalWalletRpcStatus({
            method: effectiveMethod,
            phase: "relay-published",
            relayConfirmed: true,
            peerName
          });
          if (foregroundTriggered) {
            return;
          }
          foregroundTimer = setTimeout(() => {
            foregroundTimer = null;
            triggerWalletForeground(true);
          }, postPublishFlushMs);
        }
      );

      let rpcPromise: Promise<unknown>;
      try {
        rpcPromise = dispatchRpc();
      } catch (syncErr: unknown) {
        settled = true;
        publishSub.cleanup();
        clearForegroundTimers();
        throw syncErr;
      }

      if (publishSub.hasPublishHook) {
        const rawSafetyTimeout =
          options?.publishFallbackTimeoutMs ??
          DEFAULT_RELAY_PUBLISH_SAFETY_FALLBACK_MS;
        const safetyTimeoutMs =
          Number.isFinite(rawSafetyTimeout) && rawSafetyTimeout > 0
            ? rawSafetyTimeout
            : DEFAULT_RELAY_PUBLISH_SAFETY_FALLBACK_MS;
        safetyFallbackTimer = setTimeout(() => {
          safetyFallbackTimer = null;
          triggerWalletForeground(false);
        }, safetyTimeoutMs);
      } else {
        const rawDelay =
          explicitOverrideDelay ?? DEFAULT_WALLET_RPC_FOREGROUND_DELAY_MS;
        const delayMs = Number.isFinite(rawDelay)
          ? Math.max(0, rawDelay)
          : DEFAULT_WALLET_RPC_FOREGROUND_DELAY_MS;
        foregroundTimer = setTimeout(() => {
          foregroundTimer = null;
          triggerWalletForeground(false);
        }, delayMs);
      }

      try {
        return await runBoundedWalletRpc(() => rpcPromise, {
          timeoutMs: options?.requestTimeoutMs,
          timeoutMessage:
            "External wallet request timed out waiting for approval. Open your wallet app to check for pending prompts, or sign out and reconnect WalletConnect."
        });
      } finally {
        settled = true;
        publishSub.cleanup();
        clearForegroundTimers();
      }
    }
  };
}

const EVM_ADDRESS_SEGMENT_REGEX = /^0x[0-9a-fA-F]{40}$/;
const DEFAULT_WC_PAIRING_TIMEOUT_MS = 120_000;
const FOREGROUND_SESSION_RECHECK_MS = 1_500;
const ARBITRUM_SEPOLIA_CHAIN_HEX = "0x66eee";

function extractCaip10EvmAddress(
  wcProvider: UniversalProviderLike
): string | null {
  const eip155Accounts = wcProvider.session?.namespaces?.eip155?.accounts;
  if (!Array.isArray(eip155Accounts) || eip155Accounts.length === 0) {
    return null;
  }

  let fallbackAddress: string | null = null;
  for (const rawAccount of eip155Accounts) {
    if (typeof rawAccount !== "string") {
      continue;
    }
    const trimmed = rawAccount.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const parts = trimmed.split(":");
    const candidate = parts[parts.length - 1] ?? "";
    if (!EVM_ADDRESS_SEGMENT_REGEX.test(candidate)) {
      continue;
    }
    if (trimmed.startsWith(`${ARBITRUM_SEPOLIA_CAIP2}:`)) {
      return candidate;
    }
    if (fallbackAddress === null) {
      fallbackAddress = candidate;
    }
  }
  return fallbackAddress;
}

function sessionIncludesArbitrumSepolia(
  wcProvider: UniversalProviderLike
): boolean {
  const eip155Namespace = wcProvider.session?.namespaces?.eip155;
  const eip155Chains = eip155Namespace?.chains;
  if (
    Array.isArray(eip155Chains) &&
    eip155Chains.some(
      (entry) =>
        typeof entry === "string" && entry.trim() === ARBITRUM_SEPOLIA_CAIP2
    )
  ) {
    return true;
  }
  const eip155Accounts = eip155Namespace?.accounts;
  if (!Array.isArray(eip155Accounts) || eip155Accounts.length === 0) {
    return true;
  }
  return eip155Accounts.some(
    (entry) =>
      typeof entry === "string" &&
      entry.trim().startsWith(`${ARBITRUM_SEPOLIA_CAIP2}:`)
  );
}

async function tryEnsureArbitrumSepoliaChain(
  wcProvider: UniversalProviderLike
): Promise<void> {
  if (sessionIncludesArbitrumSepolia(wcProvider)) {
    return;
  }
  try {
    await wcProvider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: ARBITRUM_SEPOLIA_CHAIN_HEX }]
    });
  } catch (err: unknown) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? (err as { readonly code?: unknown }).code
        : undefined;
    if (code === 4902) {
      try {
        await wcProvider.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: ARBITRUM_SEPOLIA_CHAIN_HEX,
              chainName: "Arbitrum Sepolia",
              nativeCurrency: {
                name: "Sepolia Ether",
                symbol: "ETH",
                decimals: 18
              },
              rpcUrls: ["https://sepolia-rollup.arbitrum.io/rpc"],
              blockExplorerUrls: ["https://sepolia.arbiscan.io"]
            }
          ]
        });
      } catch {
        // Non-fatal: wallet can switch when signing check-in proof
      }
    }
  }
}

async function resolveUniversalProviderAddress(
  wcProvider: UniversalProviderLike
): Promise<string | null> {
  const sessionAccount = extractCaip10EvmAddress(wcProvider);
  if (sessionAccount) {
    return sessionAccount;
  }
  try {
    const accountsRes = await wcProvider.request({ method: "eth_accounts" });
    if (
      Array.isArray(accountsRes) &&
      typeof accountsRes[0] === "string" &&
      accountsRes[0].trim().length > 0
    ) {
      return accountsRes[0].trim();
    }
  } catch {
    // Fall through to enable()
  }
  if (typeof wcProvider.enable === "function") {
    try {
      const enabled = await wcProvider.enable();
      if (
        Array.isArray(enabled) &&
        typeof enabled[0] === "string" &&
        enabled[0].trim().length > 0
      ) {
        return enabled[0].trim();
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function detectPlatformOs(overrideOs?: string): Promise<string> {
  if (typeof overrideOs === "string" && overrideOs.trim().length > 0) {
    return overrideOs.trim().toLowerCase();
  }
  if (typeof customPlatformOs === "string" && customPlatformOs.trim().length > 0) {
    return customPlatformOs.trim().toLowerCase();
  }
  try {
    const rn = await loadReactNativeModule();
    if (typeof rn.Platform?.OS === "string" && rn.Platform.OS.trim().length > 0) {
      return rn.Platform.OS.trim().toLowerCase();
    }
  } catch {
    // Non-fatal in pure Node/Vitest environments
  }
  return "unknown";
}

function detachSubscription(sub: unknown): void {
  if (typeof sub === "function") {
    try {
      (sub as () => void)();
    } catch {
      // Non-fatal
    }
    return;
  }
  if (
    typeof sub === "object" &&
    sub !== null &&
    "remove" in sub &&
    typeof (sub as { readonly remove?: unknown }).remove === "function"
  ) {
    try {
      (sub as { readonly remove: () => void }).remove();
    } catch {
      // Non-fatal
    }
  }
}

async function connectViaNativeUniversalProvider(
  projectId: string,
  buildLaunchUri: (wcUri: string) => string,
  providerName: "MetaMask" | "WalletConnect",
  options?: {
    readonly onDisplayUri?: (uri: string) => void;
    readonly platformOs?: string;
    readonly pairingTimeoutMs?: number;
  }
): Promise<ExternalWalletConnection> {
  const platformOs = await detectPlatformOs(options?.platformOs);
  const wcProvider = await createOrReuseUniversalProvider(projectId);
  if (!wcProvider) {
    throw new AuthError(
      providerName === "WalletConnect"
        ? "WalletConnect v2 provider is unavailable in this environment."
        : "MetaMask provider is unavailable. Install MetaMask or open the app inside the MetaMask browser."
    );
  }

  let deepLinkError: Error | null = null;
  let rejectLinkPromise!: (err: Error) => void;
  const linkFailurePromise = new Promise<never>((_resolve, reject) => {
    rejectLinkPromise = reject;
  });

  let resolveForegroundSession!: () => void;
  const foregroundSessionPromise = new Promise<void>((resolve) => {
    resolveForegroundSession = resolve;
  });

  let pairingTimer: ReturnType<typeof setTimeout> | null = null;
  let foregroundRecheckTimer: ReturnType<typeof setTimeout> | null = null;
  let appStateSubscription: unknown = null;
  let settled = false;

  const pairingTimeoutMs =
    typeof options?.pairingTimeoutMs === "number" &&
    Number.isFinite(options.pairingTimeoutMs) &&
    options.pairingTimeoutMs > 0
      ? options.pairingTimeoutMs
      : DEFAULT_WC_PAIRING_TIMEOUT_MS;

  activeWalletConnectAbort = () => {
    const cancelErr = new AuthError("WalletConnect pairing was cancelled.");
    deepLinkError = cancelErr;
    try {
      wcProvider.abortPairingAttempt?.();
    } catch {
      // Non-fatal
    }
    rejectLinkPromise(cancelErr);
  };

  const checkSessionApprovalOnResume = (): void => {
    if (settled) {
      return;
    }
    if (extractCaip10EvmAddress(wcProvider)) {
      settled = true;
      resolveForegroundSession();
      return;
    }
    if (foregroundRecheckTimer !== null) {
      clearTimeout(foregroundRecheckTimer);
    }
    foregroundRecheckTimer = setTimeout(() => {
      foregroundRecheckTimer = null;
      if (!settled && extractCaip10EvmAddress(wcProvider)) {
        settled = true;
        resolveForegroundSession();
      }
    }, FOREGROUND_SESSION_RECHECK_MS);
  };

  if (platformOs !== "web") {
    const rn = tryRequireReactNativeSync();
    if (typeof rn?.AppState?.addEventListener === "function") {
      try {
        appStateSubscription = rn.AppState.addEventListener(
          "change",
          (nextState: string) => {
            if (nextState === "active") {
              checkSessionApprovalOnResume();
            }
          }
        );
      } catch {
        // Non-fatal in pure Node/Vitest or web runtimes
      }
    }
  }

  const abortWithError = (authErr: AuthError): void => {
    deepLinkError = authErr;
    try {
      wcProvider.abortPairingAttempt?.();
    } catch {
      // Non-fatal
    }
    rejectLinkPromise(authErr);
  };

  const handleDisplayUri = (rawUri: string): void => {
    if (typeof rawUri !== "string" || rawUri.trim().length === 0) {
      return;
    }
    const trimmedUri = rawUri.trim();
    if (platformOs === "web") {
      options?.onDisplayUri?.(trimmedUri);
      return;
    }

    const targetUri = buildLaunchUri(trimmedUri);
    void (async () => {
      if (providerName === "WalletConnect") {
        const hasWalletApp = await canOpenDeepLinkUrl("wc:");
        if (!hasWalletApp) {
          if (options?.onDisplayUri) {
            options.onDisplayUri(trimmedUri);
            return;
          }
          abortWithError(
            new AuthError(
              "No mobile WalletConnect wallet app was detected on this device."
            )
          );
          return;
        }
      }

      try {
        await openDeepLinkUrl(targetUri);
      } catch (err: unknown) {
        if (providerName === "WalletConnect" && options?.onDisplayUri) {
          options.onDisplayUri(trimmedUri);
          return;
        }
        abortWithError(
          new AuthError(
            toAuthErrorMessage(
              err,
              `Unable to launch ${providerName} via deep link.`
            )
          )
        );
      }
    })();
  };

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    pairingTimer = setTimeout(() => {
      const timeoutErr = new AuthError(
        `${providerName} pairing timed out or was rejected by the wallet app. Please try again.`
      );
      deepLinkError = timeoutErr;
      try {
        wcProvider.abortPairingAttempt?.();
      } catch {
        // Non-fatal
      }
      reject(timeoutErr);
    }, pairingTimeoutMs);
  });

  wcProvider.on("display_uri", handleDisplayUri);
  try {
    const connectPromise = wcProvider.connect({
      optionalNamespaces: {
        eip155: {
          methods: [
            "eth_sendTransaction",
            "personal_sign",
            "eth_signTypedData_v4",
            "eth_signTypedData",
            "wallet_switchEthereumChain",
            "wallet_addEthereumChain"
          ],
          chains: [ARBITRUM_SEPOLIA_CAIP2, "eip155:1"],
          events: ["chainChanged", "accountsChanged"]
        }
      }
    });

    await Promise.race([
      connectPromise,
      foregroundSessionPromise,
      linkFailurePromise,
      timeoutPromise
    ]);
    settled = true;
    if (deepLinkError) {
      throw deepLinkError;
    }
  } catch (err) {
    settled = true;
    if (err instanceof AuthError) {
      throw err;
    }
    throw new AuthError(
      toAuthErrorMessage(err, `${providerName} connection failed.`)
    );
  } finally {
    settled = true;
    activeWalletConnectAbort = null;
    if (pairingTimer !== null) {
      clearTimeout(pairingTimer);
      pairingTimer = null;
    }
    if (foregroundRecheckTimer !== null) {
      clearTimeout(foregroundRecheckTimer);
      foregroundRecheckTimer = null;
    }
    detachSubscription(appStateSubscription);
    if (typeof wcProvider.off === "function") {
      wcProvider.off("display_uri", handleDisplayUri);
    } else if (typeof wcProvider.removeListener === "function") {
      wcProvider.removeListener("display_uri", handleDisplayUri);
    }
  }

  const rawAddress = await resolveUniversalProviderAddress(wcProvider);
  if (!rawAddress) {
    throw new AuthError(
      `${providerName} did not return a valid EVM wallet address.`
    );
  }

  await tryEnsureArbitrumSepoliaChain(wcProvider);
  if (sessionIncludesArbitrumSepolia(wcProvider)) {
    try {
      wcProvider.setDefaultChain?.(ARBITRUM_SEPOLIA_CAIP2);
    } catch {
      // Non-fatal: per-request chainId argument still scopes RPC calls
    }
  }

  return {
    address: rawAddress,
    provider: wrapUniversalProviderAsEip1193(wcProvider)
  };
}

async function connectMetaMaskConnection(options?: {
  readonly adapter?: MetaMaskAdapter;
  readonly projectId?: string;
  readonly onDisplayUri?: (uri: string) => void;
  readonly platformOs?: string;
}): Promise<ExternalWalletConnection> {
  const adapter =
    options?.adapter !== undefined ? options.adapter : customMetaMaskAdapter;

  if (adapter) {
    try {
      return await adapter.connect();
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      throw new AuthError(
        toAuthErrorMessage(err, "MetaMask connection failed.")
      );
    }
  }

  const provider = resolveGlobalEthereumProvider();
  if (provider) {
    let accountsResult: unknown;
    try {
      accountsResult = await provider.request({
        method: "eth_requestAccounts"
      });
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      throw new AuthError(
        toAuthErrorMessage(err, "MetaMask account connection was rejected.")
      );
    }

    const firstAccount = Array.isArray(accountsResult)
      ? accountsResult[0]
      : undefined;
    if (typeof firstAccount !== "string") {
      throw new AuthError(
        "MetaMask did not return a valid EVM wallet address."
      );
    }

    return {
      address: firstAccount,
      provider
    };
  }

  if (customMetaMaskAdapter === null) {
    throw new AuthError(
      "MetaMask provider is unavailable. Install MetaMask or open the app inside the MetaMask browser."
    );
  }

  const projectId = options?.projectId?.trim() || getWalletConnectProjectId();
  if (!projectId) {
    throw new AuthError(
      "MetaMask provider is unavailable. Install MetaMask, open the app inside the MetaMask browser, or configure EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID for MetaMask Mobile."
    );
  }

  return await connectViaNativeUniversalProvider(
    projectId,
    buildMetaMaskWalletConnectDeepLink,
    "MetaMask",
    {
      onDisplayUri: options?.onDisplayUri,
      platformOs: options?.platformOs
    }
  );
}

async function connectWalletConnectConnection(options?: {
  readonly projectId?: string;
  readonly adapter?: WalletConnectAdapter;
  readonly onDisplayUri?: (uri: string) => void;
  readonly platformOs?: string;
  readonly pairingTimeoutMs?: number;
}): Promise<ExternalWalletConnection> {
  const projectId = options?.projectId?.trim() || getWalletConnectProjectId();
  if (!projectId) {
    throw new AuthError(
      "WalletConnect Project ID is not configured. Set EXPO_PUBLIC_WALLETCONNECT_PROJECT_ID to connect."
    );
  }

  const adapter =
    options?.adapter !== undefined
      ? options.adapter
      : customWalletConnectAdapter;
  if (adapter === null) {
    throw new AuthError(
      "WalletConnect v2 provider is unavailable in this environment."
    );
  }

  if (adapter !== undefined) {
    try {
      return options?.onDisplayUri
        ? await adapter.connect(projectId, options.onDisplayUri)
        : await adapter.connect(projectId);
    } catch (err) {
      if (err instanceof AuthError) {
        throw err;
      }
      throw new AuthError(
        toAuthErrorMessage(err, "WalletConnect connection failed.")
      );
    }
  }

  return await connectViaNativeUniversalProvider(
    projectId,
    (uri) => uri,
    "WalletConnect",
    {
      onDisplayUri: options?.onDisplayUri,
      platformOs: options?.platformOs,
      pairingTimeoutMs: options?.pairingTimeoutMs
    }
  );
}

/**
 * Connects an external MetaMask / injected EIP-1193 wallet and persists a
 * strictly non-biometric `metamask` session backed by an EIP-1193 signer.
 * On native mobile runtimes where `window.ethereum` is absent, falls back to
 * launching MetaMask Mobile via WalletConnect v2 deep-linking when configured.
 */
export async function signInWithMetaMask(
  options?: MetaMaskSignInOptions
): Promise<AuthSignInResult> {
  const connection = await connectMetaMaskConnection({
    adapter: options?.adapter,
    projectId: options?.projectId,
    onDisplayUri: options?.onDisplayUri,
    platformOs: options?.platformOs
  });

  const validatedAddress = validateNonZeroEvmAddress(
    connection.address,
    "MetaMask did not return a valid EVM wallet address."
  );

  const sessionPayload: AuthSessionMetadata = {
    authMethod: "metamask",
    accountId: validatedAddress,
    displayLabel: `MetaMask (${formatShortAddress(validatedAddress)})`,
    walletAddress: validatedAddress,
    signedInAtMs: options?.nowMs ?? Date.now()
  };

  const targetStorage = await resolveAuthStorage(options?.storage);
  const session = await savePersistedAuthSession(sessionPayload, targetStorage);
  const signer = connection.provider
    ? createEip1193Signer(validatedAddress, connection.provider)
    : null;

  return {
    session,
    wallet: null,
    signer,
    walletAddress: validatedAddress,
    mode: "live",
    oauthUrl: null
  };
}

/**
 * Connects an external wallet over WalletConnect v2 using the configured or
 * explicitly provided Project ID and persists a `walletconnect` session.
 */
export async function signInWithWalletConnect(
  options?: WalletConnectSignInOptions
): Promise<AuthSignInResult> {
  const connection = await connectWalletConnectConnection({
    projectId: options?.projectId,
    adapter: options?.adapter,
    onDisplayUri: options?.onDisplayUri,
    platformOs: options?.platformOs,
    pairingTimeoutMs: options?.pairingTimeoutMs
  });

  const validatedAddress = validateNonZeroEvmAddress(
    connection.address,
    "WalletConnect did not return a valid EVM wallet address."
  );

  const sessionPayload: AuthSessionMetadata = {
    authMethod: "walletconnect",
    accountId: validatedAddress,
    displayLabel: `WalletConnect (${formatShortAddress(validatedAddress)})`,
    walletAddress: validatedAddress,
    signedInAtMs: options?.nowMs ?? Date.now()
  };

  const targetStorage = await resolveAuthStorage(options?.storage);
  const session = await savePersistedAuthSession(sessionPayload, targetStorage);
  const signer = connection.provider
    ? createEip1193Signer(validatedAddress, connection.provider)
    : null;

  return {
    session,
    wallet: null,
    signer,
    walletAddress: validatedAddress,
    mode: "live",
    oauthUrl: null
  };
}

/**
 * Silently attempts to restore a live external EIP-1193 `Signer` on cold-start
 * boot without opening interactive wallet prompts or deep links.
 * Returns `null` if no matching live account session is available so callers
 * can cleanly drop stale external sessions back to the login screen.
 */
export async function restoreExternalWalletSignerOnBoot(
  session: AuthSessionMetadata,
  options?: {
    readonly metaMaskAdapter?: MetaMaskAdapter | null;
    readonly walletConnectAdapter?: WalletConnectAdapter | null;
    readonly projectId?: string;
    readonly timeoutMs?: number;
  }
): Promise<Signer | null> {
  if (
    session.authMethod !== "metamask" &&
    session.authMethod !== "walletconnect"
  ) {
    return null;
  }

  const expectedAddress = session.walletAddress;
  const expectedLower = expectedAddress.toLowerCase();

  if (session.authMethod === "metamask") {
    const mmAdapter =
      options?.metaMaskAdapter !== undefined
        ? options.metaMaskAdapter
        : customMetaMaskAdapter;
    if (mmAdapter === null) {
      return null;
    }
    if (mmAdapter && typeof mmAdapter.restoreSession === "function") {
      try {
        const restored = await mmAdapter.restoreSession(expectedAddress);
        if (
          restored?.provider &&
          restored.address.trim().toLowerCase() === expectedLower
        ) {
          return createEip1193Signer(expectedAddress, restored.provider);
        }
      } catch {
        return null;
      }
      return null;
    }

    const injected = resolveGlobalEthereumProvider();
    if (injected) {
      try {
        const silentAccounts = await injected.request({
          method: "eth_accounts"
        });
        if (
          Array.isArray(silentAccounts) &&
          silentAccounts.some(
            (addr) =>
              typeof addr === "string" &&
              addr.trim().toLowerCase() === expectedLower
          )
        ) {
          return createEip1193Signer(expectedAddress, injected);
        }
      } catch {
        // Fall through to check persisted WalletConnect session
      }
    }
  }

  if (session.authMethod === "walletconnect") {
    const wcAdapter =
      options?.walletConnectAdapter !== undefined
        ? options.walletConnectAdapter
        : customWalletConnectAdapter;
    if (wcAdapter === null) {
      return null;
    }
    if (wcAdapter && typeof wcAdapter.restoreSession === "function") {
      const projectId = options?.projectId?.trim() || getWalletConnectProjectId();
      if (!projectId) {
        return null;
      }
      try {
        const restored = await wcAdapter.restoreSession(
          projectId,
          expectedAddress
        );
        if (
          restored?.provider &&
          restored.address.trim().toLowerCase() === expectedLower
        ) {
          return createEip1193Signer(expectedAddress, restored.provider);
        }
      } catch {
        return null;
      }
      return null;
    }
  }

  const projectId = options?.projectId?.trim() || getWalletConnectProjectId();
  if (!projectId) {
    return null;
  }

  const timeoutMs = options?.timeoutMs ?? BOOT_RESTORE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const wcProvider = await Promise.race<UniversalProviderLike | null>([
      createOrReuseUniversalProvider(projectId),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      })
    ]);
    if (!wcProvider || !wcProvider.session) {
      return null;
    }
    const restoredAddr = extractCaip10EvmAddress(wcProvider);
    if (!restoredAddr || restoredAddr.toLowerCase() !== expectedLower) {
      return null;
    }
    if (sessionIncludesArbitrumSepolia(wcProvider)) {
      try {
        wcProvider.setDefaultChain?.(ARBITRUM_SEPOLIA_CAIP2);
      } catch {
        // Non-fatal
      }
    }
    return createEip1193Signer(
      expectedAddress,
      wrapUniversalProviderAsEip1193(wcProvider)
    );
  } catch {
    return null;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

const SUPABASE_WEB_STORAGE_KEY_REGEX = /^sb-.*-(auth-token|code-verifier)$/i;

function isEphemeralWebAuthStorageKey(key: string): boolean {
  return (
    key === AUTH_SESSION_STORAGE_KEY ||
    key === "supabase.auth.token" ||
    SUPABASE_WEB_STORAGE_KEY_REGEX.test(key) ||
    key.startsWith("wc@2:")
  );
}

function clearWebAuthSessionStorageKeys(): void {
  if (typeof window === "undefined") {
    return;
  }
  const webStorages: (Storage | undefined)[] = [];
  try {
    webStorages.push(window.localStorage);
  } catch {
    // Ignore restricted localStorage access
  }
  try {
    webStorages.push(window.sessionStorage);
  } catch {
    // Ignore restricted sessionStorage access
  }

  for (const store of webStorages) {
    if (!store || typeof store.length !== "number" || typeof store.key !== "function") {
      continue;
    }
    const keysToRemove: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (typeof k === "string" && isEphemeralWebAuthStorageKey(k)) {
        keysToRemove.push(k);
      }
    }
    for (const key of keysToRemove) {
      try {
        store.removeItem(key);
      } catch {
        // Non-fatal
      }
    }
  }
}

/**
 * Signs out the active auth session while preserving the persistent wallet,
 * vault secret, biometrics, weight logs, plans, and governance config.
 */
export async function signOutSession(options?: {
  readonly storage?: AuthSessionStorage;
  readonly walletConnectAdapter?: WalletConnectAdapter | null;
}): Promise<void> {
  cancelActiveExternalWalletRpc("Sign-out cancelled pending wallet request.");
  cancelActiveWalletConnectPairing();

  const wcAdapter = options?.walletConnectAdapter ?? customWalletConnectAdapter;
  if (wcAdapter && typeof wcAdapter.disconnect === "function") {
    try {
      await wcAdapter.disconnect();
    } catch {
      // Non-fatal if WalletConnect relay disconnect fails
    }
  }

  if (activeUniversalProvider) {
    const providerToDisconnect = activeUniversalProvider;
    activeUniversalProvider = null;
    activeUniversalProviderProjectId = null;
    if (typeof providerToDisconnect.disconnect === "function") {
      try {
        await providerToDisconnect.disconnect();
      } catch {
        // Non-fatal if WalletConnect relay disconnect fails
      }
    }
  }

  const client = getSupabaseClient();
  if (client) {
    try {
      if (typeof client.auth?.signOut === "function") {
        await client.auth.signOut();
      }
    } catch {
      // Non-fatal if remote Supabase sign-out fails or device is offline
    }
  }

  pendingGoogleOAuthAttempt = false;
  activeGoogleSignInCalls = 0;
  oauthCallbackGeneration = 0;
  oauthCallbackActivityWaiters.clear();
  inFlightOAuthExchanges.clear();
  completedOAuthExchanges.clear();
  await clearPersistedAuthSession(options?.storage);

  if (!options?.storage) {
    try {
      if (typeof AsyncStorage?.removeItem === "function") {
        await AsyncStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
      }
    } catch {
      // Best-effort AsyncStorage cleanup
    }
    clearWebAuthSessionStorageKeys();
  }
}
