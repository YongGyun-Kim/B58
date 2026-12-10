import path from "node:path";

const toPosix = (value) => value.split(path.sep).join("/");
const trimSlash = (value) => value.replace(/\/+$/, "");
const isInside = (file, dir) => {
  const base = trimSlash(dir);
  return file === base || file.startsWith(`${base}/`);
};

export default {
  meta: {
    type: "problem",
    docs: {
      description: "의존성 경계(예: 웹 클라이언트와 API 서버)를 넘는 import를 막는다.",
    },
    schema: [
      {
        type: "object",
        properties: {
          root: { type: "string" },
          aliases: { type: "object", additionalProperties: { type: "string" } },
          zones: {
            type: "array",
            items: {
              type: "object",
              properties: {
                target: { type: "string" },
                from: { type: "array", items: { type: "string" } },
                except: { type: "array", items: { type: "string" } },
                reason: { type: "string" },
                fix: { type: "string" },
              },
              required: ["target", "from"],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      crossing:
        "경계 위반: {{target}} 안의 파일이 {{from}}의 코드({{source}})를 import한다. {{reason}} 다음 행동: {{fix}} 경계 자체를 바꿔야 한다면 eslint.config.mjs의 zones를 고치는 변경을 따로 올려 사람과 상의하라.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const root = options.root ? path.resolve(context.cwd, options.root) : context.cwd;
    const aliases = Object.entries(options.aliases ?? {}).sort((a, b) => b[0].length - a[0].length);
    const filename = toPosix(path.relative(root, context.filename));
    const zones = (options.zones ?? []).filter((zone) => isInside(filename, zone.target));
    if (zones.length === 0) return {};

    const resolveSource = (source) => {
      if (source.startsWith(".")) {
        return toPosix(path.relative(root, path.resolve(path.dirname(context.filename), source)));
      }
      for (const [alias, dir] of aliases) {
        if (source === alias || source.startsWith(`${alias}/`)) {
          return toPosix(path.posix.join(dir, source.slice(alias.length)));
        }
      }
      return null;
    };

    const check = (node, source) => {
      if (typeof source !== "string") return;
      const resolved = resolveSource(source);
      if (!resolved) return;
      for (const zone of zones) {
        if (isInside(resolved, zone.target)) continue;
        if ((zone.except ?? []).some((dir) => isInside(resolved, dir))) continue;
        const from = zone.from.find((dir) => isInside(resolved, dir));
        if (!from) continue;
        context.report({
          node,
          messageId: "crossing",
          data: {
            target: zone.target,
            from,
            source,
            reason: zone.reason ?? "이 경계는 빌드 산출물과 실행 환경을 분리하려고 둔 것이다.",
            fix: zone.fix ?? "두 쪽이 함께 쓰는 타입이나 순수 함수는 공용 패키지로 옮기고, 실행 중 데이터는 API나 메시지로 주고받아라.",
          },
        });
        return;
      }
    };

    return {
      ImportDeclaration: (node) => check(node.source, node.source.value),
      ExportNamedDeclaration: (node) => node.source && check(node.source, node.source.value),
      ExportAllDeclaration: (node) => check(node.source, node.source.value),
      ImportExpression: (node) => node.source.type === "Literal" && check(node.source, node.source.value),
      CallExpression: (node) => {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          node.arguments[0]?.type === "Literal"
        ) {
          check(node.arguments[0], node.arguments[0].value);
        }
      },
    };
  },
};
