import { spawnSync } from "node:child_process";
import { realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EngineError, isRecord } from "./errors.ts";
import { compareVersions, IS_RELEASE, VERSION } from "./version.ts";

const DEFAULT_RELEASE_URL =
  "https://github.com/YongGyun-Kim/B58/releases/latest/download";
const MANIFEST_TIMEOUT_MS = 30 * 1000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

type Asset = { file: string; sha256: string };
type Manifest = { version: string; assets: Record<string, Asset> };

async function download(url: string, timeoutMs: number): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new EngineError(
      "update-unreachable",
      `릴리스 파일을 받지 못했다. 주소: ${url} 원인: ${reason}`,
      "네트워크를 확인하고 다시 실행한다.",
    );
  }
  if (!response.ok) {
    throw new EngineError(
      "update-unreachable",
      `릴리스 파일을 받지 못했다. 주소: ${url} 응답 코드: ${response.status}`,
      "릴리스가 게시됐는지 확인한다.",
    );
  }
  return response;
}

function isAsset(value: unknown): value is Asset {
  return (
    isRecord(value) &&
    typeof value.file === "string" &&
    typeof value.sha256 === "string"
  );
}

async function readManifest(base: string): Promise<Manifest> {
  const url = `${base}/manifest.json`;
  const response = await download(url, MANIFEST_TIMEOUT_MS);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (
    !isRecord(data) ||
    typeof data.version !== "string" ||
    !isRecord(data.assets) ||
    !Object.values(data.assets).every(isAsset)
  ) {
    throw new EngineError(
      "update-manifest-invalid",
      `릴리스 목록의 형식이 맞지 않는다. 주소: ${url}`,
      "릴리스가 끝까지 게시됐는지 확인한다.",
    );
  }
  const assets = Object.fromEntries(
    Object.entries(data.assets).filter((entry): entry is [string, Asset] =>
      isAsset(entry[1]),
    ),
  );
  return { version: data.version, assets };
}

async function install(base: string, manifest: Manifest): Promise<void> {
  const target = `${process.platform}-${process.arch}`;
  const asset = manifest.assets[target];
  if (asset === undefined) {
    const supported = Object.keys(manifest.assets).join(", ");
    throw new EngineError(
      "update-unsupported",
      `이 기기용 실행 파일이 릴리스에 없다. 기기: ${target} 릴리스가 지원하는 기기: ${supported}`,
      "지원하는 기기에서 실행한다.",
    );
  }
  const response = await download(`${base}/${asset.file}`, DOWNLOAD_TIMEOUT_MS);
  const compressed = new Uint8Array(await response.arrayBuffer());
  const sha256 = new Bun.CryptoHasher("sha256")
    .update(compressed)
    .digest("hex");
  if (sha256 !== asset.sha256) {
    throw new EngineError(
      "update-checksum",
      `받은 파일의 체크섬이 릴리스 목록과 다르다. 파일: ${asset.file}`,
      "다시 실행한다. 같은 오류가 반복되면 릴리스를 확인한다.",
    );
  }

  const executable = realpathSync(process.execPath);
  const staging = join(dirname(executable), `.b58-update-${process.pid}`);
  try {
    writeFileSync(staging, Bun.gunzipSync(compressed), { mode: 0o755 });
    const probe = spawnSync(staging, ["--version"], { encoding: "utf8" });
    if (
      probe.status !== 0 ||
      (probe.stdout ?? "").trim() !== manifest.version
    ) {
      throw new EngineError(
        "update-broken",
        "받은 실행 파일이 이 기기에서 실행되지 않거나 버전이 릴리스 목록과 다르다.",
        "기존 버전을 그대로 쓴다. 릴리스를 확인한다.",
      );
    }
    renameSync(staging, executable);
  } catch (error) {
    rmSync(staging, { force: true });
    if (error instanceof EngineError) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new EngineError(
      "update-failed",
      `실행 파일을 바꾸지 못했다. 위치: ${executable} 원인: ${reason}`,
      "설치 폴더에 쓸 권한이 있는지 확인하거나 설치 스크립트를 다시 실행한다.",
    );
  }
}

export async function update(checkOnly: boolean) {
  if (!checkOnly && !IS_RELEASE) {
    throw new EngineError(
      "not-installed",
      "소스에서 실행한 엔진은 update로 갱신할 수 없다.",
      "저장소에서 git pull을 실행한다. 확인만 하려면 --check를 붙인다.",
    );
  }
  const base = (process.env.B58_RELEASE_URL ?? DEFAULT_RELEASE_URL).replace(
    /\/+$/,
    "",
  );
  const manifest = await readManifest(base);
  const updateAvailable = compareVersions(manifest.version, VERSION) > 0;
  const summary = {
    current: VERSION,
    latest: manifest.version,
    updateAvailable,
  };
  if (checkOnly || !updateAvailable) return { ...summary, updated: false };
  await install(base, manifest);
  return { ...summary, updated: true };
}
