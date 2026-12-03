import React from "react";
import * as ReactNative from "react-native";
import type {
  ImageProps,
  ImageSourcePropType,
  ImageStyle,
  StyleProp
} from "react-native";
import { View } from "react-native";
import brandMarkAsset from "../../assets/brand-mark.png";

function resolveBrandMarkSource(candidate: unknown): ImageSourcePropType {
  let resolved: unknown = candidate;
  if (
    typeof resolved === "object" &&
    resolved !== null &&
    "default" in resolved
  ) {
    resolved = (resolved as { readonly default?: unknown }).default;
  }
  if (typeof resolved === "string") {
    return { uri: resolved };
  }
  return resolved as ImageSourcePropType;
}

function resolveNativeImageComponent(): React.ComponentType<ImageProps> | null {
  try {
    const candidate: unknown = ReactNative.Image;
    if (
      typeof candidate === "function" ||
      (typeof candidate === "object" && candidate !== null)
    ) {
      return candidate as React.ComponentType<ImageProps>;
    }
    return null;
  } catch {
    return null;
  }
}

const BRAND_MARK_SOURCE: ImageSourcePropType =
  resolveBrandMarkSource(brandMarkAsset);

export interface BrandMarkProps {
  readonly size?: number;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ImageStyle>;
}

/**
 * Reusable DeHealth Vaulted Pulse hexagon mark.
 * Renders the transparent `brand-mark.png` asset with `resizeMode="contain"`,
 * degrading cleanly if a headless test mock omits `react-native.Image`.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({
  size = 40,
  testID,
  accessibilityLabel = "DeHealth logo",
  style
}) => {
  const dimensions = { width: size, height: size };
  const NativeImage = resolveNativeImageComponent();

  if (NativeImage === null) {
    return (
      <View
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        testID={testID}
        style={dimensions}
      />
    );
  }

  return (
    <NativeImage
      source={BRAND_MARK_SOURCE}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={[dimensions, style]}
    />
  );
};
