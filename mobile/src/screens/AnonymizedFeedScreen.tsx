import { AnonymizedFeedRecord } from "@dehealth/shared";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { AppIcon } from "../components/AppIcon";
import { SpotlightTargetRegistry } from "../components/AppWalkthroughModal";
import { SkeletonBlock } from "../components/SkeletonBlock";
import { createThemedRefreshControl } from "../components/ThemedRefreshControl";
import { ThemeTokens, useTheme } from "../theme";

export interface AnonymizedFeedScreenProps {
  readonly items: readonly AnonymizedFeedRecord[];
  readonly cheerCountsByFeedId?: Readonly<Record<string, number>>;
  readonly cheeredFeedIds?: Readonly<Record<string, boolean>>;
  readonly currentUserPseudonym?: string | null;
  readonly isLoading?: boolean;
  readonly onCheer?: (feedId: string) => void | Promise<void>;
  readonly onDeletePost?: (feedId: string) => void | Promise<unknown>;
  readonly onRefresh?: () => void | Promise<void>;
  readonly onError?: (error: unknown) => void;
  readonly spotlightRegistry?: SpotlightTargetRegistry | null;
}

const AVATAR_TONES: ReadonlyArray<{ readonly bg: string; readonly fg: string }> =
  [
    { bg: "#CCFBF1", fg: "#0F766E" },
    { bg: "#FFEDD5", fg: "#C2410C" },
    { bg: "#D1FAE5", fg: "#047857" },
    { bg: "#E0E7FF", fg: "#4338CA" },
    { bg: "#FCE7F3", fg: "#BE185D" },
    { bg: "#FEF3C7", fg: "#B45309" }
  ];

const AVATAR_TONES_DARK: ReadonlyArray<{
  readonly bg: string;
  readonly fg: string;
}> = [
  { bg: "rgba(20, 184, 166, 0.22)", fg: "#5EEAD4" },
  { bg: "rgba(251, 146, 60, 0.22)", fg: "#FDBA74" },
  { bg: "rgba(16, 185, 129, 0.22)", fg: "#6EE7B7" },
  { bg: "rgba(129, 140, 248, 0.22)", fg: "#A5B4FC" },
  { bg: "rgba(244, 114, 182, 0.22)", fg: "#F9A8D4" },
  { bg: "rgba(251, 191, 36, 0.22)", fg: "#FCD34D" }
];

function getPseudonymMonogram(pseudonym: string): string {
  const cleaned = pseudonym.replace(/^@+/, "").trim();
  const parts = cleaned.split(/[_\-\s]+/).filter((p) => p.length > 0);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? "A"}${parts[1]![0] ?? "T"}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase() || "DH";
}

function isDuplicateCheerErr(err: unknown): boolean {
  if (typeof err !== "object" || err === null || Array.isArray(err)) {
    return false;
  }
  const record = err as { readonly name?: unknown; readonly code?: unknown };
  return (
    record.name === "DuplicateCheerError" ||
    String(record.code ?? "") === "23505"
  );
}

export const AnonymizedFeedScreen: React.FC<AnonymizedFeedScreenProps> = ({
  items,
  cheerCountsByFeedId = {},
  cheeredFeedIds = {},
  currentUserPseudonym = null,
  isLoading = false,
  onCheer,
  onDeletePost,
  onRefresh,
  onError,
  spotlightRegistry = null
}) => {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const flatListRef = useRef<FlatList<AnonymizedFeedRecord> | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const isRefreshingRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    if (!spotlightRegistry) {
      return;
    }
    const scrollFeedToTop = (): void => {
      flatListRef.current?.scrollToOffset?.({ offset: 0, animated: true });
    };
    spotlightRegistry.registerPreparer("feed-stream", scrollFeedToTop);
    spotlightRegistry.registerPreparer("feed-cheer-action", scrollFeedToTop);
    return () => {
      spotlightRegistry.registerPreparer("feed-stream", null);
      spotlightRegistry.registerPreparer("feed-cheer-action", null);
    };
  }, [spotlightRegistry]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleRefresh = async (): Promise<void> => {
    if (!onRefresh || isRefreshingRef.current || isRefreshing) {
      return;
    }
    isRefreshingRef.current = true;
    setIsRefreshing(true);
    try {
      await Promise.resolve(onRefresh());
    } catch (err: unknown) {
      onError?.(err);
    } finally {
      isRefreshingRef.current = false;
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  };

  const [cheeredMap, setCheeredMap] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const cheeredRef = useRef<Record<string, boolean>>({});
  const [submittingFeedIds, setSubmittingFeedIds] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const submittingFeedIdsRef = useRef<Record<string, boolean>>({});
  const [deletingFeedIds, setDeletingFeedIds] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const deletingFeedIdsRef = useRef<Record<string, boolean>>({});
  const [optimisticallyDeletedIds, setOptimisticallyDeletedIds] = useState<
    Readonly<Record<string, boolean>>
  >({});

  const normalizedCurrentPseudonym =
    typeof currentUserPseudonym === "string"
      ? currentUserPseudonym.trim().toLowerCase()
      : "";

  const visibleItems = items.filter(
    (item) => !optimisticallyDeletedIds[item.id]
  );

  const handleDeletePress = async (
    feedId: string,
    authorPseudonym: string
  ): Promise<void> => {
    if (
      !onDeletePost ||
      !normalizedCurrentPseudonym ||
      authorPseudonym.trim().toLowerCase() !== normalizedCurrentPseudonym ||
      deletingFeedIdsRef.current[feedId] ||
      deletingFeedIds[feedId]
    ) {
      return;
    }

    deletingFeedIdsRef.current[feedId] = true;
    setDeletingFeedIds((prev) => ({
      ...prev,
      [feedId]: true
    }));
    setOptimisticallyDeletedIds((prev) => ({
      ...prev,
      [feedId]: true
    }));

    try {
      const result: unknown = await Promise.resolve(onDeletePost(feedId));
      if (
        typeof result === "object" &&
        result !== null &&
        "success" in result &&
        (result as { readonly success?: unknown }).success === false
      ) {
        const errMsg =
          "error" in result &&
          typeof (result as { readonly error?: unknown }).error === "string"
            ? (result as { readonly error: string }).error
            : "Unable to delete feed post.";
        throw new Error(errMsg);
      }
    } catch (err: unknown) {
      setOptimisticallyDeletedIds((prev) => {
        const next = { ...prev };
        delete next[feedId];
        return next;
      });
      onError?.(err);
    } finally {
      deletingFeedIdsRef.current[feedId] = false;
      setDeletingFeedIds((prev) => ({
        ...prev,
        [feedId]: false
      }));
    }
  };

  const handleCheerPress = async (feedId: string): Promise<void> => {
    if (
      submittingFeedIdsRef.current[feedId] ||
      submittingFeedIds[feedId] ||
      cheeredFeedIds[feedId] ||
      cheeredMap[feedId] ||
      cheeredRef.current[feedId]
    ) {
      return;
    }
    submittingFeedIdsRef.current[feedId] = true;
    const wasAlreadyCheered = Boolean(
      cheeredFeedIds[feedId] || cheeredMap[feedId]
    );
    cheeredRef.current[feedId] = true;
    setSubmittingFeedIds((prev) => ({
      ...prev,
      [feedId]: true
    }));
    setCheeredMap((prev) => ({
      ...prev,
      [feedId]: true
    }));

    try {
      const result: unknown = await Promise.resolve(onCheer?.(feedId));
      if (
        typeof result === "object" &&
        result !== null &&
        "success" in result &&
        (result as { readonly success?: unknown }).success === false
      ) {
        const errMsg =
          "error" in result &&
          typeof (result as { readonly error?: unknown }).error === "string"
            ? (result as { readonly error: string }).error
            : "Unable to record peer cheer.";
        throw new Error(errMsg);
      }
    } catch (err: unknown) {
      if (isDuplicateCheerErr(err)) {
        cheeredRef.current[feedId] = true;
        setCheeredMap((prev) => ({
          ...prev,
          [feedId]: true
        }));
        onError?.(err);
      } else {
        cheeredRef.current[feedId] = wasAlreadyCheered;
        setCheeredMap((prev) => ({
          ...prev,
          [feedId]: wasAlreadyCheered
        }));
        onError?.(err);
      }
    } finally {
      submittingFeedIdsRef.current[feedId] = false;
      setSubmittingFeedIds((prev) => ({
        ...prev,
        [feedId]: false
      }));
    }
  };

  const getAvatarTone = (pseudonym: string) => {
    let hash = 0;
    for (let i = 0; i < pseudonym.length; i++) {
      hash = (hash << 5) - hash + pseudonym.charCodeAt(i);
      hash |= 0;
    }
    const palette = theme.isDark ? AVATAR_TONES_DARK : AVATAR_TONES;
    const index = Math.abs(hash) % palette.length;
    return palette[index] ?? palette[0]!;
  };

  return (
    <View style={styles.container}>
      {/* Screen Header */}
      <View
        collapsable={false}
        ref={
          visibleItems.length === 0 && isLoading
            ? spotlightRegistry?.registerTarget("feed-stream")
            : undefined
        }
        style={styles.screenHeader}
      >
        <Text style={styles.header}>Community Habit Feed</Text>
        <Text style={styles.subHeader}>
          Pseudonymous on-chain commitments with zero biometric disclosure
        </Text>
      </View>

      <FlatList
        ref={flatListRef}
        data={visibleItems}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={createThemedRefreshControl({
          refreshing: isRefreshing,
          onRefresh: onRefresh ? handleRefresh : undefined,
          theme,
          testID: "feed-refresh-control"
        })}
        ListEmptyComponent={
          isLoading ? (
            <View testID="feed-loading-skeleton" style={styles.skeletonList}>
              {[0, 1].map((idx) => (
                <View key={idx} style={styles.socialCard}>
                  <View style={styles.cardHeader}>
                    <SkeletonBlock
                      width={38}
                      height={38}
                      borderRadius={19}
                      style={styles.skeletonAvatar}
                    />
                    <View style={styles.authorMeta}>
                      <SkeletonBlock width="52%" height={14} borderRadius={6} />
                      <SkeletonBlock
                        width="28%"
                        height={10}
                        borderRadius={5}
                        style={styles.skeletonMetaGap}
                      />
                    </View>
                    <SkeletonBlock
                      width={86}
                      height={24}
                      borderRadius={theme.radii.pill}
                    />
                  </View>
                  <SkeletonBlock
                    width="100%"
                    height={48}
                    borderRadius={theme.radii.md}
                    style={styles.skeletonProofGap}
                  />
                  <View style={styles.cardFooter}>
                    <SkeletonBlock
                      width={96}
                      height={30}
                      borderRadius={theme.radii.pill}
                    />
                    <SkeletonBlock width={118} height={11} borderRadius={5} />
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.emptyContainer}>
              <View
                collapsable={false}
                ref={
                  visibleItems.length === 0 && !isLoading
                    ? spotlightRegistry?.registerTarget("feed-stream")
                    : undefined
                }
                style={styles.emptySpotlightAnchor}
              >
                <View style={styles.emptyIconWrap}>
                  <AppIcon name="shield" size={24} color={theme.colors.accent} />
                </View>
                <Text style={styles.emptyTitle}>No Proofs Yet</Text>
                <Text style={styles.emptyText}>
                  Complete your daily check-in and opt in to share your verified
                  streak milestone.
                </Text>
              </View>
            </View>
          )
        }
        renderItem={({ item, index }) => {
          const isFirstItem = index === 0;
          const cheerCount = cheerCountsByFeedId[item.id] ?? 0;
          const isCheered = Boolean(
            cheeredFeedIds[item.id] || cheeredMap[item.id]
          );
          const isSubmitting = Boolean(submittingFeedIds[item.id]);
          const isDeleting = Boolean(deletingFeedIds[item.id]);
          const isOwnPost = Boolean(
            normalizedCurrentPseudonym &&
              item.user_pseudonym.trim().toLowerCase() ===
                normalizedCurrentPseudonym
          );
          const avatarTone = getAvatarTone(item.user_pseudonym);
          const monogram = getPseudonymMonogram(item.user_pseudonym);

          return (
            <View
              collapsable={false}
              ref={
                isFirstItem
                  ? spotlightRegistry?.registerTarget("feed-stream")
                  : undefined
              }
              style={styles.socialCard}
            >
              {/* Header: Monogram Avatar, Pseudonym & Streak Badge */}
              <View style={styles.cardHeader}>
                <View
                  style={[
                    styles.avatarCircle,
                    { backgroundColor: avatarTone.bg }
                  ]}
                >
                  <Text
                    style={[styles.avatarMonogram, { color: avatarTone.fg }]}
                  >
                    {monogram}
                  </Text>
                </View>

                <View style={styles.authorMeta}>
                  <Text style={styles.pseudonym}>@{item.user_pseudonym}</Text>
                  <Text style={styles.timestamp}>
                    {new Date(item.created_at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit"
                    })}
                  </Text>
                </View>

                <View style={styles.milestoneTag}>
                  <AppIcon name="zap" size={12} color={theme.colors.streak} />
                  <Text style={styles.milestoneText}>
                    {item.streak_count}-Day Streak
                  </Text>
                </View>
              </View>

              {/* Subtle Verified Proof-Hash Chip */}
              <View style={styles.proofChip}>
                <View style={styles.verifiedRow}>
                  <AppIcon
                    name="check-circle"
                    size={13}
                    color={theme.colors.success}
                  />
                  <Text style={styles.verifiedText}>
                    Proof Verified On-Chain
                  </Text>
                  <Text style={styles.arbitrumTag}>Arbitrum Sepolia</Text>
                </View>
                <Text
                  style={styles.proofHash}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {item.proof_hash}
                </Text>
              </View>

              {/* Footer: Tactile Cheer Button & Subtle Own-Post Delete */}
              <View style={styles.cardFooter}>
                <View
                  collapsable={false}
                  ref={
                    isFirstItem
                      ? spotlightRegistry?.registerTarget("feed-cheer-action")
                      : undefined
                  }
                  style={styles.footerActionsRow}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Cheer for @${item.user_pseudonym}`}
                    accessibilityState={{
                      disabled: isSubmitting || isCheered
                    }}
                    disabled={isSubmitting || isCheered}
                    style={({ pressed }) => [
                      styles.cheerButton,
                      isCheered ? styles.cheerButtonActive : null,
                      isSubmitting ? styles.cheerButtonDisabled : null,
                      pressed ? styles.buttonPressed : null
                    ]}
                    onPress={() => {
                      void handleCheerPress(item.id);
                    }}
                  >
                    {!isCheered ? (
                      <AppIcon
                        name="heart"
                        size={13}
                        color={theme.colors.textSecondary}
                      />
                    ) : null}
                    <Text
                      style={[
                        styles.cheerButtonText,
                        isCheered ? styles.cheerTextActive : null
                      ]}
                    >
                      {isCheered ? "Cheered ✓" : "Cheer"} ({cheerCount})
                    </Text>
                  </Pressable>

                  {isOwnPost && onDeletePost ? (
                    <Pressable
                      testID={`delete-feed-post-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Delete post @${item.user_pseudonym}`}
                      accessibilityState={{ disabled: isDeleting }}
                      disabled={isDeleting}
                      style={({ pressed }) => [
                        styles.deleteButton,
                        isDeleting ? styles.cheerButtonDisabled : null,
                        pressed ? styles.buttonPressed : null
                      ]}
                      onPress={() => {
                        void handleDeletePress(item.id, item.user_pseudonym);
                      }}
                    >
                      <AppIcon
                        name="trash-2"
                        size={13}
                        color={theme.colors.danger}
                      />
                      <Text style={styles.deleteButtonText}>
                        {isDeleting ? "Deleting..." : "Delete"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <Text style={styles.zkAudit}>Zero Biometric Disclosure</Text>
              </View>
            </View>
          );
        }}
      />
    </View>
  );
};

function createStyles(theme: ThemeTokens) {
  const { colors, radii, shadows, typography } = theme;
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg
    },
    screenHeader: {
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 10
    },
    header: {
      fontSize: 21,
      fontWeight: "800",
      color: colors.textPrimary,
      letterSpacing: -0.4,
      marginBottom: 3
    },
    subHeader: {
      fontSize: 12,
      color: colors.textSecondary,
      lineHeight: 17
    },
    listContent: {
      padding: 16,
      paddingTop: 6,
      paddingBottom: 24,
      gap: 12
    },
    skeletonList: {
      gap: 12
    },
    skeletonAvatar: {
      marginRight: 10
    },
    skeletonMetaGap: {
      marginTop: 6
    },
    skeletonProofGap: {
      marginBottom: 12
    },
    emptyContainer: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 44,
      paddingHorizontal: 20
    },
    emptySpotlightAnchor: {
      alignItems: "center",
      justifyContent: "center"
    },
    emptyIconWrap: {
      width: 52,
      height: 52,
      borderRadius: radii.pill,
      backgroundColor: colors.accentSoft,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 12
    },
    emptyTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.textPrimary,
      marginBottom: 4
    },
    emptyText: {
      color: colors.textSecondary,
      fontSize: 13,
      textAlign: "center",
      lineHeight: 19,
      maxWidth: 260
    },
    socialCard: {
      backgroundColor: colors.surface,
      borderRadius: radii.lg,
      padding: 16,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadows.card
    },
    cardHeader: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 12
    },
    avatarCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
      marginRight: 10
    },
    avatarMonogram: {
      fontSize: 13,
      fontWeight: "800",
      letterSpacing: 0.4
    },
    authorMeta: {
      flex: 1
    },
    pseudonym: {
      color: colors.textPrimary,
      fontWeight: "700",
      fontSize: 14
    },
    timestamp: {
      ...typography.tabularNums,
      color: colors.textMuted,
      fontSize: 11,
      marginTop: 1
    },
    milestoneTag: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.streakSoft,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radii.pill
    },
    milestoneText: {
      ...typography.tabularNums,
      color: colors.streak,
      fontSize: 11,
      fontWeight: "700"
    },
    proofChip: {
      backgroundColor: colors.surfaceMuted,
      borderRadius: radii.md,
      padding: 10,
      marginBottom: 12
    },
    verifiedRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      marginBottom: 5
    },
    verifiedText: {
      color: colors.success,
      fontSize: 11,
      fontWeight: "700",
      flex: 1
    },
    arbitrumTag: {
      fontSize: 10,
      color: colors.textMuted,
      fontWeight: "600"
    },
    proofHash: {
      color: colors.textSecondary,
      fontFamily: "monospace",
      fontSize: 11
    },
    cardFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8
    },
    footerActionsRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8
    },
    cheerButton: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.surfaceMuted,
      borderWidth: 1,
      borderColor: colors.border,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: radii.pill,
      gap: 6
    },
    cheerButtonActive: {
      backgroundColor: colors.accentSoft,
      borderColor: colors.accent
    },
    cheerButtonDisabled: {
      opacity: 0.65
    },
    buttonPressed: {
      opacity: 0.76
    },
    cheerButtonText: {
      ...typography.tabularNums,
      color: colors.textSecondary,
      fontSize: 12,
      fontWeight: "700"
    },
    cheerTextActive: {
      color: colors.accent
    },
    deleteButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.dangerSoft,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: radii.pill
    },
    deleteButtonText: {
      color: colors.danger,
      fontSize: 12,
      fontWeight: "700"
    },
    zkAudit: {
      fontSize: 10,
      color: colors.textMuted,
      fontWeight: "500"
    }
  });
}
