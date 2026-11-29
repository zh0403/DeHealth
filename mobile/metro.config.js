const fs = require("fs");
const path = require("path");
const { getDefaultConfig } = require("@expo/metro-config");

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, "..");
const esToolkitWordsShimPath = path.resolve(
  projectRoot,
  "src/runtime/esToolkitWordsShim.ts"
);
const ES_TOOLKIT_WORDS_PATTERN =
  /[\\/]es-toolkit[\\/]dist[\\/](?:compat[\\/])?string[\\/]words\.(?:mjs|js|cjs)$/i;
const TSLIB_NON_CJS_PATTERN =
  /^([\\/].*[\\/]node_modules[\\/]tslib)[\\/](?:modules[\\/]index\.m?js|tslib\.es6\.m?js)$/i;
const TSLIB_WIN_NON_CJS_PATTERN =
  /^([a-zA-Z]:[\\/].*[\\/]node_modules[\\/]tslib)[\\/](?:modules[\\/]index\.m?js|tslib\.es6\.m?js)$/i;
const RELATIVE_NODE_MODULES_PREFIX = /^(?:\.[\\/])?node_modules[\\/]/;

/** @type {import("expo/metro-config").MetroConfig} */
const config = getDefaultConfig(projectRoot);

config.watchFolders = [monorepoRoot];
config.resolver = config.resolver || {};
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(monorepoRoot, "node_modules")
];
function resolvePackageRoot(pkgName) {
  const localDir = path.resolve(projectRoot, "node_modules", pkgName);
  if (fs.existsSync(path.join(localDir, "package.json"))) {
    return localDir;
  }
  return path.resolve(monorepoRoot, "node_modules", pkgName);
}

config.resolver.extraNodeModules = {
  ...(config.resolver.extraNodeModules || {}),
  "react-native": resolvePackageRoot("react-native"),
  "@walletconnect/universal-provider": resolvePackageRoot(
    "@walletconnect/universal-provider"
  )
};
// Keep Package Exports disabled (Expo SDK 51 default) so mixed CJS/ESM packages
// like tslib/modules/index.js and @noble/hashes subpaths do not mismatch.
config.resolver.unstable_enablePackageExports = false;
config.resolver.sourceExts = Array.from(
  new Set([...(config.resolver.sourceExts || []), "cjs", "mjs"])
);

function resolveToTslibCjs(filePath) {
  const match =
    TSLIB_WIN_NON_CJS_PATTERN.exec(filePath) ||
    TSLIB_NON_CJS_PATTERN.exec(filePath);
  if (!match || !match[1]) {
    return null;
  }
  const cjsEntry = path.join(match[1], "tslib.js");
  return fs.existsSync(cjsEntry) ? cjsEntry : null;
}

const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  let effectiveContext = context;
  let effectiveModuleName = moduleName;

  if (RELATIVE_NODE_MODULES_PREFIX.test(effectiveModuleName)) {
    effectiveModuleName = effectiveModuleName
      .replace(RELATIVE_NODE_MODULES_PREFIX, "")
      .replace(/\\/g, "/");
    effectiveContext = {
      ...effectiveContext,
      originModulePath: path.join(monorepoRoot, "package.json")
    };
  }

  if (
    effectiveModuleName === "tslib" ||
    effectiveModuleName.startsWith("tslib/modules") ||
    effectiveModuleName.startsWith("tslib/tslib.es6")
  ) {
    effectiveModuleName = "tslib";
    effectiveContext = {
      ...effectiveContext,
      unstable_enablePackageExports: false,
      mainFields: ["main"]
    };
  } else if (effectiveModuleName.startsWith("@walletconnect/")) {
    effectiveContext = {
      ...effectiveContext,
      unstable_enablePackageExports: false,
      mainFields:
        platform === "web"
          ? ["main", "browser", "module"]
          : ["react-native", "main"]
    };
  }

  const resolution = upstreamResolveRequest
    ? upstreamResolveRequest(effectiveContext, effectiveModuleName, platform)
    : effectiveContext.resolveRequest(
        effectiveContext,
        effectiveModuleName,
        platform
      );

  if (resolution && resolution.type === "sourceFile") {
    if (ES_TOOLKIT_WORDS_PATTERN.test(resolution.filePath)) {
      return {
        type: "sourceFile",
        filePath: esToolkitWordsShimPath
      };
    }

    const tslibCjs = resolveToTslibCjs(resolution.filePath);
    if (tslibCjs) {
      return {
        type: "sourceFile",
        filePath: tslibCjs
      };
    }
  }

  return resolution;
};

module.exports = config;
