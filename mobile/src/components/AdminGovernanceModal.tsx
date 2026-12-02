import { Address } from "@dehealth/shared";
import React, { useEffect, useRef, useState } from "react";
import {
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import {
  fetchLiveL2InspectorStatus,
  getArbiscanAddressUrl,
  getRewardGateAddress,
  getTokenAddress,
  isL2Configured,
  L2InspectorStatus
} from "../services/l2ContractService";
import {
  DEFAULT_GOVERNANCE_CONFIG,
  GovernanceConfig,
  GovernanceConfigSchema,
  isValidUserGovernancePin,
  MAX_DAILY_STEP_GOAL,
  MAX_FATIGUE_SCALING_MULTIPLIER,
  MAX_INACTIVITY_THRESHOLD_HOURS,
  MIN_DAILY_STEP_GOAL,
  MIN_FATIGUE_SCALING_MULTIPLIER,
  MIN_INACTIVITY_THRESHOLD_HOURS,
  resolveGovernancePinMode,
  setGovernancePin,
  verifyGovernancePin
} from "../storage/governanceStorage";
import { SecureKeyStore } from "../storage/vaultKeyProvider";
import { ThemeTokens, useTheme } from "../theme";
import { AppIcon } from "./AppIcon";

export interface GovernanceValidationResult {
  readonly isValid: boolean;
  readonly error: string | null;
  readonly config?: GovernanceConfig;
}

/**
 * Validates raw string inputs for protocol governance parameters against
 * strict integer/finite bounds.
 */
export function validateGovernanceInput(
  inactivityHoursStr: string,
  fatigueMultiplierStr: string,
  dailyStepGoalStr: string
): GovernanceValidationResult {
  const trimmedHours = inactivityHoursStr.trim();
  const parsedHours = Number(trimmedHours);
  if (
    trimmedHours === "" ||
    !Number.isInteger(parsedHours) ||
    parsedHours < MIN_INACTIVITY_THRESHOLD_HOURS ||
    parsedHours > MAX_INACTIVITY_THRESHOLD_HOURS
  ) {
    return {
      isValid: false,
      error: `Inactivity threshold must be a whole number between ${MIN_INACTIVITY_THRESHOLD_HOURS} and ${MAX_INACTIVITY_THRESHOLD_HOURS} hours.`
    };
  }

  const trimmedMultiplier = fatigueMultiplierStr.trim();
  const parsedMultiplier = Number(trimmedMultiplier);
  if (
    trimmedMultiplier === "" ||
    !Number.isFinite(parsedMultiplier) ||
    parsedMultiplier < MIN_FATIGUE_SCALING_MULTIPLIER ||
    parsedMultiplier > MAX_FATIGUE_SCALING_MULTIPLIER
  ) {
    return {
      isValid: false,
      error: `Fatigue scaling multiplier must be between ${MIN_FATIGUE_SCALING_MULTIPLIER.toFixed(2)} and ${MAX_FATIGUE_SCALING_MULTIPLIER.toFixed(2)}.`
    };
  }

  const trimmedSteps = dailyStepGoalStr.trim();
  const parsedSteps = Number(trimmedSteps);
  if (
    trimmedSteps === "" ||
    !Number.isInteger(parsedSteps) ||
    parsedSteps < MIN_DAILY_STEP_GOAL ||
    parsedSteps > MAX_DAILY_STEP_GOAL
  ) {
    return {
      isValid: false,
      error: `Daily step goal must be a whole number between ${MIN_DAILY_STEP_GOAL} and ${MAX_DAILY_STEP_GOAL} steps.`
    };
  }

  const candidate: GovernanceConfig = {
    inactivityThresholdHours: parsedHours,
    fatigueScalingMultiplier: Number(parsedMultiplier.toFixed(4)),
    dailyStepGoal: parsedSteps
  };

  const parsed = GovernanceConfigSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      isValid: false,
      error: parsed.error.issues[0]?.message ?? "Invalid governance parameters."
    };
  }

  return {
    isValid: true,
    error: null,
    config: parsed.data
  };
}

export type GovernanceModalPinUiMode = "loading" | "setup" | "unlock";

export interface GovernanceUnlockResult {
  readonly unlocked: boolean;
  readonly error: string | null;
}

/**
 * Validates an admin PIN candidate against `.env` override or `SecureKeyStore`
 * for unlocking governance parameter edits.
 */
export async function attemptGovernanceUnlock(
  pinInput: string,
  keyStore?: SecureKeyStore
): Promise<GovernanceUnlockResult> {
  const trimmed = typeof pinInput === "string" ? pinInput.trim() : "";
  if (trimmed.length === 0) {
    return {
      unlocked: false,
      error: "Invalid governance PIN. Parameter editing remains locked."
    };
  }
  try {
    const mode = await resolveGovernancePinMode(keyStore);
    if (mode === "unset") {
      return {
        unlocked: false,
        error:
          "No governance PIN is configured yet. Create a 4–8 digit PIN first."
      };
    }
    const verified = await verifyGovernancePin(trimmed, keyStore);
    if (verified) {
      return { unlocked: true, error: null };
    }
    return {
      unlocked: false,
      error: "Invalid governance PIN. Parameter editing remains locked."
    };
  } catch (err: unknown) {
    return {
      unlocked: false,
      error:
        err instanceof Error
          ? err.message
          : "Unable to verify governance PIN. Parameter editing remains locked."
    };
  }
}

/**
 * Validates, confirms, and persists a new 4–8 digit governance PIN into
 * on-device `SecureKeyStore`, unlocking governance edits upon success.
 */
export async function attemptGovernancePinSetup(
  pinInput: string,
  keyStore?: SecureKeyStore,
  confirmPinInput?: string
): Promise<GovernanceUnlockResult> {
  const trimmed = typeof pinInput === "string" ? pinInput.trim() : "";
  if (!isValidUserGovernancePin(trimmed)) {
    return {
      unlocked: false,
      error: "Governance PIN must be 4 to 8 digits."
    };
  }
  if (
    confirmPinInput !== undefined &&
    trimmed !== confirmPinInput.trim()
  ) {
    return {
      unlocked: false,
      error: "Governance PINs do not match."
    };
  }
  try {
    await setGovernancePin(trimmed, keyStore);
    return { unlocked: true, error: null };
  } catch (err: unknown) {
    return {
      unlocked: false,
      error:
        err instanceof Error
          ? err.message
          : "Failed to save governance PIN."
    };
  }
}

function buildSynchronousFallbackStatus(): L2InspectorStatus {
  const rewardGateAddress = getRewardGateAddress();
  const tokenAddress = getTokenAddress();
  const liveConfigured = isL2Configured();
  return {
    networkLabel: liveConfigured ? "Arbitrum Sepolia 421614" : "Local Fallback",
    chainId: liveConfigured ? 421614 : null,
    isLiveConfigured: liveConfigured,
    rewardGateAddress,
    tokenAddress,
    rewardGateExplorerUrl: getArbiscanAddressUrl(rewardGateAddress),
    tokenExplorerUrl: getArbiscanAddressUrl(tokenAddress),
    liveNonce: null,
    rpcReachable: false
  };
}

export interface AdminGovernanceModalProps {
  readonly visible: boolean;
  readonly userAddress: Address;
  readonly currentConfig: GovernanceConfig;
  readonly onSaveConfig: (config: GovernanceConfig) => Promise<void> | void;
  readonly onResetDefaults?: () => Promise<void> | void;
  readonly onClose: () => void;
  readonly initialInspectorStatus?: L2InspectorStatus | null;
  readonly loadInspectorStatus?: (
    userAddress: Address
  ) => Promise<L2InspectorStatus>;
  /**
   * Optional initial unlock state (defaults to `false` so edits remain locked
   * behind the local admin PIN in production; used by stateless render tests).
   */
  readonly initialUnlocked?: boolean;
  /**
   * Optional `SecureKeyStore` override for PIN storage/verification in tests.
   */
  readonly pinKeyStore?: SecureKeyStore;
  /**
   * Optional initial PIN UI mode (`"loading" | "setup" | "unlock"`) used by
   * stateless render tests; omitted in production so mode resolves dynamically.
   */
  readonly initialPinMode?: GovernanceModalPinUiMode;
}

export const AdminGovernanceModal: React.FC<AdminGovernanceModalProps> = ({
  visible,
  userAddress,
  currentConfig,
  onSaveConfig,
  onResetDefaults,
  onClose,
  initialInspectorStatus = null,
  loadInspectorStatus,
  initialUnlocked = false,
  pinKeyStore,
  initialPinMode
}) => {
  const { theme } = useTheme();
  const styles = getGovernanceModalStyles(theme);

  const [isUnlocked, setIsUnlocked] = useState<boolean>(initialUnlocked);
  const [pinUiMode, setPinUiMode] = useState<GovernanceModalPinUiMode>(
    initialPinMode ?? (initialUnlocked ? "unlock" : "loading")
  );
  const [pinInput, setPinInput] = useState<string>("");
  const [confirmPinInput, setConfirmPinInput] = useState<string>("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [isPinSubmitting, setIsPinSubmitting] = useState<boolean>(false);
  const authSessionRef = useRef<number>(0);

  const [hoursInput, setHoursInput] = useState<string>(
    String(currentConfig.inactivityThresholdHours)
  );
  const [multiplierInput, setMultiplierInput] = useState<string>(
    currentConfig.fatigueScalingMultiplier.toFixed(2)
  );
  const [stepGoalInput, setStepGoalInput] = useState<string>(
    String(currentConfig.dailyStepGoal)
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const [inspectorStatus, setInspectorStatus] = useState<L2InspectorStatus>(
    () => initialInspectorStatus ?? buildSynchronousFallbackStatus()
  );
  const [isRefreshingStatus, setIsRefreshingStatus] = useState<boolean>(false);

  useEffect(() => {
    setHoursInput(String(currentConfig.inactivityThresholdHours));
    setMultiplierInput(currentConfig.fatigueScalingMultiplier.toFixed(2));
    setStepGoalInput(String(currentConfig.dailyStepGoal));
  }, [currentConfig, visible]);

  useEffect(() => {
    authSessionRef.current += 1;
    const sessionId = authSessionRef.current;

    setFormError(null);
    setSaveNotice(null);
    setPinInput("");
    setConfirmPinInput("");
    setPinError(null);
    setIsPinSubmitting(false);
    setIsUnlocked(initialUnlocked);

    if (!visible) {
      setPinUiMode(initialPinMode ?? (initialUnlocked ? "unlock" : "loading"));
      return;
    }

    if (initialUnlocked) {
      setPinUiMode(initialPinMode ?? "unlock");
      return;
    }

    if (initialPinMode !== undefined) {
      setPinUiMode(initialPinMode);
      return;
    }

    setPinUiMode("loading");
    void (async (): Promise<void> => {
      try {
        const mode = await resolveGovernancePinMode(pinKeyStore);
        if (authSessionRef.current !== sessionId) {
          return;
        }
        setPinUiMode(mode === "unset" ? "setup" : "unlock");
      } catch (err: unknown) {
        if (authSessionRef.current !== sessionId) {
          return;
        }
        setPinUiMode("unlock");
        setPinError(
          err instanceof Error
            ? err.message
            : "Unable to access secure PIN storage."
        );
      }
    })();

    return () => {
      if (authSessionRef.current === sessionId) {
        authSessionRef.current += 1;
      }
    };
  }, [visible, initialUnlocked, initialPinMode, pinKeyStore]);

  const refreshInspector = async (): Promise<void> => {
    setIsRefreshingStatus(true);
    try {
      const fetcher = loadInspectorStatus ?? fetchLiveL2InspectorStatus;
      const nextStatus = await fetcher(userAddress);
      setInspectorStatus(nextStatus);
    } catch {
      setInspectorStatus(buildSynchronousFallbackStatus());
    } finally {
      setIsRefreshingStatus(false);
    }
  };

  useEffect(() => {
    if (!visible) return;
    if (initialInspectorStatus) {
      setInspectorStatus(initialInspectorStatus);
      return;
    }
    void refreshInspector();
  }, [visible, userAddress, initialInspectorStatus]);

  const handleSetupGovernancePin = async (): Promise<void> => {
    if (isPinSubmitting) {
      return;
    }
    const sessionId = authSessionRef.current;
    setIsPinSubmitting(true);
    setPinError(null);
    try {
      const result = await attemptGovernancePinSetup(
        pinInput,
        pinKeyStore,
        confirmPinInput
      );
      if (authSessionRef.current !== sessionId) {
        return;
      }
      setIsUnlocked(result.unlocked);
      setPinError(result.error);
      if (result.unlocked) {
        setPinInput("");
        setConfirmPinInput("");
        setPinUiMode("unlock");
      }
    } finally {
      if (authSessionRef.current === sessionId) {
        setIsPinSubmitting(false);
      }
    }
  };

  const handleUnlockGovernance = async (): Promise<void> => {
    if (isPinSubmitting) {
      return;
    }
    const sessionId = authSessionRef.current;
    setIsPinSubmitting(true);
    setPinError(null);
    try {
      const result = await attemptGovernanceUnlock(pinInput, pinKeyStore);
      if (authSessionRef.current !== sessionId) {
        return;
      }
      setIsUnlocked(result.unlocked);
      setPinError(result.error);
      if (result.unlocked) {
        setPinInput("");
      }
    } finally {
      if (authSessionRef.current === sessionId) {
        setIsPinSubmitting(false);
      }
    }
  };

  const handleSave = async (): Promise<void> => {
    if (!isUnlocked) {
      setFormError(
        "Unlock governance controls with the admin PIN before saving changes."
      );
      return;
    }
    setSaveNotice(null);
    const validation = validateGovernanceInput(
      hoursInput,
      multiplierInput,
      stepGoalInput
    );
    if (!validation.isValid || !validation.config) {
      setFormError(validation.error);
      return;
    }

    setFormError(null);
    setIsSaving(true);
    try {
      await onSaveConfig(validation.config);
      setSaveNotice(
        `Saved parameters (${validation.config.inactivityThresholdHours}h gap, ${validation.config.fatigueScalingMultiplier.toFixed(2)}x scaling, ${validation.config.dailyStepGoal} steps).`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to save governance config.";
      setFormError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async (): Promise<void> => {
    if (!isUnlocked) {
      setFormError(
        "Unlock governance controls with the admin PIN before resetting defaults."
      );
      return;
    }
    setFormError(null);
    setSaveNotice(null);
    setIsSaving(true);
    try {
      setHoursInput(String(DEFAULT_GOVERNANCE_CONFIG.inactivityThresholdHours));
      setMultiplierInput(
        DEFAULT_GOVERNANCE_CONFIG.fatigueScalingMultiplier.toFixed(2)
      );
      setStepGoalInput(String(DEFAULT_GOVERNANCE_CONFIG.dailyStepGoal));
      if (onResetDefaults) {
        await onResetDefaults();
      } else {
        await onSaveConfig(DEFAULT_GOVERNANCE_CONFIG);
      }
      setSaveNotice("Restored default protocol governance parameters.");
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to reset governance config.";
      setFormError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  if (!visible) {
    return null;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.modalContainer}>
          <ScrollView contentContainerStyle={styles.scrollContent}>
            <View style={styles.headerRow}>
              <View style={styles.headerTextCol}>
                <Text style={styles.tag}>ADMIN GOVERNANCE &amp; L2 INSPECTOR</Text>
                <Text style={styles.title}>Protocol Governance &amp; Contract Inspector</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close Governance Inspector"
                style={styles.closeIconBtn}
                onPress={onClose}
              >
                <AppIcon name="x" size={16} color={theme.colors.textSecondary} />
              </Pressable>
            </View>

            {/* Section 1: Governance Parameters */}
            <View style={styles.sectionCard}>
              <View style={styles.inspectorHeaderRow}>
                <Text style={styles.sectionTitle}>Adaptive Rule Parameters</Text>
                <View
                  style={[
                    styles.lockBadge,
                    isUnlocked ? styles.lockBadgeUnlocked : styles.lockBadgeLocked
                  ]}
                >
                  <Text
                    style={[
                      styles.lockBadgeText,
                      isUnlocked
                        ? styles.lockBadgeTextUnlocked
                        : styles.lockBadgeTextLocked
                    ]}
                  >
                    {isUnlocked ? "Unlocked" : "Read-Only"}
                  </Text>
                </View>
              </View>
              <Text style={styles.sectionSub}>
                Encrypted locally on-device. Controls fatigue recovery thresholds and daily step proof eligibility.
              </Text>

              {!isUnlocked ? (
                <View>
                  <View style={styles.readOnlyParamList}>
                    <View style={styles.readOnlyParamRow}>
                      <Text style={styles.readOnlyParamLabel}>
                        Inactivity Threshold Hours
                      </Text>
                      <Text style={styles.readOnlyParamValue}>
                        {currentConfig.inactivityThresholdHours}h
                      </Text>
                    </View>
                    <View style={styles.readOnlyParamRow}>
                      <Text style={styles.readOnlyParamLabel}>
                        Fatigue Scaling Multiplier
                      </Text>
                      <Text style={styles.readOnlyParamValue}>
                        {currentConfig.fatigueScalingMultiplier.toFixed(2)}x
                      </Text>
                    </View>
                    <View style={styles.readOnlyParamRow}>
                      <Text style={styles.readOnlyParamLabel}>
                        Daily Step Goal
                      </Text>
                      <Text style={styles.readOnlyParamValue}>
                        {currentConfig.dailyStepGoal.toLocaleString()} steps
                      </Text>
                    </View>
                  </View>

                  <View style={styles.unlockBox}>
                    {pinUiMode === "loading" ? (
                      <View>
                        <Text style={styles.inputLabel}>
                          Checking Governance PIN
                        </Text>
                        <Text style={styles.unlockHint}>
                          Checking secure PIN configuration...
                        </Text>
                      </View>
                    ) : pinUiMode === "setup" ? (
                      <View>
                        <Text style={styles.inputLabel}>
                          Create Governance PIN
                        </Text>
                        <Text style={styles.unlockHint}>
                          No governance PIN is configured yet. Create a 4–8 digit PIN to protect protocol parameter edits on this device.
                        </Text>
                        <TextInput
                          accessibilityLabel="Create Governance PIN Input"
                          style={styles.textInput}
                          value={pinInput}
                          onChangeText={setPinInput}
                          secureTextEntry
                          keyboardType="number-pad"
                          maxLength={8}
                          placeholder="Enter 4–8 digit PIN"
                          placeholderTextColor="#64748B"
                        />
                        <TextInput
                          accessibilityLabel="Confirm Governance PIN Input"
                          style={styles.textInput}
                          value={confirmPinInput}
                          onChangeText={setConfirmPinInput}
                          secureTextEntry
                          keyboardType="number-pad"
                          maxLength={8}
                          placeholder="Confirm 4–8 digit PIN"
                          placeholderTextColor="#64748B"
                        />

                        {pinError ? (
                          <View style={styles.errorBox}>
                            <Text style={styles.errorText}>{pinError}</Text>
                          </View>
                        ) : null}

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Set Governance PIN Button"
                          disabled={isPinSubmitting}
                          style={[
                            styles.unlockBtn,
                            isPinSubmitting ? styles.btnDisabled : null
                          ]}
                          onPress={() => {
                            void handleSetupGovernancePin();
                          }}
                        >
                          <Text style={styles.unlockBtnText}>
                            {isPinSubmitting
                              ? "Saving PIN..."
                              : "Set Governance PIN & Unlock"}
                          </Text>
                        </Pressable>
                      </View>
                    ) : (
                      <View>
                        <Text style={styles.inputLabel}>
                          Unlock Governance Controls
                        </Text>
                        <Text style={styles.unlockHint}>
                          Parameters are read-only. Enter your governance PIN to edit parameters or reset defaults.
                        </Text>
                        <TextInput
                          accessibilityLabel="Unlock Governance Controls"
                          style={styles.textInput}
                          value={pinInput}
                          onChangeText={setPinInput}
                          secureTextEntry
                          keyboardType="default"
                          placeholder="Enter governance PIN"
                          placeholderTextColor="#64748B"
                        />

                        {pinError ? (
                          <View style={styles.errorBox}>
                            <Text style={styles.errorText}>{pinError}</Text>
                          </View>
                        ) : null}

                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Unlock Governance Controls Button"
                          disabled={isPinSubmitting}
                          style={[
                            styles.unlockBtn,
                            isPinSubmitting ? styles.btnDisabled : null
                          ]}
                          onPress={() => {
                            void handleUnlockGovernance();
                          }}
                        >
                          <Text style={styles.unlockBtnText}>
                            {isPinSubmitting
                              ? "Verifying PIN..."
                              : "Unlock Governance Controls"}
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                </View>
              ) : (
                <View>
                  <Text style={styles.inputLabel}>
                    Inactivity Threshold Hours ({MIN_INACTIVITY_THRESHOLD_HOURS}–{MAX_INACTIVITY_THRESHOLD_HOURS}h)
                  </Text>
                  <TextInput
                    accessibilityLabel="Inactivity Threshold Hours Input"
                    style={styles.textInput}
                    value={hoursInput}
                    onChangeText={setHoursInput}
                    keyboardType="numeric"
                    placeholder="48"
                    placeholderTextColor="#64748B"
                  />

                  <Text style={styles.inputLabel}>
                    Fatigue Scaling Multiplier ({MIN_FATIGUE_SCALING_MULTIPLIER.toFixed(2)}–{MAX_FATIGUE_SCALING_MULTIPLIER.toFixed(2)})
                  </Text>
                  <TextInput
                    accessibilityLabel="Fatigue Scaling Multiplier Input"
                    style={styles.textInput}
                    value={multiplierInput}
                    onChangeText={setMultiplierInput}
                    keyboardType="numeric"
                    placeholder="0.70"
                    placeholderTextColor="#64748B"
                  />

                  <Text style={styles.inputLabel}>
                    Daily Step Goal ({MIN_DAILY_STEP_GOAL}–{MAX_DAILY_STEP_GOAL} steps)
                  </Text>
                  <TextInput
                    accessibilityLabel="Daily Step Goal Input"
                    style={styles.textInput}
                    value={stepGoalInput}
                    onChangeText={setStepGoalInput}
                    keyboardType="numeric"
                    placeholder="5000"
                    placeholderTextColor="#64748B"
                  />

                  {formError ? (
                    <View style={styles.errorBox}>
                      <Text style={styles.errorText}>{formError}</Text>
                    </View>
                  ) : null}

                  {saveNotice ? (
                    <View style={styles.successBox}>
                      <Text style={styles.successText}>✓ {saveNotice}</Text>
                    </View>
                  ) : null}

                  <View style={styles.actionRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Save Governance Parameters"
                      disabled={isSaving}
                      style={[styles.saveBtn, isSaving ? styles.btnDisabled : null]}
                      onPress={() => {
                        void handleSave();
                      }}
                    >
                      <Text style={styles.saveBtnText}>
                        {isSaving ? "Saving..." : "Save Parameters"}
                      </Text>
                    </Pressable>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Reset Governance Defaults"
                      disabled={isSaving}
                      style={[styles.resetBtn, isSaving ? styles.btnDisabled : null]}
                      onPress={() => {
                        void handleReset();
                      }}
                    >
                      <Text style={styles.resetBtnText}>Reset Defaults</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>

            {/* Section 2: On-Chain Contract & RPC Inspector */}
            <View style={styles.sectionCard}>
              <View style={styles.inspectorHeaderRow}>
                <Text style={styles.sectionTitle}>On-Chain L2 Inspector</Text>
                <View
                  style={[
                    styles.networkBadge,
                    inspectorStatus.isLiveConfigured
                      ? styles.networkBadgeLive
                      : styles.networkBadgeFallback
                  ]}
                >
                  <Text
                    style={[
                      styles.networkBadgeText,
                      inspectorStatus.isLiveConfigured
                        ? styles.networkBadgeTextLive
                        : styles.networkBadgeTextFallback
                    ]}
                  >
                    {inspectorStatus.networkLabel}
                  </Text>
                </View>
              </View>

              <View style={styles.inspectorBlock}>
                <Text style={styles.inspectorLabel}>Active Wallet Address</Text>
                <Text style={styles.monoValue}>{userAddress}</Text>
              </View>

              <View style={styles.inspectorBlock}>
                <Text style={styles.inspectorLabel}>Live Wallet Nonce</Text>
                <Text style={styles.nonceValue}>
                  {inspectorStatus.rpcReachable && inspectorStatus.liveNonce !== null
                    ? String(inspectorStatus.liveNonce)
                    : !inspectorStatus.isLiveConfigured
                      ? "Unavailable (Local Fallback)"
                      : "Unavailable (RPC Unreachable)"}
                </Text>
              </View>

              <View style={styles.inspectorBlock}>
                <Text style={styles.inspectorLabel}>DeHealthToken ($DHT) Contract</Text>
                <Text style={styles.monoValue}>
                  {inspectorStatus.tokenAddress ?? "Not Configured"}
                </Text>
                {inspectorStatus.tokenExplorerUrl ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel="View DeHealthToken on Arbiscan"
                    onPress={() => {
                      void Promise.resolve(
                        Linking.openURL(inspectorStatus.tokenExplorerUrl!)
                      ).catch(() => undefined);
                    }}
                    style={styles.explorerBtn}
                  >
                    <Text style={styles.explorerLinkText}>
                      View DeHealthToken on Arbiscan ↗
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.inspectorBlock}>
                <Text style={styles.inspectorLabel}>DeHealthRewardGate Contract</Text>
                <Text style={styles.monoValue}>
                  {inspectorStatus.rewardGateAddress ?? "Not Configured"}
                </Text>
                {inspectorStatus.rewardGateExplorerUrl ? (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel="View DeHealthRewardGate on Arbiscan"
                    onPress={() => {
                      void Promise.resolve(
                        Linking.openURL(inspectorStatus.rewardGateExplorerUrl!)
                      ).catch(() => undefined);
                    }}
                    style={styles.explorerBtn}
                  >
                    <Text style={styles.explorerLinkText}>
                      View DeHealthRewardGate on Arbiscan ↗
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Refresh On-Chain Status"
                disabled={isRefreshingStatus}
                style={[
                  styles.refreshBtn,
                  isRefreshingStatus ? styles.btnDisabled : null
                ]}
                onPress={() => {
                  void refreshInspector();
                }}
              >
                <Text style={styles.refreshBtnText}>
                  {isRefreshingStatus
                    ? "Querying Arbitrum Sepolia..."
                    : "Refresh On-Chain Status"}
                </Text>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close Modal"
              style={styles.closeFooterBtn}
              onPress={onClose}
            >
              <Text style={styles.closeFooterBtnText}>Close</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const cachedStylesByMode: Partial<
  Record<ThemeTokens["mode"], ReturnType<typeof createStyles>>
> = {};

function getGovernanceModalStyles(
  theme: ThemeTokens
): ReturnType<typeof createStyles> {
  const existing = cachedStylesByMode[theme.mode];
  if (existing) {
    return existing;
  }
  const created = createStyles(theme);
  cachedStylesByMode[theme.mode] = created;
  return created;
}

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows, typography } = theme;
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlay,
      justifyContent: "center",
      alignItems: "center",
      padding: 16
    },
    modalContainer: {
      width: "100%",
      maxWidth: 410,
      maxHeight: "90%",
      backgroundColor: colors.surface,
      borderRadius: radii.xl,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
      ...shadows.modal
    },
    scrollContent: {
      padding: 20
    },
    headerRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      marginBottom: 14,
      gap: 8
    },
    headerTextCol: {
      flex: 1
    },
    tag: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.accent,
      letterSpacing: 0.7,
      marginBottom: 3
    },
    title: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.2
    },
    closeIconBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      backgroundColor: colors.surfaceMuted,
      alignItems: "center",
      justifyContent: "center"
    },
    sectionCard: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.lg,
      padding: 14,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 14
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.textPrimary,
      marginBottom: 2
    },
    sectionSub: {
      fontSize: 12,
      color: colors.textSecondary,
      lineHeight: 17,
      marginBottom: 12
    },
    inputLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.textSecondary,
      marginBottom: 5
    },
    textInput: {
      ...typography.tabularNums,
      backgroundColor: colors.surface,
      borderRadius: radii.md,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: colors.textPrimary,
      fontSize: 13,
      fontWeight: "700",
      marginBottom: 10
    },
    errorBox: {
      backgroundColor: colors.dangerSoft,
      borderRadius: radii.md,
      padding: 10,
      marginBottom: 10
    },
    errorText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.danger
    },
    successBox: {
      backgroundColor: colors.successSoft,
      borderRadius: radii.md,
      padding: 10,
      marginBottom: 10
    },
    successText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.success
    },
    actionRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 4
    },
    saveBtn: {
      flex: 1,
      backgroundColor: colors.accent,
      borderRadius: radii.md,
      minHeight: 42,
      paddingVertical: 10,
      alignItems: "center",
      justifyContent: "center"
    },
    saveBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accentText
    },
    resetBtn: {
      paddingHorizontal: 14,
      minHeight: 42,
      paddingVertical: 10,
      borderRadius: radii.md,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      alignItems: "center",
      justifyContent: "center"
    },
    resetBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.textPrimary
    },
    btnDisabled: {
      opacity: 0.55
    },
    inspectorHeaderRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 10,
      gap: 8
    },
    networkBadge: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    networkBadgeLive: {
      backgroundColor: colors.successSoft
    },
    networkBadgeFallback: {
      backgroundColor: colors.warningSoft
    },
    networkBadgeText: {
      fontSize: 10,
      fontWeight: "700"
    },
    networkBadgeTextLive: {
      color: colors.success
    },
    networkBadgeTextFallback: {
      color: colors.warning
    },
    inspectorBlock: {
      backgroundColor: colors.surface,
      borderRadius: radii.md,
      padding: 11,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 8
    },
    inspectorLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.textMuted,
      textTransform: "uppercase",
      marginBottom: 3
    },
    monoValue: {
      fontSize: 11,
      fontFamily: "monospace",
      color: colors.textPrimary
    },
    nonceValue: {
      ...typography.tabularNums,
      fontSize: 14,
      fontWeight: "800",
      color: colors.textPrimary
    },
    explorerBtn: {
      marginTop: 6
    },
    explorerLinkText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent,
      textDecorationLine: "underline"
    },
    refreshBtn: {
      backgroundColor: colors.surface,
      borderRadius: radii.md,
      paddingVertical: 10,
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.borderStrong,
      marginTop: 4
    },
    refreshBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.textPrimary
    },
    closeFooterBtn: {
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radii.md,
      minHeight: 44,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center"
    },
    closeFooterBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.textPrimary
    },
    lockBadge: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    lockBadgeLocked: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border
    },
    lockBadgeUnlocked: {
      backgroundColor: colors.successSoft
    },
    lockBadgeText: {
      fontSize: 10,
      fontWeight: "700"
    },
    lockBadgeTextLocked: {
      color: colors.textSecondary
    },
    lockBadgeTextUnlocked: {
      color: colors.success
    },
    readOnlyParamList: {
      backgroundColor: colors.surface,
      borderRadius: radii.md,
      padding: 11,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 12,
      gap: 8
    },
    readOnlyParamRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center"
    },
    readOnlyParamLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.textSecondary
    },
    readOnlyParamValue: {
      ...typography.tabularNums,
      fontSize: 13,
      fontWeight: "800",
      color: colors.textPrimary
    },
    unlockBox: {
      backgroundColor: colors.surface,
      borderRadius: radii.md,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border
    },
    unlockHint: {
      fontSize: 12,
      color: colors.textSecondary,
      lineHeight: 17,
      marginBottom: 8
    },
    unlockBtn: {
      backgroundColor: colors.accent,
      borderRadius: radii.md,
      minHeight: 42,
      paddingVertical: 10,
      alignItems: "center",
      justifyContent: "center"
    },
    unlockBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accentText
    }
  });
}
