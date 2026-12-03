import { Address } from "@dehealth/shared";
import * as fs from "node:fs";
import * as path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

interface CapturedImageProps {
  readonly source?: unknown;
  readonly resizeMode?: unknown;
  readonly accessibilityLabel?: unknown;
  readonly testID?: unknown;
  readonly style?: unknown;
}

const capturedImages: CapturedImageProps[] = [];

function cleanDomProps(props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof props.testID === "string") {
    out["data-testid"] = props.testID;
  }
  if (typeof props.accessibilityLabel === "string") {
    out["aria-label"] = props.accessibilityLabel;
  }
  if (typeof props.accessibilityRole === "string") {
    out.role = props.accessibilityRole;
  }
  return out;
}

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  },
  View: (props: Record<string, unknown>) =>
    React.createElement("div", cleanDomProps(props), props.children as React.ReactNode),
  ScrollView: (props: Record<string, unknown>) =>
    React.createElement("div", cleanDomProps(props), props.children as React.ReactNode),
  Text: (props: Record<string, unknown>) =>
    React.createElement("span", cleanDomProps(props), props.children as React.ReactNode),
  Modal: (props: Record<string, unknown>) =>
    props.visible === false
      ? null
      : React.createElement("div", cleanDomProps(props), props.children as React.ReactNode),
  Pressable: (props: Record<string, unknown>) => {
    const children =
      typeof props.children === "function"
        ? (props.children as (state: { pressed: boolean }) => React.ReactNode)({
            pressed: false
          })
        : (props.children as React.ReactNode);
    return React.createElement("button", cleanDomProps(props), children);
  },
  Image: (props: Record<string, unknown>) => {
    capturedImages.push({
      source: props.source,
      resizeMode: props.resizeMode,
      accessibilityLabel: props.accessibilityLabel,
      testID: props.testID,
      style: props.style
    });
    const src =
      typeof props.source === "object" &&
      props.source !== null &&
      "uri" in props.source &&
      typeof (props.source as { readonly uri?: unknown }).uri === "string"
        ? (props.source as { readonly uri: string }).uri
        : typeof props.source === "number"
          ? String(props.source)
          : "";
    return React.createElement("img", {
      ...cleanDomProps(props),
      src,
      alt: typeof props.accessibilityLabel === "string" ? props.accessibilityLabel : "",
      "data-resize-mode": typeof props.resizeMode === "string" ? props.resizeMode : ""
    });
  }
}));

import { BrandMark } from "../components/BrandMark";
import { StreakFlameHeader } from "../components/StreakFlameHeader";
import { LoginScreen } from "../screens/LoginScreen";
import { ThemeMode, ThemeProvider } from "../theme";

const MOBILE_ROOT = path.resolve(__dirname, "..", "..");
const ASSETS_DIR = path.join(MOBILE_ROOT, "assets");
const APP_JSON_PATH = path.join(MOBILE_ROOT, "app.json");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TEST_ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

interface PngHeaderInfo {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly colorType: number;
}

function readPngHeader(filePath: string): PngHeaderInfo {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(buf.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf.readUInt8(24),
    colorType: buf.readUInt8(25)
  };
}

interface ExpoSplashConfig {
  readonly image?: string;
  readonly resizeMode?: string;
  readonly backgroundColor?: string;
  readonly dark?: {
    readonly image?: string;
    readonly resizeMode?: string;
    readonly backgroundColor?: string;
  };
}

interface ExpoAppJson {
  readonly expo: {
    readonly icon?: string;
    readonly userInterfaceStyle?: string;
    readonly splash?: ExpoSplashConfig;
    readonly ios?: {
      readonly splash?: ExpoSplashConfig;
    };
    readonly android?: {
      readonly adaptiveIcon?: {
        readonly foregroundImage?: string;
        readonly backgroundColor?: string;
      };
      readonly splash?: ExpoSplashConfig;
    };
    readonly web?: {
      readonly favicon?: string;
    };
  };
}

describe("Hybrid Brand Asset Pack & UI Integration", () => {
  it("contains all 5 generated PNG assets with exact dimensions and color types", () => {
    const expectedAssets: readonly {
      readonly file: string;
      readonly width: number;
      readonly height: number;
      readonly colorType: number;
    }[] = [
      { file: "brand-mark.png", width: 512, height: 512, colorType: 6 },
      { file: "icon.png", width: 1024, height: 1024, colorType: 2 },
      { file: "adaptive-icon.png", width: 1024, height: 1024, colorType: 6 },
      { file: "splash.png", width: 1024, height: 1024, colorType: 6 },
      { file: "favicon.png", width: 64, height: 64, colorType: 6 }
    ];

    for (const spec of expectedAssets) {
      const fullPath = path.join(ASSETS_DIR, spec.file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const hdr = readPngHeader(fullPath);
      expect(hdr.width).toBe(spec.width);
      expect(hdr.height).toBe(spec.height);
      expect(hdr.bitDepth).toBe(8);
      expect(hdr.colorType).toBe(spec.colorType);
    }
  });

  it("wires every Hybrid asset path and light/dark palette into mobile/app.json", () => {
    const raw = fs.readFileSync(APP_JSON_PATH, "utf8");
    const parsed = JSON.parse(raw) as ExpoAppJson;
    const { expo } = parsed;

    expect(expo.icon).toBe("./assets/icon.png");
    expect(expo.userInterfaceStyle).toBe("automatic");
    expect(expo.splash?.image).toBe("./assets/splash.png");
    expect(expo.splash?.resizeMode).toBe("contain");
    expect(expo.splash?.backgroundColor).toBe("#F8FAFC");

    expect(expo.android?.adaptiveIcon?.foregroundImage).toBe(
      "./assets/adaptive-icon.png"
    );
    expect(expo.android?.adaptiveIcon?.backgroundColor).toBe("#0F172A");

    expect(expo.ios?.splash?.backgroundColor).toBe("#F8FAFC");
    expect(expo.ios?.splash?.dark?.backgroundColor).toBe("#0F172A");
    expect(expo.ios?.splash?.dark?.image).toBe("./assets/splash.png");

    expect(expo.android?.splash?.backgroundColor).toBe("#F8FAFC");
    expect(expo.android?.splash?.dark?.backgroundColor).toBe("#0F172A");
    expect(expo.android?.splash?.dark?.image).toBe("./assets/splash.png");

    expect(expo.web?.favicon).toBe("./assets/favicon.png");

    const referencedPaths = [
      expo.icon,
      expo.splash?.image,
      expo.ios?.splash?.image,
      expo.ios?.splash?.dark?.image,
      expo.android?.adaptiveIcon?.foregroundImage,
      expo.android?.splash?.image,
      expo.android?.splash?.dark?.image,
      expo.web?.favicon
    ].filter((p): p is string => typeof p === "string");

    expect(referencedPaths.length).toBe(8);
    for (const relPath of referencedPaths) {
      const resolved = path.resolve(MOBILE_ROOT, relPath);
      expect(fs.existsSync(resolved)).toBe(true);
    }
  });

  it("renders BrandMark with resolved image source, resizeMode=contain, and explicit size", () => {
    capturedImages.length = 0;
    const html = renderToStaticMarkup(
      React.createElement(BrandMark, { size: 48, testID: "standalone-brand-mark" })
    );

    expect(html).toContain('data-testid="standalone-brand-mark"');
    expect(html).toContain('aria-label="DeHealth logo"');
    expect(html).toContain('data-resize-mode="contain"');
    expect(capturedImages.length).toBe(1);
    const img = capturedImages[0];
    expect(img?.source).toBeTruthy();
    expect(img?.resizeMode).toBe("contain");
    expect(img?.style).toEqual([{ width: 48, height: 48 }, undefined]);
  });

  it.each<ThemeMode>(["light", "dark"])(
    "renders LoginScreen and StreakFlameHeader cleanly with BrandMark in %s theme",
    (mode) => {
      capturedImages.length = 0;

      const loginHtml = renderToStaticMarkup(
        React.createElement(
          ThemeProvider,
          { initialMode: mode, storageAdapter: null },
          React.createElement(LoginScreen, {
            onSignInWithGoogle: () => undefined,
            onSignInWithWalletConnect: () => undefined,
            isSupabaseConfigured: true,
            isWalletConnectConfigured: true
          })
        )
      );

      expect(loginHtml).toContain('data-testid="login-screen"');
      expect(loginHtml).toContain('data-testid="login-brand-mark"');
      expect(loginHtml).toContain('data-testid="theme-toggle-btn"');
      expect(loginHtml).toContain('data-testid="login-google-button"');
      expect(loginHtml).toContain('data-testid="login-walletconnect-button"');
      expect(loginHtml).toContain('data-testid="login-walletconnect-status"');
      expect(loginHtml).toContain("DeHealth Protocol");

      const headerHtml = renderToStaticMarkup(
        React.createElement(
          ThemeProvider,
          { initialMode: mode, storageAdapter: null },
          React.createElement(StreakFlameHeader, {
            userAddress: TEST_ADDRESS,
            streakCount: 7,
            tokenBalanceDht: "42.5",
            isFatigueScaled: false
          })
        )
      );

      expect(headerHtml).toContain('data-testid="header-primary-row"');
      expect(headerHtml).toContain('data-testid="header-brand-mark"');
      expect(headerHtml).toContain('data-testid="theme-toggle-btn"');
      expect(headerHtml).toContain('data-testid="header-wallet-copy-pill"');
      expect(headerHtml).toContain('data-testid="header-metrics-row"');
      expect(headerHtml).toContain("DeHealth");
      expect(headerHtml).toContain("7d");
      expect(headerHtml).toContain("42.5 DHT");

      expect(capturedImages.length).toBe(2);
      expect(capturedImages[0]?.testID).toBe("login-brand-mark");
      expect(capturedImages[0]?.source).toBeTruthy();
      expect(capturedImages[1]?.testID).toBe("header-brand-mark");
      expect(capturedImages[1]?.source).toBeTruthy();
    }
  );
});
