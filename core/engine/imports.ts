import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  posix,
  relative,
  sep,
} from "node:path";

export type Loader = "ts" | "tsx" | "jsx";

// 확장자마다 import를 읽을 때 쓰는 문법이다. .js 파일에도 JSX가 흔해서 jsx로 읽는다.
export const LOADERS: Record<string, Loader> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  ".js": "jsx",
  ".jsx": "jsx",
  ".mjs": "jsx",
  ".cjs": "jsx",
};
// scanImports는 형만 가져오는 import를 뺀다. 형만 담은 파일도 화면에 닿게 하려고 그 import를 따로 찾는다.
const TYPE_IMPORT =
  /\b(?:import|export)\s+type\b[^"';]*?\bfrom\s*["']([^"'\n]+)["']/g;
const BRACED_IMPORT =
  /\b(?:import|export)\s*\{([^}]*)\}\s*from\s*["']([^"'\n]+)["']/g;
const TYPE_SPECIFIER = /(?:^|[\s,])type\s/;
// Next.js가 화면(page)을 감싸는 파일이다. 같은 폴더와 위쪽 폴더에 있으면 그 화면의 입구로 친다.
const NEXT_PAGE = "page";
const NEXT_APP_DIR = "app";
const NEXT_WRAPPERS = new Set([
  "layout",
  "template",
  "loading",
  "error",
  "not-found",
]);
// 실행 파일의 첫 줄(#!)이다. scanImports는 이 줄이 있으면 오류를 내므로 읽기 전에 뺀다.
export const SHEBANG = /^\uFEFF?#!.*/;
const MAX_SOURCE_BYTES = 4 * 1024 * 1024;

const transpilers = new Map<Loader, Bun.Transpiler>();

function transpiler(loader: Loader): Bun.Transpiler {
  const known = transpilers.get(loader);
  if (known !== undefined) return known;
  const created = new Bun.Transpiler({ loader });
  transpilers.set(loader, created);
  return created;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function stem(name: string): string | null {
  const extension = extname(name);
  return extension in LOADERS ? name.slice(0, -extension.length) : null;
}

// 입구가 app 폴더 아래의 page 파일이면 그 폴더부터 app 폴더까지의 layout, template, loading, error, not-found 파일이다.
// app 폴더가 여러 겹이면 가장 가까운 것을 쓴다.
function nextWrappers(base: string, entry: string): string[] {
  const parts = entry.split("/");
  if (stem(parts.at(-1) ?? "") !== NEXT_PAGE) return [];
  const app = parts.slice(0, -1).lastIndexOf(NEXT_APP_DIR);
  if (app === -1) return [];
  const found: string[] = [];
  for (let depth = parts.length - 1; depth > app; depth -= 1) {
    const dir = parts.slice(0, depth).join("/");
    let names: string[];
    try {
      names = readdirSync(join(base, dir));
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      const kind = stem(name);
      if (kind !== null && NEXT_WRAPPERS.has(kind))
        found.push(`${dir}/${name}`);
    }
  }
  return found;
}

function isInside(path: string): boolean {
  return (
    path !== "" &&
    path !== ".." &&
    !path.startsWith("../") &&
    !isAbsolute(path) &&
    !path.split("/").includes("node_modules")
  );
}

// 프로젝트 안의 파일로 풀린 것만 돌려준다. node_modules의 파일, 프로젝트 밖의 파일, node:fs 같은 내장 모듈은 버린다.
function resolveInside(
  base: string,
  specifier: string,
  dir: string,
): string | null {
  let resolved: string;
  try {
    resolved = Bun.resolveSync(specifier, dir);
  } catch {
    return null;
  }
  if (!isAbsolute(resolved)) return null;
  const path = relative(base, resolved).split(sep).join("/");
  return isInside(path) ? path : null;
}

function readImports(base: string, path: string): string[] {
  const loader = LOADERS[extname(path)];
  if (loader === undefined) return [];
  const file = join(base, path);
  let source: string;
  try {
    if (statSync(file).size > MAX_SOURCE_BYTES) return [];
    source = readFileSync(file, "utf8").replace(SHEBANG, "");
  } catch {
    return [];
  }
  const specifiers = new Set<string>();
  try {
    for (const item of transpiler(loader).scanImports(source)) {
      specifiers.add(item.path);
    }
  } catch {
    // 문법 오류가 있는 파일은 아래의 형 import만 읽는다.
  }
  for (const match of source.matchAll(TYPE_IMPORT)) {
    if (match[1] !== undefined) specifiers.add(match[1]);
  }
  for (const match of source.matchAll(BRACED_IMPORT)) {
    if (match[2] !== undefined && TYPE_SPECIFIER.test(match[1] ?? "")) {
      specifiers.add(match[2]);
    }
  }
  const dir = dirname(file);
  return [...specifiers].flatMap((specifier) => {
    const target = resolveInside(base, specifier, dir);
    return target === null ? [] : [target];
  });
}

// 입구 파일에서 import를 앞으로 따라가 닿는 프로젝트 안 파일의 집합을 계산하는 함수를 돌려준다.
// 경로는 root에서 본 상대 경로이고 입구 파일도 들어간다. 없는 입구, 풀지 못한 import, 읽지 못한 파일은 건너뛴다.
// 돌려준 함수를 여러 번 부르면 파일마다 읽은 import를 다시 쓴다.
export function importGraph(root: string): (entries: string[]) => Set<string> {
  let base = root;
  try {
    // Bun.resolveSync는 심볼릭 링크를 푼 경로를 돌려준다. 비교하려면 root도 풀어 둔다.
    base = realpathSync(root);
  } catch {
    // root를 풀지 못하면 그대로 쓴다.
  }
  const cache = new Map<string, string[]>();
  const importsOf = (path: string): string[] => {
    const known = cache.get(path);
    if (known !== undefined) return known;
    const found = readImports(base, path);
    cache.set(path, found);
    return found;
  };
  return (entries) => {
    const queue = entries
      .map((entry) => posix.normalize(entry))
      .filter(isInside)
      .flatMap((entry) => [entry, ...nextWrappers(base, entry)]);
    const reached = new Set<string>();
    for (let index = 0; index < queue.length; index += 1) {
      const path = queue[index] ?? "";
      if (reached.has(path) || !isFile(join(base, path))) continue;
      reached.add(path);
      queue.push(...importsOf(path));
    }
    return reached;
  };
}
