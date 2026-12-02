import React from "react";
import { StyleProp, Text, TextStyle } from "react-native";

export type AppIconName =
  | "activity"
  | "alert-circle"
  | "alert-triangle"
  | "arrow-left"
  | "arrow-right"
  | "award"
  | "bar-chart-2"
  | "calendar"
  | "check"
  | "check-circle"
  | "chevron-down"
  | "chevron-left"
  | "chevron-right"
  | "chevron-up"
  | "clock"
  | "copy"
  | "edit-2"
  | "external-link"
  | "eye"
  | "eye-off"
  | "gift"
  | "globe"
  | "heart"
  | "info"
  | "key"
  | "lock"
  | "log-out"
  | "minus"
  | "moon"
  | "plus"
  | "refresh-cw"
  | "settings"
  | "share-2"
  | "shield"
  | "sliders"
  | "smartphone"
  | "sun"
  | "target"
  | "trash-2"
  | "trending-up"
  | "unlock"
  | "user"
  | "users"
  | "x"
  | "zap";

export interface AppIconProps {
  readonly name: AppIconName;
  readonly size?: number;
  readonly color?: string;
  readonly style?: StyleProp<TextStyle>;
  readonly testID?: string;
}

interface VectorIconComponentProps {
  readonly name: string;
  readonly size?: number;
  readonly color?: string;
  readonly style?: StyleProp<TextStyle>;
  readonly testID?: string;
}

type VectorIconComponent = React.ComponentType<VectorIconComponentProps>;

interface ModuleWithDefault {
  readonly default?: unknown;
  readonly Feather?: unknown;
}

const FALLBACK_GLYPHS: Readonly<Record<AppIconName, string>> = {
  activity: "~",
  "alert-circle": "!",
  "alert-triangle": "!",
  "arrow-left": "←",
  "arrow-right": "→",
  award: "★",
  "bar-chart-2": "▮",
  calendar: "□",
  check: "✓",
  "check-circle": "✓",
  "chevron-down": "▾",
  "chevron-left": "‹",
  "chevron-right": "›",
  "chevron-up": "▴",
  clock: "○",
  copy: "⧉",
  "edit-2": "✎",
  "external-link": "↗",
  eye: "◉",
  "eye-off": "◌",
  gift: "◆",
  globe: "◎",
  heart: "♥",
  info: "i",
  key: "⚷",
  lock: "■",
  "log-out": "↪",
  minus: "−",
  moon: "☾",
  plus: "+",
  "refresh-cw": "↻",
  settings: "⚙",
  "share-2": "↗",
  shield: "◆",
  sliders: "≡",
  smartphone: "▯",
  sun: "☀",
  target: "◎",
  "trash-2": "×",
  "trending-up": "↗",
  unlock: "□",
  user: "●",
  users: "●●",
  x: "×",
  zap: "⚡"
};

function isVitestRuntime(): boolean {
  try {
    return (
      typeof process !== "undefined" &&
      typeof process.env === "object" &&
      process.env !== null &&
      Boolean(process.env.VITEST)
    );
  } catch {
    return false;
  }
}

function unwrapVectorIconComponent(
  candidate: unknown,
  depth: number = 0
): VectorIconComponent | null {
  if (depth > 3 || candidate === null || candidate === undefined) {
    return null;
  }
  if (typeof candidate === "function") {
    return candidate as VectorIconComponent;
  }
  if (typeof candidate === "object") {
    const obj = candidate as ModuleWithDefault;
    if (obj.Feather !== undefined && obj.Feather !== candidate) {
      const nested = unwrapVectorIconComponent(obj.Feather, depth + 1);
      if (nested) {
        return nested;
      }
    }
    if (obj.default !== undefined && obj.default !== candidate) {
      const nested = unwrapVectorIconComponent(obj.default, depth + 1);
      if (nested) {
        return nested;
      }
    }
    // React forwardRef / memo component objects expose $$typeof
    if ("$$typeof" in obj) {
      return candidate as unknown as VectorIconComponent;
    }
  }
  return null;
}

let cachedFeatherIcon: VectorIconComponent | null | undefined = undefined;

function resolveFeatherIcon(): VectorIconComponent | null {
  if (cachedFeatherIcon !== undefined) {
    return cachedFeatherIcon;
  }
  if (isVitestRuntime()) {
    cachedFeatherIcon = null;
    return null;
  }
  try {
    if (typeof require === "function") {
      const loaded: unknown = require("@expo/vector-icons/Feather") as unknown;
      const iconComp = unwrapVectorIconComponent(loaded);
      cachedFeatherIcon = iconComp;
      return iconComp;
    }
  } catch {
    // Native icon font package unavailable; use lightweight glyph fallback.
  }
  cachedFeatherIcon = null;
  return null;
}

export function AppIcon({
  name,
  size = 18,
  color = "#111827",
  style,
  testID
}: AppIconProps): React.ReactElement {
  const FeatherComponent = resolveFeatherIcon();
  if (FeatherComponent) {
    return (
      <FeatherComponent
        name={name}
        size={size}
        color={color}
        style={style}
        testID={testID}
      />
    );
  }

  return (
    <Text
      {...(testID !== undefined ? { testID } : {})}
      style={[
        {
          fontSize: Math.max(11, Math.round(size * 0.9)),
          lineHeight: Math.round(size * 1.15),
          color,
          fontWeight: "600",
          textAlign: "center"
        },
        style
      ]}
    >
      {FALLBACK_GLYPHS[name]}
    </Text>
  );
}
