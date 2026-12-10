const DEFAULT_PATTERN =
  "^use(Effect|LayoutEffect|InsertionEffect|IsomorphicLayoutEffect|Mount|Unmount|OnMount|OnUnmount|DidMount|DidUpdate|EffectOnce|Once|RunOnce|Update(Layout)?Effect|(Deep|Shallow|Custom)\\w*Effect|Async\\w*Effect|Debounce\\w*Effect|Throttle\\w*Effect|Lifecycles?|Safe\\w*Effect|Stable\\w*Effect)$";
const DEFAULT_HOOKS = ["useEffect", "useLayoutEffect", "useInsertionEffect"];

const exportedName = (node) => (node.type === "Identifier" ? node.name : node.value);

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "effect가 허용된 훅 폴더 안에서 범용 effect 래퍼(useMount, useEffectOnce 등)를 만들거나 effect 훅을 그대로 다시 내보내는 것을 막는다.",
    },
    schema: [
      {
        type: "object",
        properties: {
          pattern: { type: "string" },
          sources: { type: "array", items: { type: "string" } },
          hooks: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      generic:
        "{{name}}은(는) 하는 일이 드러나지 않는 범용 effect 래퍼 이름이다. 범용 래퍼가 하나 생기면 그 래퍼를 통해 effect가 다시 모든 곳에 퍼진다. 다음 행동: useOnlineStatus, useDocumentTitle처럼 하는 일 하나가 이름에 드러나는 훅으로 만든다. 이 폴더의 변경은 사람의 리뷰를 받는다.",
      reexport:
        "{{name}}을(를) 그대로 다시 내보내면 effect 금지가 통째로 풀린다. 다음 행동: 하는 일 하나를 맡는 훅을 만들고 그 훅만 내보낸다.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const generic = new RegExp(options.pattern ?? DEFAULT_PATTERN);
    const sources = new Set(options.sources ?? ["react"]);
    const hooks = new Set(options.hooks ?? DEFAULT_HOOKS);

    const isRawHookExpression = (node) => {
      if (!node) return false;
      if (node.type === "Identifier") return hooks.has(node.name);
      if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") {
        return hooks.has(node.property.name);
      }
      return false;
    };

    const checkName = (node, name) => {
      if (generic.test(name)) context.report({ node, messageId: "generic", data: { name } });
    };

    return {
      ExportNamedDeclaration(node) {
        const fromReact = node.source && sources.has(node.source.value);
        for (const specifier of node.specifiers) {
          const local = exportedName(specifier.local);
          const exported = exportedName(specifier.exported);
          if ((fromReact || !node.source) && hooks.has(local)) {
            context.report({ node: specifier, messageId: "reexport", data: { name: local } });
          } else {
            checkName(specifier, exported);
          }
        }
        const declaration = node.declaration;
        if (!declaration) return;
        if (declaration.type === "FunctionDeclaration" && declaration.id) checkName(declaration.id, declaration.id.name);
        if (declaration.type === "VariableDeclaration") {
          for (const declarator of declaration.declarations) {
            if (declarator.id.type !== "Identifier") continue;
            if (isRawHookExpression(declarator.init)) {
              context.report({ node: declarator, messageId: "reexport", data: { name: declarator.id.name } });
            } else {
              checkName(declarator.id, declarator.id.name);
            }
          }
        }
      },
      ExportAllDeclaration(node) {
        if (sources.has(node.source.value)) {
          context.report({ node, messageId: "reexport", data: { name: `export * from "${node.source.value}"` } });
        }
      },
      ExportDefaultDeclaration(node) {
        const declaration = node.declaration;
        if (isRawHookExpression(declaration)) {
          context.report({ node, messageId: "reexport", data: { name: declaration.name ?? declaration.property.name } });
        } else if (declaration.type === "FunctionDeclaration" && declaration.id) {
          checkName(declaration.id, declaration.id.name);
        }
      },
    };
  },
};
