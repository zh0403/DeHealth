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
  readonly tabularNums: TextStyle;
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

export const TYPOGRAPHY: TypographyScale = {
  hero: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: "800",
    letterSpacing: -0.6
  },
  h1: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: "800",
    letterSpacing: -0.4
  },
  h2: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "700",
    letterSpacing: -0.2
  },
  h3: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "700"
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "400"
  },
  bodySmall: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "400"
  },
  caption: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "500"
  },
  label: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase"
  },
  mono: {
    fontSize: 12,
    lineHeight: 17,
    fontFamily: "monospace"
  },
  tabularNums: TABULAR_NUMS_STYLE
};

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

export const LIGHT_THEME: ThemeTokens = {
  mode: "light",
  isDark: false,
  statusBarStyle: "dark-content",
  colors: LIGHT_COLORS,
  spacing: SPACING,
  radii: RADII,
  typography: TYPOGRAPHY,
  shadows: buildShadows(false)
};

export const DARK_THEME: ThemeTokens = {
  mode: "dark",
  isDark: true,
  statusBarStyle: "light-content",
  colors: DARK_COLORS,
  spacing: SPACING,
  radii: RADII,
  typography: TYPOGRAPHY,
  shadows: buildShadows(true)
};

export function getThemeForMode(mode: ThemeMode): ThemeTokens {
  return mode === "dark" ? DARK_THEME : LIGHT_THEME;
}
