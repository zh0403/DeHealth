/**
 * Hermes-compatible replacement for `es-toolkit/dist/[compat/]string/words`.
 *
 * `es-toolkit` constructs `RegExp(..., 'gu')` with Unicode property escapes
 * (`\p{Lu}`, `\p{Emoji_Presentation}`, etc.), which throws `Invalid RegExp: Invalid escape`
 * at module evaluation time in Hermes (React Native 0.74 / Expo SDK 51).
 */

export const CASE_SPLIT_PATTERN =
  /[A-Z\u00C0-\u00D6\u00D8-\u00DE]{2,}(?=[A-Z\u00C0-\u00D6\u00D8-\u00DE][a-z\u00DF-\u00F6\u00F8-\u00FF]+[0-9]*|\b)|[A-Z\u00C0-\u00D6\u00D8-\u00DE]?[a-z\u00DF-\u00F6\u00F8-\u00FF]+[0-9]*|[A-Z\u00C0-\u00D6\u00D8-\u00DE]|[0-9]+/g;

function coerceToString(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => coerceToString(item)).join(",");
  }
  const str = String(value);
  return str === "0" && Object.is(Number(value), -0) ? "-0" : str;
}

export function words(
  str: unknown,
  pattern: RegExp | string | number = CASE_SPLIT_PATTERN,
  guard?: unknown
): string[] {
  const input = coerceToString(str);
  if (input.length === 0) {
    return [];
  }

  let effectivePattern: RegExp | string =
    guard || pattern === undefined ? CASE_SPLIT_PATTERN : typeof pattern === "number" ? String(pattern) : pattern;

  if (typeof effectivePattern === "string") {
    effectivePattern = new RegExp(effectivePattern, "g");
  }

  const matched = Array.from(input.match(effectivePattern) ?? []);
  return matched.filter((segment) => segment !== "");
}
