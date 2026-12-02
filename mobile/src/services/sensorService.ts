export type StepSource = "hardware" | "manual-fallback";
export type StepCountSource = StepSource;

export interface TodayStepCountResult {
  readonly steps: number;
  readonly source: StepSource;
}

export interface PedometerPermissionResponse {
  readonly status?: string;
  readonly granted?: boolean;
}

export interface PedometerSubscription {
  remove(): void;
}

export interface PedometerAdapter {
  isAvailableAsync(): Promise<boolean>;
  getStepCountAsync?(start: Date, end: Date): Promise<{ readonly steps: number }>;
  watchStepCount?: (
    callback: (result: { readonly steps: number }) => void
  ) => PedometerSubscription;
  getPermissionsAsync?: () => Promise<PedometerPermissionResponse>;
  requestPermissionsAsync?: () => Promise<PedometerPermissionResponse>;
}

export interface LiveStepSubscriptionOptions {
  /** Previously persisted same-day hardware step total (from DailyEphemeralLogBuffer). */
  readonly baselineHardwareSteps?: number;
  /** Invoked whenever incremental hardware deltas advance today's total. */
  readonly onStepUpdate: (totalSteps: number, deltaSteps: number) => void;
  /**
   * Optional millisecond window after listener registration during which an
   * immediate initial-attach `steps <= 1` sensor tick (Android `TYPE_STEP_COUNTER`
   * attach artifact) is absorbed into the baseline instead of counted as +1.
   * Defaults to 1000ms.
   */
  readonly attachGuardWindowMs?: number;
}

const DEFAULT_INITIAL_ATTACH_GUARD_MS = 1000;

export interface LiveStepSubscriptionHandle {
  readonly source: StepSource;
  readonly mode: "live-watcher" | "manual-fallback";
  readonly initialSteps: number;
  readonly unsubscribe: () => void;
}

let customPedometerAdapter: PedometerAdapter | null | undefined = undefined;

/**
 * Injects a custom PedometerAdapter for deterministic unit testing (pass null
 * to simulate unavailable hardware or undefined to restore dynamic loading).
 */
export function setPedometerAdapterForTesting(
  adapter: PedometerAdapter | null | undefined
): void {
  customPedometerAdapter = adapter;
}

/**
 * Restores default dynamic `expo-sensors` loading behavior.
 */
export function resetPedometerAdapterForTesting(): void {
  customPedometerAdapter = undefined;
}

function isPedometerAdapterLike(candidate: unknown): candidate is PedometerAdapter {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  const record = candidate as Record<string, unknown>;
  return (
    typeof record.isAvailableAsync === "function" &&
    (typeof record.getStepCountAsync === "function" ||
      typeof record.watchStepCount === "function")
  );
}

async function resolvePedometerAdapter(): Promise<PedometerAdapter | null> {
  if (customPedometerAdapter !== undefined) {
    return customPedometerAdapter;
  }

  try {
    const mod = (await import("expo-sensors")) as {
      readonly Pedometer?: unknown;
      readonly default?: { readonly Pedometer?: unknown };
    };
    const candidate = mod.Pedometer ?? mod.default?.Pedometer;
    if (isPedometerAdapterLike(candidate)) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeFallbackSteps(fallbackSteps?: number): number {
  if (
    typeof fallbackSteps === "number" &&
    Number.isFinite(fallbackSteps) &&
    fallbackSteps > 0
  ) {
    return Math.round(fallbackSteps);
  }
  return 0;
}

function isPermissionGranted(
  response: PedometerPermissionResponse | null | undefined
): boolean {
  if (!response) {
    return false;
  }
  if (typeof response.granted === "boolean") {
    return response.granted;
  }
  return response.status === "granted";
}

async function ensurePedometerPermission(
  adapter: PedometerAdapter
): Promise<boolean> {
  if (typeof adapter.getPermissionsAsync === "function") {
    const currentPerm = await adapter.getPermissionsAsync();
    if (!isPermissionGranted(currentPerm)) {
      if (typeof adapter.requestPermissionsAsync !== "function") {
        return false;
      }
      const requestedPerm = await adapter.requestPermissionsAsync();
      if (!isPermissionGranted(requestedPerm)) {
        return false;
      }
    }
    return true;
  }

  if (typeof adapter.requestPermissionsAsync === "function") {
    const requestedPerm = await adapter.requestPermissionsAsync();
    return isPermissionGranted(requestedPerm);
  }

  return true;
}

/**
 * Safely checks whether hardware step counting (`Pedometer.isAvailableAsync`)
 * is supported and enabled in the current environment. Returns `false` on web,
 * Node, CI, or unsupported devices without throwing.
 */
export async function isPedometerAvailable(): Promise<boolean> {
  const adapter = await resolvePedometerAdapter();
  if (!adapter) {
    return false;
  }
  try {
    return Boolean(await adapter.isAvailableAsync());
  } catch {
    return false;
  }
}

/**
 * Fetches today's local step count (midnight local time through now) from the
 * device hardware pedometer when available and permitted, falling back cleanly
 * to `manual-fallback` on web, CI, Android (where date-range queries are
 * unsupported in Expo Go), permission denial, or sensor errors.
 *
 * Raw step counts remain strictly on-device.
 */
export async function getTodayStepCount(
  fallbackSteps: number = 0
): Promise<TodayStepCountResult> {
  const safeFallback = normalizeFallbackSteps(fallbackSteps);
  const adapter = await resolvePedometerAdapter();
  if (!adapter || typeof adapter.getStepCountAsync !== "function") {
    return { steps: safeFallback, source: "manual-fallback" };
  }

  try {
    const available = await adapter.isAvailableAsync();
    if (!available) {
      return { steps: safeFallback, source: "manual-fallback" };
    }

    const permitted = await ensurePedometerPermission(adapter);
    if (!permitted) {
      return { steps: safeFallback, source: "manual-fallback" };
    }

    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0
    );

    const reading = await adapter.getStepCountAsync(startOfToday, now);
    if (
      typeof reading?.steps !== "number" ||
      !Number.isFinite(reading.steps) ||
      reading.steps < 0
    ) {
      return { steps: safeFallback, source: "manual-fallback" };
    }

    const roundedSteps = Math.round(reading.steps);
    return {
      steps: roundedSteps === 0 ? 0 : roundedSteps,
      source: "hardware"
    };
  } catch {
    return { steps: safeFallback, source: "manual-fallback" };
  }
}

/**
 * Subscribes to live incremental hardware pedometer updates via
 * `Pedometer.watchStepCount` (critical for Android / Expo Go where
 * `getStepCountAsync(start, end)` is unsupported).
 *
 * Computes strictly non-negative incremental deltas (`Math.max(0, steps - lastWatcherSteps)`)
 * so cumulative watcher reports are never double-counted, and layers them atop
 * today's persisted hardware step baseline.
 */
export async function subscribeHardwareStepCount(
  options: LiveStepSubscriptionOptions
): Promise<LiveStepSubscriptionHandle> {
  const safeBaseline = normalizeFallbackSteps(options.baselineHardwareSteps);
  const noopUnsubscribe = (): void => undefined;
  const fallbackHandle: LiveStepSubscriptionHandle = {
    source: "manual-fallback",
    mode: "manual-fallback",
    initialSteps: safeBaseline,
    unsubscribe: noopUnsubscribe
  };

  const adapter = await resolvePedometerAdapter();
  if (!adapter || typeof adapter.watchStepCount !== "function") {
    return fallbackHandle;
  }

  try {
    const available = await adapter.isAvailableAsync();
    if (!available) {
      return fallbackHandle;
    }

    const permitted = await ensurePedometerPermission(adapter);
    if (!permitted) {
      return fallbackHandle;
    }

    let active = true;
    let lastWatcherSteps = 0;
    let totalSteps = safeBaseline;
    let hasProcessedFirstEvent = false;
    const subscribedAtMs = Date.now();
    const attachGuardWindowMs =
      typeof options.attachGuardWindowMs === "number" &&
      Number.isFinite(options.attachGuardWindowMs) &&
      options.attachGuardWindowMs >= 0
        ? options.attachGuardWindowMs
        : DEFAULT_INITIAL_ATTACH_GUARD_MS;

    const subscription = adapter.watchStepCount((reading) => {
      if (!active) {
        return;
      }
      if (
        typeof reading?.steps !== "number" ||
        !Number.isFinite(reading.steps) ||
        reading.steps < 0
      ) {
        return;
      }
      const reported = Math.round(reading.steps);
      if (!hasProcessedFirstEvent) {
        hasProcessedFirstEvent = true;
        if (
          reported <= 1 &&
          attachGuardWindowMs > 0 &&
          Date.now() - subscribedAtMs <= attachGuardWindowMs
        ) {
          // Android TYPE_STEP_COUNTER / expo-sensors emits an immediate cached
          // attach tick (`steps: 0` or `steps: 1`) on listener registration.
          // Absorb it as the starting offset so refreshes/remounts never add +1.
          lastWatcherSteps = Math.max(lastWatcherSteps, reported);
          return;
        }
      }
      const delta = Math.max(0, reported - lastWatcherSteps);
      if (reported > lastWatcherSteps) {
        lastWatcherSteps = reported;
      }
      if (delta > 0) {
        totalSteps += delta;
        options.onStepUpdate(totalSteps, delta);
      }
    });

    return {
      source: "hardware",
      mode: "live-watcher",
      initialSteps: safeBaseline,
      unsubscribe: () => {
        if (!active) {
          return;
        }
        active = false;
        try {
          subscription?.remove?.();
        } catch {
          // Ignore native listener teardown errors
        }
      }
    };
  } catch {
    return fallbackHandle;
  }
}
