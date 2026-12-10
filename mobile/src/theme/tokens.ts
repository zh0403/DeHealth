import { Platform, TextStyle, ViewStyle } from "react-native";

export type ThemeMode = "light" | "dark";

export interface ThemeColors {
  readonly bg: string;
  readonly surface: string;
  readonly surfaceMuted: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly accentText: string;
  readonly streak: string;
  readonly streakSoft: string;
  readonly success: string;
  readonly successSoft: string;
  readonly warning: string;
  readonly warningSoft: string;
  readonly danger: string;
  readonly dangerSoft: string;
  readonly border: string;
  readonly borderStrong: string;
  readonly overlay: string;
  readonly viewportBg: string;
  readonly qrQuietZone: string;
}

export interface SpacingScale {
  readonly xs: number;
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
  readonly xl: number;
  readonly xxl: number;
  readonly xxxl: number;
}

export interface RadiiScale {
  readonly sm: number;
  readonly md: number;
  readonly lg: number;
  readonly xl: number;
  readonly pill: number;
}

export const FONT_FAMILIES = {
  sansRegular: "PlusJakartaSans_400Regular",
  sansMedium: "PlusJakartaSans_500Medium",
  sansSemiBold: "PlusJakartaSans_600SemiBold",
  sansBold: "PlusJakartaSans_700Bold",
  sansExtraBold: "PlusJakartaSans_800ExtraBold",
  monoRegular: "JetBrainsMono_400Regular",
  monoMedium: "JetBrainsMono_500Medium"
} as const;

export interface TypographyScale {
  readonly hero: TextStyle;
  readonly h1: TextStyle;
  readonly h2: TextStyle;
  readonly h3: TextStyle;
  readonly body: TextStyle;
  readonly bodySmall: TextStyle;
  readonly caption: TextStyle;
  readonly label: TextStyle;
  readonly mono: TextStyle;
  readonly monoMedium: TextStyle;
  readonly tabularNums: TextStyle;
  readonly weightRegular: TextStyle;
  readonly weightMedium: TextStyle;
  readonly weightSemiBold: TextStyle;
  readonly weightBold: TextStyle;
  readonly weightExtraBold: TextStyle;
}

export interface ButtonPresetStyle {
  readonly container: ViewStyle;
  readonly label: TextStyle;
}

export interface ButtonPresets {
  readonly primary: ButtonPresetStyle;
  readonly primaryLocked: ButtonPresetStyle;
  readonly primaryUnavailable: ButtonPresetStyle;
  readonly secondaryTonal: ButtonPresetStyle;
  readonly secondaryOutlined: ButtonPresetStyle;
  readonly tertiary: ButtonPresetStyle;
  readonly tertiaryDanger: ButtonPresetStyle;
}

export interface ShadowPresets {
  readonly card: ViewStyle;
  readonly elevated: ViewStyle;
  readonly modal: ViewStyle;
}

export interface ThemeTokens {
  readonly mode: ThemeMode;
  readonly isDark: boolean;
  readonly statusBarStyle: "dark-content" | "light-content";
  readonly colors: ThemeColors;
  readonly spacing: SpacingScale;
  readonly radii: RadiiScale;
  readonly typography: TypographyScale;
  readonly buttons: ButtonPresets;
  readonly shadows: ShadowPresets;
}

export const SPACING: SpacingScale = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32
};

export const RADII: RadiiScale = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999
};

export const TABULAR_NUMS_STYLE: TextStyle = {
  fontVariant: ["tabular-nums"]
};

type SansFontWeight = "400" | "500" | "600" | "700" | "800";
type MonoFontWeight = "400" | "500";

function buildSansFace(
  weight: SansFontWeight,
  fontsLoaded: boolean
): Pick<TextStyle, "fontFamily" | "fontWeight"> {
  if (!fontsLoaded) {
    return { fontWeight: weight };
  }
  const familyByWeight: Readonly<Record<SansFontWeight, string>> = {
    "400": FONT_FAMILIES.sansRegular,
    "500": FONT_FAMILIES.sansMedium,
    "600": FONT_FAMILIES.sansSemiBold,
    "700": FONT_FAMILIES.sansBold,
    "800": FONT_FAMILIES.sansExtraBold
  };
  return {
    fontFamily: familyByWeight[weight],
    fontWeight: undefined
  };
}

function buildMonoFace(
  weight: MonoFontWeight,
  fontsLoaded: boolean
): Pick<TextStyle, "fontFamily" | "fontWeight"> {
  if (!fontsLoaded) {
    return {
      fontFamily: "monospace",
      fontWeight: weight
    };
  }
  return {
    fontFamily:
      weight === "500" ? FONT_FAMILIES.monoMedium : FONT_FAMILIES.monoRegular,
    fontWeight: undefined
  };
}

/**
 * Builds the DeHealth typography scale for the current font-loading state.
 * When custom Google Fonts are loaded (`fontsLoaded === true`), every token sets
 * its exact weight-matched `fontFamily` face and explicitly sets
 * `fontWeight: undefined` to avoid Android/Hermes Roboto fallback.
 */
export function buildTypography(fontsLoaded: boolean): TypographyScale {
  const weightRegular = buildSansFace("400", fontsLoaded);
  const weightMedium = buildSansFace("500", fontsLoaded);
  const weightSemiBold = buildSansFace("600", fontsLoaded);
  const weightBold = buildSansFace("700", fontsLoaded);
  const weightExtraBold = buildSansFace("800", fontsLoaded);

  return {
    hero: {
      fontSize: 32,
      lineHeight: 38,
      letterSpacing: -0.6,
      ...weightExtraBold
    },
    h1: {
      fontSize: 22,
      lineHeight: 28,
      letterSpacing: -0.4,
      ...weightExtraBold
    },
    h2: {
      fontSize: 17,
      lineHeight: 22,
      letterSpacing: -0.2,
      ...weightBold
    },
    h3: {
      fontSize: 15,
      lineHeight: 20,
      ...weightBold
    },
    body: {
      fontSize: 14,
      lineHeight: 20,
      ...weightRegular
    },
    bodySmall: {
      fontSize: 13,
      lineHeight: 18,
      ...weightRegular
    },
    caption: {
      fontSize: 12,
      lineHeight: 16,
      ...weightMedium
    },
    label: {
      fontSize: 11,
      lineHeight: 14,
      letterSpacing: 0.6,
      textTransform: "uppercase",
      ...weightBold
    },
    mono: {
      fontSize: 12,
      lineHeight: 17,
      ...buildMonoFace("400", fontsLoaded)
    },
    monoMedium: {
      fontSize: 12,
      lineHeight: 17,
      ...buildMonoFace("500", fontsLoaded)
    },
    tabularNums: TABULAR_NUMS_STYLE,
    weightRegular,
    weightMedium,
    weightSemiBold,
    weightBold,
    weightExtraBold
  };
}

export const TYPOGRAPHY: TypographyScale = buildTypography(false);

export function buildButtons(
  colors: ThemeColors,
  typography: TypographyScale
): ButtonPresets {
  const primaryBaseContainer: ViewStyle = {
    borderRadius: RADII.md,
    minHeight: 48,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center"
  };

  const primaryBaseLabel: TextStyle = {
    ...typography.body,
    ...typography.weightBold,
    fontSize: 14,
    lineHeight: 20
  };

  const secondaryBaseContainer: ViewStyle = {
    borderRadius: RADII.md,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center"
  };

  const secondaryBaseLabel: TextStyle = {
    ...typography.bodySmall,
    ...typography.weightSemiBold,
    fontSize: 13,
    lineHeight: 18
  };

  const tertiaryBaseContainer: ViewStyle = {
    backgroundColor: "transparent",
    borderRadius: RADII.sm,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center"
  };

  const tertiaryBaseLabel: TextStyle = {
    ...typography.caption,
    ...typography.weightSemiBold,
    fontSize: 12,
    lineHeight: 16
  };

  return {
    primary: {
      container: {
        ...primaryBaseContainer,
        backgroundColor: colors.accent
      },
      label: {
        ...primaryBaseLabel,
        color: colors.accentText
      }
    },
    primaryLocked: {
      container: {
        ...primaryBaseContainer,
        backgroundColor: colors.successSoft,
        borderWidth: 1,
        borderColor: colors.success
      },
      label: {
        ...primaryBaseLabel,
        color: colors.success
      }
    },
    primaryUnavailable: {
      container: {
        ...primaryBaseContainer,
        backgroundColor: colors.surfaceMuted,
        borderWidth: 1,
        borderColor: colors.borderStrong
      },
      label: {
        ...primaryBaseLabel,
        color: colors.textMuted
      }
    },
    secondaryTonal: {
      container: {
        ...secondaryBaseContainer,
        backgroundColor: colors.accentSoft
      },
      label: {
        ...secondaryBaseLabel,
        color: colors.accent
      }
    },
    secondaryOutlined: {
      container: {
        ...secondaryBaseContainer,
        backgroundColor: colors.surface,
        borderWidth: 1.5,
        borderColor: colors.borderStrong
      },
      label: {
        ...secondaryBaseLabel,
        color: colors.textPrimary
      }
    },
    tertiary: {
      container: tertiaryBaseContainer,
      label: {
        ...tertiaryBaseLabel,
        color: colors.accent
      }
    },
    tertiaryDanger: {
      container: tertiaryBaseContainer,
      label: {
        ...tertiaryBaseLabel,
        color: colors.danger
      }
    }
  };
}

function getSafePlatformOs(): string {
  try {
    return typeof Platform !== "undefined" && typeof Platform.OS === "string"
      ? Platform.OS
      : "ios";
  } catch {
    return "ios";
  }
}

function buildShadows(isDark: boolean): ShadowPresets {
  const os = getSafePlatformOs();
  if (os === "android") {
    return {
      card: { elevation: isDark ? 0 : 1 },
      elevated: { elevation: isDark ? 2 : 3 },
      modal: { elevation: isDark ? 6 : 8 }
    };
  }
  if (os === "web") {
    return {
      card: isDark
        ? {}
        : {
            shadowColor: "#111827",
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.05,
            shadowRadius: 3
          },
      elevated: isDark
        ? {
            shadowColor: "#000000",
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.3,
            shadowRadius: 12
          }
        : {
            shadowColor: "#111827",
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.08,
            shadowRadius: 12
          },
      modal: {
        shadowColor: "#000000",
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: isDark ? 0.5 : 0.16,
        shadowRadius: 24
      }
    };
  }
  return {
    card: isDark
      ? {}
      : {
          shadowColor: "#111827",
          shadowOffset: { width: 0, height: 1 },
          shadowOpacity: 0.06,
          shadowRadius: 3
        },
    elevated: {
      shadowColor: isDark ? "#000000" : "#111827",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: isDark ? 0.35 : 0.09,
      shadowRadius: 10
    },
    modal: {
      shadowColor: "#000000",
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.45 : 0.18,
      shadowRadius: 20
    }
  };
}

export const LIGHT_COLORS: ThemeColors = {
  bg: "#F6F7F9",
  surface: "#FFFFFF",
  surfaceMuted: "#EFF2F5",
  textPrimary: "#111827",
  textSecondary: "#4B5563",
  textMuted: "#6B7280",
  accent: "#0D9488",
  accentSoft: "#E6F7F5",
  accentText: "#FFFFFF",
  streak: "#EA580C",
  streakSoft: "#FFF3E8",
  success: "#059669",
  successSoft: "#ECFDF5",
  warning: "#D97706",
  warningSoft: "#FFFBEB",
  danger: "#DC2626",
  dangerSoft: "#FEF2F2",
  border: "#E5E7EB",
  borderStrong: "#D1D5DB",
  overlay: "rgba(17, 24, 39, 0.48)",
  viewportBg: "#E5E7EB",
  qrQuietZone: "#FFFFFF"
};

export const DARK_COLORS: ThemeColors = {
  bg: "#0B0D10",
  surface: "#14171C",
  surfaceMuted: "#1C2028",
  textPrimary: "#F3F4F6",
  textSecondary: "#9CA3AF",
  textMuted: "#6B7280",
  accent: "#14B8A6",
  accentSoft: "rgba(20, 184, 166, 0.16)",
  accentText: "#042F2E",
  streak: "#FB923C",
  streakSoft: "rgba(251, 146, 60, 0.16)",
  success: "#10B981",
  successSoft: "rgba(16, 185, 129, 0.15)",
  warning: "#F59E0B",
  warningSoft: "rgba(245, 158, 11, 0.15)",
  danger: "#EF4444",
  dangerSoft: "rgba(239, 68, 68, 0.15)",
  border: "#262B35",
  borderStrong: "#374151",
  overlay: "rgba(0, 0, 0, 0.78)",
  viewportBg: "#050608",
  qrQuietZone: "#FFFFFF"
};

const TYPOGRAPHY_LOADED: TypographyScale = buildTypography(true);

function buildTheme(mode: ThemeMode, fontsLoaded: boolean): ThemeTokens {
  const isDark = mode === "dark";
  const colors = isDark ? DARK_COLORS : LIGHT_COLORS;
  const typography = fontsLoaded ? TYPOGRAPHY_LOADED : TYPOGRAPHY;
  return {
    mode,
    isDark,
    statusBarStyle: isDark ? "light-content" : "dark-content",
    colors,
    spacing: SPACING,
    radii: RADII,
    typography,
    buttons: buildButtons(colors, typography),
    shadows: buildShadows(isDark)
  };
}

export const LIGHT_THEME: ThemeTokens = buildTheme("light", false);

export const DARK_THEME: ThemeTokens = buildTheme("dark", false);

const LIGHT_THEME_LOADED: ThemeTokens = buildTheme("light", true);

const DARK_THEME_LOADED: ThemeTokens = buildTheme("dark", true);

export function getThemeForMode(
  mode: ThemeMode,
  fontsLoaded: boolean = false
): ThemeTokens {
  if (mode === "dark") {
    return fontsLoaded ? DARK_THEME_LOADED : DARK_THEME;
  }
  return fontsLoaded ? LIGHT_THEME_LOADED : LIGHT_THEME;
}
