import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dir, "..");
const TARGETS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"];
const HOST = `${process.platform}-${process.arch}`;
const VERSION_FORMAT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const USAGE = `bun scripts/package.ts build --version <버전> --out <폴더> <대상...>
bun scripts/package.ts manifest --version <버전> --out <폴더>

대상: ${TARGETS.join(", ")}, current(이 기기)`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function build(version: string, out: string, targets: string[]): void {
  const work = mkdtempSync(join(tmpdir(), "b58-package-"));
  try {
    for (const target of targets) {
      const binary = join(work, `b58-${target}`);
      // 기능 지도의 import 계산은 Bun.resolveSync로 제품의 tsconfig.json의 paths와 package.json의 imports를 푼다.
      // 실행 파일은 이 두 파일을 기본으로 읽지 않아서 두 옵션으로 켠다. 끄면 @/ 같은 별칭이 풀리지 않는다.
      const result = spawnSync(
        process.execPath,
        [
          "build",
          "--compile",
          "--compile-autoload-tsconfig",
          "--compile-autoload-package-json",
          `--target=bun-${target}`,
          "--define",
          `B58_VERSION=${JSON.stringify(version)}`,
          "--asset=core/stages",
          "--asset=core/checks",
          "--asset=harness",
          "--asset=core/guardrails/tools/agent-app",
          "core/engine/cli.ts",
          `--outfile=${binary}`,
        ],
        { cwd: ROOT, stdio: "inherit" },
      );
      if (result.status !== 0) fail(`빌드하지 못했다: ${target}`);
      const file = join(out, `b58-${target}.gz`);
      writeFileSync(file, Bun.gzipSync(readFileSync(binary)));
      console.log(file);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function manifest(version: string, out: string): void {
  const assets: Record<string, { file: string; sha256: string }> = {};
  const checksums: string[] = [];
  for (const file of readdirSync(out).sort()) {
    const match = /^b58-(.+)\.gz$/.exec(file);
    if (match === null || match[1] === undefined) continue;
    const sha256 = new Bun.CryptoHasher("sha256")
      .update(readFileSync(join(out, file)))
      .digest("hex");
    assets[match[1]] = { file, sha256 };
    checksums.push(`${sha256}  ${file}`);
  }
  if (checksums.length === 0) fail(`실행 파일이 없다: ${out}`);
  writeFileSync(
    join(out, "manifest.json"),
    `${JSON.stringify({ version, assets }, null, 2)}\n`,
  );
  writeFileSync(join(out, "checksums.txt"), `${checksums.join("\n")}\n`);
  console.log(`${Object.keys(assets).join(", ")} (${version})`);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { version: { type: "string" }, out: { type: "string" } },
});
const [command, ...names] = positionals;
const version = (values.version ?? "").replace(/^v/, "");
if (!VERSION_FORMAT.test(version) || values.out === undefined) fail(USAGE);
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

if (command === "build") {
  const targets = names.map((name) => (name === "current" ? HOST : name));
  const unknown = targets.find((target) => !TARGETS.includes(target));
  if (targets.length === 0 || unknown !== undefined) fail(USAGE);
  build(version, out, targets);
} else if (command === "manifest" && names.length === 0) {
  manifest(version, out);
} else {
  fail(USAGE);
}
