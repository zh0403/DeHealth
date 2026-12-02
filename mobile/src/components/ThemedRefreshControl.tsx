import React from "react";
import { RefreshControl } from "react-native";
import { ThemeTokens } from "../theme";

export interface ThemedRefreshControlOptions {
  readonly refreshing: boolean;
  readonly onRefresh?: () => void | Promise<void>;
  readonly theme: ThemeTokens;
  readonly testID?: string;
}

/**
 * Builds a themed React Native `RefreshControl` when an `onRefresh` handler is
 * provided and `RefreshControl` is available in the runtime (safely returns
 * `undefined` in headless Vitest environments whose minimal RN mock omits it).
 */
export function createThemedRefreshControl(
  options: ThemedRefreshControlOptions
): React.ReactElement | undefined {
  if (!options.onRefresh) {
    return undefined;
  }

  try {
    const RefreshControlComponent = RefreshControl;
    if (
      typeof RefreshControlComponent !== "function" &&
      (typeof RefreshControlComponent !== "object" ||
        RefreshControlComponent === null)
    ) {
      return undefined;
    }

    return (
      <RefreshControlComponent
        testID={options.testID}
        refreshing={options.refreshing}
        onRefresh={() => {
          void options.onRefresh?.();
        }}
        tintColor={options.theme.colors.accent}
        colors={[options.theme.colors.accent]}
        progressBackgroundColor={options.theme.colors.surface}
      />
    );
  } catch {
    return undefined;
  }
}
