import React, { useEffect, useRef } from "react";
import {
  Animated,
  DimensionValue,
  Platform,
  StyleProp,
  View,
  ViewStyle
} from "react-native";
import { useTheme } from "../theme";

export interface SkeletonBlockProps {
  readonly width?: DimensionValue;
  readonly height: number;
  readonly borderRadius?: number;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly animated?: boolean;
}

const PULSE_MIN_OPACITY = 0.48;
const PULSE_MAX_OPACITY = 0.92;
const PULSE_HALF_DURATION_MS = 750;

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

function isAnimatedPulseAvailable(): boolean {
  if (isVitestRuntime()) {
    return false;
  }
  try {
    return (
      typeof Animated === "object" &&
      Animated !== null &&
      typeof Animated.Value === "function" &&
      typeof Animated.timing === "function" &&
      typeof Animated.sequence === "function" &&
      typeof Animated.loop === "function" &&
      (typeof Animated.View === "function" ||
        (typeof Animated.View === "object" && Animated.View !== null))
    );
  } catch {
    return false;
  }
}

function getUseNativeDriver(): boolean {
  try {
    return typeof Platform !== "undefined" && Platform.OS !== "web";
  } catch {
    return false;
  }
}

/**
 * Theme-aware loading skeleton placeholder using `theme.colors.surfaceMuted`
 * with a gentle opacity pulse. Falls back to a static `<View>` in Vitest or
 * runtimes without `Animated` so zero timers leak during tests.
 */
export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({
  width = "100%",
  height,
  borderRadius,
  style,
  testID,
  animated = true
}) => {
  const { theme } = useTheme();
  const canPulse = animated && isAnimatedPulseAvailable();
  const opacityRef = useRef<Animated.Value | null>(null);

  if (canPulse && opacityRef.current === null) {
    opacityRef.current = new Animated.Value(PULSE_MIN_OPACITY);
  }

  useEffect(() => {
    if (!canPulse || !opacityRef.current) {
      return;
    }

    const opacity = opacityRef.current;
    const useNativeDriver = getUseNativeDriver();
    let loopAnimation: Animated.CompositeAnimation | null = null;

    try {
      opacity.setValue(PULSE_MIN_OPACITY);
      loopAnimation = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, {
            toValue: PULSE_MAX_OPACITY,
            duration: PULSE_HALF_DURATION_MS,
            useNativeDriver
          }),
          Animated.timing(opacity, {
            toValue: PULSE_MIN_OPACITY,
            duration: PULSE_HALF_DURATION_MS,
            useNativeDriver
          })
        ])
      );
      loopAnimation.start();
    } catch {
      opacity.setValue(1);
    }

    return () => {
      try {
        if (loopAnimation && typeof loopAnimation.stop === "function") {
          loopAnimation.stop();
        }
      } catch {
        // Non-fatal animation teardown guard.
      }
    };
  }, [canPulse]);

  const baseStyle: ViewStyle = {
    width,
    height,
    borderRadius: borderRadius ?? theme.radii.sm,
    backgroundColor: theme.colors.surfaceMuted
  };

  if (!canPulse || !opacityRef.current) {
    return <View testID={testID} style={[baseStyle, style]} />;
  }

  const AnimatedView = Animated.View;
  return (
    <AnimatedView
      testID={testID}
      style={[baseStyle, { opacity: opacityRef.current }, style]}
    />
  );
};
