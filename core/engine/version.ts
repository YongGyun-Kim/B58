import pkg from "../../package.json";

declare const B58_VERSION: string | undefined;

export const IS_RELEASE = typeof B58_VERSION === "string";

export const VERSION: string =
  typeof B58_VERSION === "string" ? B58_VERSION : `${pkg.version}-dev`;

export function compareVersions(left: string, right: string): number {
  const parse = (version: string): number[] => {
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
    return match === null ? [0, 0, 0] : match.slice(1).map(Number);
  };
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
