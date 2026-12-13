import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { packageManager } from "./checks.ts";
import { isRecord } from "./errors.ts";

// 가드레일 킷의 검증 CLI를 제품 프로젝트에 두는 자리와 실행하는 스크립트다.
export const APP_CLI_DIR = join("tools", "agent-app");
export const APP_SCRIPT = "node tools/agent-app/cli.mjs";
export const PACKAGE_FILE = "package.json";

const WEB_PACKAGES = ["react", "next"];
const ADD_PLAYWRIGHT: Record<string, string> = {
  npm: "npm i -D playwright",
  pnpm: "pnpm add -D playwright",
  yarn: "yarn add -D playwright",
  bun: "bun add -d playwright",
};
const NOT_WEB = "웹 프로젝트가 아니어서 검증 CLI를 쓰지 않는다.";

export type PackageFile =
  | { data: Record<string, unknown>; text: string; problem: null }
  | { data: null; text: null; problem: string };

// web은 package.json의 dependencies나 devDependencies에 react나 next가 있다는 뜻이다.
// reason은 web이 false인 이유다. script는 scripts.app의 값이다.
export type AppCliFacts = {
  web: boolean;
  reason: string | null;
  script: string | null;
  playwright: boolean;
  next: string;
};

export function readPackage(root: string): PackageFile {
  const file = join(root, PACKAGE_FILE);
  const problem = (text: string): PackageFile => ({
    data: null,
    text: null,
    problem: text,
  });
  if (!existsSync(file)) return problem("package.json이 없다.");
  const text = readFileSync(file, "utf8");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return problem("package.json을 JSON으로 읽을 수 없다.");
  }
  if (!isRecord(data)) return problem("package.json이 객체가 아니다.");
  if (data.scripts !== undefined && !isRecord(data.scripts)) {
    return problem("package.json의 scripts가 객체가 아니다.");
  }
  return { data, text, problem: null };
}

export function dependsOn(
  data: Record<string, unknown>,
  name: string,
): boolean {
  return [data.dependencies, data.devDependencies].some(
    (packages) => isRecord(packages) && Object.hasOwn(packages, name),
  );
}

export function isWebProject(data: Record<string, unknown>): boolean {
  return WEB_PACKAGES.some((name) => dependsOn(data, name));
}

export function appScript(data: Record<string, unknown>): unknown {
  return isRecord(data.scripts) ? data.scripts.app : undefined;
}

export function addPlaywrightCommand(root: string): string {
  return ADD_PLAYWRIGHT[packageManager(root)] ?? "npm i -D playwright";
}

function nextStep(
  root: string,
  script: string | null,
  playwright: boolean,
): string {
  if (script !== null && script !== APP_SCRIPT) {
    return `package.json의 scripts.app에 검증 CLI가 아닌 명령이 있다. b58 init은 이 값을 바꾸지 않는다. 검증 CLI를 쓰려면 사용자가 scripts.app을 "${APP_SCRIPT}"로 바꾼다.`;
  }
  if (script === null || !existsSync(join(root, APP_CLI_DIR, "cli.mjs"))) {
    return "b58 init을 실행해서 검증 CLI를 설치한다.";
  }
  if (!playwright) {
    return `${addPlaywrightCommand(root)}로 playwright를 설치한 뒤 npm run app -- doctor를 실행한다.`;
  }
  return "npm run app -- doctor를 실행한다.";
}

export function describeAppCli(root: string): AppCliFacts {
  const found = readPackage(root);
  const notWeb = (reason: string): AppCliFacts => ({
    web: false,
    reason,
    script: null,
    playwright: false,
    next: NOT_WEB,
  });
  if (found.problem !== null) return notWeb(found.problem);
  const { data } = found;
  if (!isWebProject(data)) {
    return notWeb(
      "package.json의 dependencies와 devDependencies에 react와 next가 없다.",
    );
  }
  const value = appScript(data);
  const script =
    value === undefined
      ? null
      : typeof value === "string"
        ? value
        : JSON.stringify(value);
  const playwright = dependsOn(data, "playwright");
  return {
    web: true,
    reason: null,
    script,
    playwright,
    next: nextStep(root, script, playwright),
  };
}
