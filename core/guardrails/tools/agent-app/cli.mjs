#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { COMMANDS } from "./command-list.mjs";

const STATE_DIR = path.resolve(".agent-app");
const SESSION_FILE = path.join(STATE_DIR, "session.json");
const SYSTEM_BROWSERS = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"],
};


const HELP = `agent-app: 에이전트가 앱을 직접 실행하고 확인하는 CLI

사용법: npm run app -- <명령> [인자] [옵션]

명령:
${Object.entries(COMMANDS)
  .map(([name, text]) => `  ${name.padEnd(12)} ${text}`)
  .join("\n")}

대상(target)은 Playwright 선택자다:
  role=button[name="저장"]   역할과 접근성 이름 (가장 권장)
  text=저장                  보이는 텍스트
  [data-testid=save]         CSS 선택자

설정: agent-app.config.json 또는 환경 변수
  APP_URL (기본 http://localhost:5173), API_URL (기본 http://localhost:3000), AGENT_APP_PORT (기본: 프로젝트 폴더마다 다른 9300~9899의 값)
  AGENT_APP_CHROME: Playwright 브라우저 대신 쓸 Chrome/Chromium 실행 파일 경로
  지정하지 않았고 Playwright의 Chromium도 없으면 시스템에 설치된 Chrome이나 Chromium을 흔한 경로에서 찾는다

모든 출력은 JSON이다. 실패하면 "next" 필드에 다음에 할 일이 적혀 있다.
일반적인 흐름: launch, open /경로, snapshot, click ..., screenshot`;

const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);

class CliError extends Error {
  constructor(message, next, extra = {}) {
    super(message);
    this.next = next;
    this.extra = extra;
  }
}

// 디버깅 포트의 기본값을 프로젝트 폴더의 경로에서 만든다.
// 포트가 같으면 launch가 다른 프로젝트의 브라우저를 이미 떠 있는 것으로 보고 그 브라우저를 조작한다.
const defaultPort = () =>
  9300 + (createHash("sha1").update(process.cwd()).digest().readUInt16BE(0) % 600);

const loadConfig = async () => {
  const defaults = {
    appUrl: "http://localhost:5173",
    apiUrl: "http://localhost:3000",
    port: defaultPort(),
    viewport: { width: 1280, height: 800 },
    settleMs: 300,
    timeoutMs: 10000,
    featuresDir: "docs/features",
  };
  let fileConfig = {};
  if (existsSync("agent-app.config.json")) {
    try {
      fileConfig = JSON.parse(await readFile("agent-app.config.json", "utf8"));
    } catch (error) {
      throw new CliError(
        `agent-app.config.json을 읽지 못했다: ${error.message}`,
        "파일이 올바른 JSON인지 확인하라. 필요 없으면 지워도 기본값으로 동작한다.",
      );
    }
  }
  const env = process.env;
  return {
    ...defaults,
    ...fileConfig,
    ...(env.APP_URL ? { appUrl: env.APP_URL } : {}),
    ...(env.API_URL ? { apiUrl: env.API_URL } : {}),
    ...(env.AGENT_APP_PORT ? { port: Number(env.AGENT_APP_PORT) } : {}),
    ...(env.AGENT_APP_CHROME ? { executablePath: env.AGENT_APP_CHROME } : {}),
  };
};

const loadPlaywright = async () => {
  try {
    return (await import("playwright")).chromium;
  } catch {
    throw new CliError("playwright 패키지를 찾지 못했다.", "npm i -D playwright 를 실행한 뒤 npx playwright install chromium 으로 브라우저를 설치하라.");
  }
};

const cdpVersion = async (port) => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
};

const probe = async (url) => {
  const started = Date.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
    return { ok: response.status < 500, status: response.status, ms: Date.now() - started };
  } catch (error) {
    return { ok: false, error: error.cause?.code ?? error.name };
  }
};

const waitUntil = async (check, { timeoutMs, intervalMs = 200 }) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return null;
};

const stamp = () => {
  const d = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
};

const connect = async (config) => {
  const chromium = await loadPlaywright();
  if (!(await cdpVersion(config.port))) {
    throw new CliError(`포트 ${config.port}에서 실행 중인 브라우저가 없다.`, "먼저 `npm run app -- launch`를 실행하라.");
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${config.port}`);
  const context = browser.contexts()[0] ?? (await browser.newContext());
  const page = context.pages().find((p) => !p.url().startsWith("devtools://")) ?? (await context.newPage());
  await page.setViewportSize(config.viewport);
  return { browser, page };
};

const settle = async (page, config) => {
  const started = Date.now();
  await page.waitForLoadState("domcontentloaded", { timeout: config.timeoutMs }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 2000 }).catch(() => {});
  await page
    .evaluate(
      ({ quietMs, maxMs }) =>
        new Promise((resolve) => {
          let quiet;
          let cap;
          const finish = () => {
            observer.disconnect();
            clearTimeout(quiet);
            clearTimeout(cap);
            resolve();
          };
          const observer = new MutationObserver(() => {
            clearTimeout(quiet);
            quiet = setTimeout(finish, quietMs);
          });
          observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
          quiet = setTimeout(finish, quietMs);
          cap = setTimeout(finish, maxMs);
        }),
      { quietMs: config.settleMs, maxMs: config.timeoutMs },
    )
    .catch(() => {});
  return Date.now() - started;
};

const collectEvents = (page) => {
  const events = { console: [], pageErrors: [], failedRequests: [] };
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") {
      events.console.push({ type: message.type(), text: message.text().slice(0, 500) });
    }
  });
  page.on("pageerror", (error) => events.pageErrors.push(error.message.slice(0, 500)));
  page.on("requestfailed", (request) =>
    events.failedRequests.push({ url: request.url(), error: request.failure()?.errorText ?? "failed" }),
  );
  page.on("response", (response) => {
    if (response.status() >= 400) events.failedRequests.push({ url: response.url(), status: response.status() });
  });
  return events;
};

const withPage = async (config, action, session) => {
  const { browser, page } = session ?? (await connect(config));
  const events = collectEvents(page);
  try {
    const result = await action(page);
    const settledMs = await settle(page, config);
    return { ok: true, ...result, url: page.url(), title: await page.title(), settledMs, ...events };
  } finally {
    if (!session) await browser.close();
  }
};

const locate = async (page, target, config) => {
  if (!target) {
    throw new CliError("대상 선택자가 없다.", "예: click 'role=button[name=\"저장\"]'. 대상의 역할과 이름은 snapshot으로 확인하라.");
  }
  const locator = page.locator(target);
  const count = await locator.count().catch((error) => {
    throw new CliError(`선택자 문법 오류: ${error.message.split("\n")[0]}`, "role=button[name=\"저장\"], text=저장, [data-testid=save] 같은 형태로 다시 써라.");
  });
  if (count === 0) {
    await settle(page, config);
    if ((await locator.count()) === 0) {
      throw new CliError(`선택자에 맞는 요소가 없다: ${target}`, "snapshot으로 현재 화면의 역할과 이름을 확인하고, 그 이름으로 role=...[name=\"...\"] 선택자를 다시 만들어라.");
    }
  }
  if (count > 1) {
    const candidates = await locator.evaluateAll((nodes) =>
      nodes.slice(0, 5).map((node) => (node.getAttribute("aria-label") || node.textContent || node.tagName).trim().slice(0, 60)),
    );
    throw new CliError(`선택자가 요소 ${count}개와 맞는다: ${target}`, "더 구체적인 이름을 쓰거나 >> nth=0 처럼 순서를 지정하라.", { candidates });
  }
  return locator;
};

const findOnPath = (name) =>
  (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(dir, name))
    .find((file) => existsSync(file));

const systemBrowser = () =>
  (SYSTEM_BROWSERS[process.platform] ?? [])
    .map((name) => (path.isAbsolute(name) ? name : findOnPath(name)))
    .find((file) => file && existsSync(file)) ?? null;

const findBrowser = async (config) => {
  if (config.executablePath) return { path: config.executablePath, source: "config" };
  const bundled = (await loadPlaywright()).executablePath();
  if (existsSync(bundled)) return { path: bundled, source: "playwright" };
  const system = systemBrowser();
  return system ? { path: system, source: "system" } : { path: bundled, source: "playwright" };
};

const MISSING_BROWSER_NEXT = "npx playwright install chromium 을 실행하거나, Chrome을 설치하거나, 설치된 Chrome 경로를 AGENT_APP_CHROME에 지정하라.";

const commands = {
  async doctor(config) {
    const checks = [];
    let browser = null;
    try {
      await loadPlaywright();
      browser = await findBrowser(config);
    } catch (error) {
      checks.push({ name: "playwright", ok: false, next: error.next });
    }
    if (browser) {
      const present = existsSync(browser.path);
      checks.push({
        name: "chromium",
        ok: present,
        path: browser.path,
        source: browser.source,
        ...(present ? {} : { next: MISSING_BROWSER_NEXT }),
      });
    }
    const version = await cdpVersion(config.port);
    checks.push({ name: "browser", ok: Boolean(version), port: config.port, ...(version ? { version: version.Browser } : { next: "npm run app -- launch 를 실행하라." }) });
    const app = await probe(config.appUrl);
    checks.push({ name: "app", url: config.appUrl, ...app, ...(app.ok ? {} : { next: "개발 서버(npm run dev)를 띄우거나 APP_URL을 고쳐라." }) });
    const api = await probe(config.apiUrl);
    checks.push({ name: "api", url: config.apiUrl, ...api, ...(api.ok ? {} : { next: "API 서버를 띄우거나 API_URL을 고쳐라. API가 없는 프로젝트라면 무시해도 된다." }) });
    return { ok: checks.filter((c) => c.name !== "api").every((c) => c.ok), checks };
  },

  async launch(config, { flags }) {
    const existing = await cdpVersion(config.port);
    if (existing) return { ok: true, already: true, port: config.port, browser: existing.Browser };
    const { path: executable } = await findBrowser(config);
    if (!existsSync(executable)) {
      throw new CliError(`Chromium 실행 파일이 없다: ${executable}`, MISSING_BROWSER_NEXT);
    }
    await mkdir(STATE_DIR, { recursive: true });
    const args = [
      `--remote-debugging-port=${config.port}`,
      `--user-data-dir=${path.join(STATE_DIR, "profile")}`,
      `--window-size=${config.viewport.width},${config.viewport.height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      ...(flags.headed ? [] : ["--headless=new"]),
      ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
      "about:blank",
    ];
    const child = spawn(executable, args, { detached: true, stdio: "ignore" });
    child.unref();
    const version = await waitUntil(() => cdpVersion(config.port), { timeoutMs: config.timeoutMs });
    if (!version) {
      throw new CliError("브라우저가 제때 뜨지 않았다.", "doctor로 환경을 점검하라. 포트가 이미 쓰이고 있다면 AGENT_APP_PORT를 바꿔라.");
    }
    await writeFile(SESSION_FILE, JSON.stringify({ pid: child.pid, port: config.port, headed: Boolean(flags.headed), startedAt: new Date().toISOString() }, null, 2));
    return { ok: true, pid: child.pid, port: config.port, browser: version.Browser };
  },

  async open(config, { args, session }) {
    if (!args[0]) throw new CliError("이동할 경로가 없다.", "예: open / 또는 open /settings");
    const url = new URL(args[0], config.appUrl).toString();
    return withPage(config, async (page) => {
      try {
        const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: config.timeoutMs });
        return { status: response?.status() ?? null };
      } catch (error) {
        throw new CliError(`${url}을 열지 못했다: ${error.message.split("\n")[0]}`, "앱 개발 서버가 떠 있는지 확인하라. 주소가 다르면 APP_URL이나 agent-app.config.json의 appUrl을 고쳐라.");
      }
    }, session);
  },

  async snapshot(config, { flags, session }) {
    return withPage(config, async (page) => ({
      aria: await page.locator(flags.selector ?? "body").ariaSnapshot({ timeout: config.timeoutMs }),
    }), session);
  },

  async screenshot(config, { flags, session }) {
    const out = flags.out ? path.resolve(flags.out) : path.join(STATE_DIR, "shots", `${stamp()}.png`);
    await mkdir(path.dirname(out), { recursive: true });
    return withPage(config, async (page) => {
      await settle(page, config);
      if (flags.selector) await (await locate(page, flags.selector, config)).screenshot({ path: out });
      else await page.screenshot({ path: out, fullPage: Boolean(flags.full) });
      return { path: path.relative(process.cwd(), out), bytes: (await stat(out)).size };
    }, session);
  },

  async click(config, { args, session }) {
    return withPage(config, async (page) => {
      await (await locate(page, args[0], config)).click({ timeout: config.timeoutMs });
      return { clicked: args[0] };
    }, session);
  },

  async fill(config, { args, session }) {
    if (args.length < 2) throw new CliError("대상과 값이 모두 필요하다.", "예: fill 'role=textbox[name=\"이메일\"]' a@b.com");
    return withPage(config, async (page) => {
      await (await locate(page, args[0], config)).fill(args.slice(1).join(" "), { timeout: config.timeoutMs });
      return { filled: args[0] };
    }, session);
  },

  async press(config, { args, session }) {
    if (!args[0]) throw new CliError("누를 키가 없다.", "예: press Enter, press Escape, press Meta+K");
    return withPage(config, async (page) => {
      await page.keyboard.press(args[0]);
      return { pressed: args[0] };
    }, session);
  },

  async eval(config, { args, session }) {
    if (!args[0]) throw new CliError("실행할 식이 없다.", "예: eval 'document.title' 또는 eval 'localStorage.length'");
    return withPage(config, async (page) => {
      try {
        return { result: await page.evaluate(args.join(" ")) };
      } catch (error) {
        throw new CliError(`식 실행 실패: ${error.message.split("\n")[0]}`, "식이 값을 돌려주는지, JSON으로 바꿀 수 있는 값인지 확인하라.");
      }
    }, session);
  },

  async watch(config, { flags, session }) {
    const seconds = Number(flags.for ?? 5);
    return withPage(config, async (page) => {
      await page.waitForTimeout(seconds * 1000);
      return { watchedSeconds: seconds };
    }, session);
  },

  async "wait-settle"(config, { session } = {}) {
    return withPage(config, async () => ({}), session);
  },

  async metrics(config, context) {
    const [inner, ...innerArgs] = context.args;
    const measurable = ["open", "click", "fill", "press", "eval", "wait-settle"];
    if (inner && !measurable.includes(inner)) {
      throw new CliError(`metrics로 잴 수 없는 명령: ${inner}`, `가능한 명령: ${measurable.join(", ")}. 예: metrics click 'role=button[name="열기"]'`);
    }
    const session = context.session ?? (await connect(config));
    const cdp = await session.page.context().newCDPSession(session.page);
    try {
      await cdp.send("Performance.enable");
      const result = inner ? await commands[inner](config, { ...context, args: innerArgs, session }) : {};
      const { metrics } = await cdp.send("Performance.getMetrics");
      const value = (name) => metrics.find((m) => m.name === name)?.value ?? 0;
      const navigation = await session.page.evaluate(() => {
        const entry = performance.getEntriesByType("navigation")[0];
        return entry ? { domContentLoadedMs: Math.round(entry.domContentLoadedEventEnd), loadMs: Math.round(entry.loadEventEnd) } : null;
      });
      const page = {
        nodes: value("Nodes"),
        eventListeners: value("JSEventListeners"),
        heapUsedMB: Math.round(value("JSHeapUsedSize") / 1e5) / 10,
      };
      const during = inner
        ? {
            layoutCount: value("LayoutCount"),
            recalcStyleCount: value("RecalcStyleCount"),
            layoutMs: Math.round(value("LayoutDuration") * 1000),
            recalcStyleMs: Math.round(value("RecalcStyleDuration") * 1000),
            scriptMs: Math.round(value("ScriptDuration") * 1000),
            taskMs: Math.round(value("TaskDuration") * 1000),
          }
        : null;
      return {
        ok: true,
        url: session.page.url(),
        title: await session.page.title(),
        ...result,
        metrics: { page, ...(during ? { during: { command: [inner, ...innerArgs].join(" "), ...during } } : {}) },
        navigation,
        ...(inner ? {} : { note: "레이아웃·스크립트 시간을 재려면 명령을 붙여라. 예: metrics click 'role=button[name=\"열기\"]'" }),
      };
    } finally {
      await cdp.detach().catch(() => {});
      if (!context.session) await session.browser.close();
    }
  },

  async trace(config, context) {
    const [inner, ...innerArgs] = context.args;
    const traceable = ["open", "click", "fill", "press", "eval", "wait-settle"];
    if (!traceable.includes(inner)) {
      throw new CliError("trace 뒤에 기록할 명령이 필요하다.", `가능한 명령: ${traceable.join(", ")}. 예: trace click 'role=button[name="열기"]'`);
    }
    const out = path.join(STATE_DIR, "traces", `${stamp()}-${inner}.json`);
    await mkdir(path.dirname(out), { recursive: true });
    const session = await connect(config);
    const started = Date.now();
    await session.browser.startTracing(session.page, { path: out, categories: ["devtools.timeline", "disabled-by-default-devtools.timeline"] });
    let result;
    try {
      result = await commands[inner](config, { ...context, args: innerArgs, session });
    } finally {
      await session.browser.stopTracing().catch(() => {});
      await session.browser.close();
    }
    const events = JSON.parse(await readFile(out, "utf8"));
    const list = Array.isArray(events) ? events : events.traceEvents ?? [];
    const tasks = list.filter((e) => e.name === "RunTask" && typeof e.dur === "number").map((e) => e.dur / 1000);
    const longTasks = tasks.filter((ms) => ms > 50);
    return {
      ...result,
      trace: {
        path: path.relative(process.cwd(), out),
        wallMs: Date.now() - started,
        tasks: tasks.length,
        longTasks: longTasks.length,
        longestTaskMs: Math.round(Math.max(0, ...tasks)),
        totalLongTaskMs: Math.round(longTasks.reduce((a, b) => a + b, 0)),
      },
    };
  },

  async api(config, { args, flags }) {
    const [method = "GET", target = "/"] = args;
    const url = new URL(target, config.apiUrl).toString();
    const headers = { accept: "application/json" };
    for (const header of [].concat(flags.header ?? [])) {
      const at = header.indexOf(":");
      if (at > 0) headers[header.slice(0, at).trim()] = header.slice(at + 1).trim();
    }
    if (flags.data) headers["content-type"] = "application/json";
    const started = Date.now();
    let response;
    try {
      response = await fetch(url, { method: method.toUpperCase(), headers, body: flags.data, signal: AbortSignal.timeout(config.timeoutMs) });
    } catch (error) {
      throw new CliError(`${url}에 연결하지 못했다: ${error.cause?.code ?? error.message}`, "API 서버가 떠 있는지 확인하라. 주소가 다르면 API_URL이나 agent-app.config.json의 apiUrl을 고쳐라.");
    }
    const text = await response.text();
    let body = text.slice(0, 4000);
    try {
      body = JSON.parse(text);
    } catch {}
    return { ok: response.ok, status: response.status, ms: Date.now() - started, contentType: response.headers.get("content-type"), body };
  },

  async features(config, { args }) {
    const dir = path.resolve(config.featuresDir);
    if (!existsSync(dir)) throw new CliError(`기능 지도 폴더가 없다: ${config.featuresDir}`, "docs/features/_template.md를 복사해 첫 기능을 적어라.");
    const query = args.join(" ").toLowerCase();
    const files = (await readdir(dir)).filter((f) => f.endsWith(".md") && !f.startsWith("_") && f !== "README.md");
    const matches = [];
    for (const file of files) {
      const text = await readFile(path.join(dir, file), "utf8");
      if (query && !text.toLowerCase().includes(query)) continue;
      const title = text.match(/^#\s+(.+)$/m)?.[1] ?? file;
      const section = (name) => text.match(new RegExp(`^##\\s+${name}\\s*\\n([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))`, "m"))?.[1].trim() ?? null;
      matches.push({ file: path.join(config.featuresDir, file), title, path: section("가는 길"), cli: section("CLI로 조작"), gotchas: section("알려진 함정") });
    }
    return {
      ok: true,
      query,
      matches,
      ...(matches.length ? {} : { next: "맞는 기능이 없다. 다른 검색어를 쓰거나, 새 기능이라면 _template.md로 항목을 추가하라." }),
    };
  },

  async stop() {
    const session = existsSync(SESSION_FILE) ? JSON.parse(await readFile(SESSION_FILE, "utf8")) : null;
    if (!session) return { ok: true, stopped: false, note: "launch로 띄운 기록이 없다." };
    try {
      process.kill(session.pid);
    } catch {}
    await waitUntil(async () => !(await cdpVersion(session.port)), { timeoutMs: 5000 });
    await rm(SESSION_FILE, { force: true });
    return { ok: true, stopped: true, pid: session.pid };
  },

  async cleanup(config, { flags }) {
    const exists = existsSync(STATE_DIR);
    const plan = { stopBrowser: existsSync(SESSION_FILE), remove: exists ? path.relative(process.cwd(), STATE_DIR) : null };
    if (flags["dry-run"]) return { ok: true, dryRun: true, plan };
    const stopped = await commands.stop();
    if (exists) await rm(STATE_DIR, { recursive: true, force: true });
    return { ok: true, plan, stopped: stopped.stopped };
  },
};

const main = async () => {
  const { values: flags, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      headed: { type: "boolean" },
      full: { type: "boolean" },
      selector: { type: "string" },
      out: { type: "string" },
      for: { type: "string" },
      data: { type: "string" },
      header: { type: "string", multiple: true },
      "dry-run": { type: "boolean" },
    },
  });
  const [name, ...args] = positionals;
  if (!name || name === "help" || (flags.help && !name)) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  if (!commands[name]) {
    throw new CliError(`알 수 없는 명령: ${name}`, `가능한 명령: ${Object.keys(COMMANDS).join(", ")}. 자세한 내용은 --help`);
  }
  if (flags.help) {
    print({ command: name, description: COMMANDS[name] });
    return;
  }
  const config = await loadConfig();
  const result = await commands[name](config, { args, flags });
  print({ command: name, ...result });
  if (result.ok === false) process.exitCode = 1;
};

main().catch((error) => {
  print({
    ok: false,
    error: error.message.split("\n")[0],
    next: error.next ?? "doctor 명령으로 환경을 점검하라.",
    ...(error.extra ?? {}),
  });
  process.exitCode = 1;
});
