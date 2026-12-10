const DEFAULT_HOOKS = ["useEffect", "useLayoutEffect", "useInsertionEffect"];
const DEFAULT_WRAPPERS = {
  "react-use": [
    "useEffectOnce",
    "useMount",
    "useUnmount",
    "useLifecycles",
    "useUpdateEffect",
    "useIsomorphicLayoutEffect",
    "useDeepCompareEffect",
    "useShallowCompareEffect",
    "useCustomCompareEffect",
  ],
  ahooks: [
    "useMount",
    "useUnmount",
    "useUpdateEffect",
    "useUpdateLayoutEffect",
    "useAsyncEffect",
    "useDebounceEffect",
    "useThrottleEffect",
    "useDeepCompareEffect",
    "useDeepCompareLayoutEffect",
    "useIsomorphicLayoutEffect",
  ],
  "usehooks-ts": ["useIsomorphicLayoutEffect", "useUnmount"],
};
const CLASS_LIFECYCLE = new Set(["componentDidMount", "componentDidUpdate", "componentWillUnmount"]);

const memberName = (member) => {
  if (!member.computed && member.property.type === "Identifier") return member.property.name;
  if (member.computed && member.property.type === "Literal" && typeof member.property.value === "string") {
    return member.property.value;
  }
  return null;
};

const propertyKeyName = (property) => {
  if (property.type !== "Property") return null;
  if (!property.computed && property.key.type === "Identifier") return property.key.name;
  if (property.key.type === "Literal" && typeof property.key.value === "string") return property.key.value;
  return null;
};

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "제품 코드에서 React effect 훅(useEffect, useLayoutEffect, useInsertionEffect)과 그 우회로(라이브러리 래퍼, 클래스 생명주기)를 막는다. import 모양이 아니라 실제 참조를 따라간다.",
    },
    schema: [
      {
        type: "object",
        properties: {
          sources: { type: "array", items: { type: "string" } },
          hooks: { type: "array", items: { type: "string" } },
          wrappers: { type: "object", additionalProperties: { type: "array", items: { type: "string" } } },
          hooksDir: { type: "string" },
          guide: { type: "string" },
          checkClassLifecycle: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      raw:
        "{{name}}을(를) 제품 코드에서 직접 쓰지 않는다. 에이전트는 effect로 값을 동기화하거나 데이터를 불러오는 실수를 자주 하고, 그 패턴이 빠르게 번진다. 다음 행동: props나 state로 계산되는 값은 렌더링 중에 계산한다. 사용자 행동에 대한 반응은 이벤트 핸들러로 옮긴다. 서버 데이터는 데이터 패칭 훅(예: TanStack Query의 useQuery)으로 불러온다. 브라우저 상태 구독, 이벤트 리스너, 타이머, DOM 측정은 {{hooksDir}}에 있는 훅을 쓴다. 맞는 훅이 없으면 하는 일이 이름에 드러나는 새 훅을 {{hooksDir}}에 추가하는 변경을 따로 올린다. 상황별 표: {{guide}}",
      wrapper:
        "{{source}}의 {{name}}은(는) effect를 감싼 범용 래퍼라서 effect 금지를 우회한다. 다음 행동: 이 훅으로 하려던 일을 상황별 표에서 찾아 그 방법을 쓴다. 맞는 방법이 없으면 하는 일이 이름에 드러나는 훅을 {{hooksDir}}에 추가한다. 상황별 표: {{guide}}",
      classLifecycle:
        "클래스 컴포넌트의 {{name}}은(는) effect와 같은 일을 해서 effect 금지를 우회한다. 다음 행동: 함수 컴포넌트로 바꾸고, 이 메서드가 하던 일을 상황별 표의 방법으로 옮긴다. 상황별 표: {{guide}}",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const sources = new Set(options.sources ?? ["react"]);
    const hooks = new Set(options.hooks ?? DEFAULT_HOOKS);
    const wrappers = Object.fromEntries(
      Object.entries(options.wrappers ?? DEFAULT_WRAPPERS).map(([pkg, names]) => [pkg, new Set(names)]),
    );
    const hooksDir = options.hooksDir ?? "lib/hooks";
    const guide = options.guide ?? `${hooksDir}/README.md`;
    const checkClassLifecycle = options.checkClassLifecycle ?? true;
    const sourceCode = context.sourceCode;
    const reported = new WeakSet();

    const bannedFor = (source) => {
      if (typeof source !== "string") return null;
      if (sources.has(source)) return { names: hooks, messageId: "raw", source };
      if (wrappers[source]) return { names: wrappers[source], messageId: "wrapper", source };
      return null;
    };

    const report = (node, banned, name) => {
      if (reported.has(node)) return;
      reported.add(node);
      context.report({ node, messageId: banned.messageId, data: { name, source: banned.source, hooksDir, guide } });
    };

    const checkPattern = (pattern, banned) => {
      if (pattern.type !== "ObjectPattern") return;
      for (const property of pattern.properties) {
        const key = propertyKeyName(property);
        if (key && banned.names.has(key)) report(property, banned, key);
      }
    };

    const checkObjectUse = (identifier, banned) => {
      const parent = identifier.parent;
      if (parent.type === "MemberExpression" && parent.object === identifier) {
        const name = memberName(parent);
        if (name && banned.names.has(name)) report(parent, banned, name);
        return;
      }
      if (parent.type === "VariableDeclarator" && parent.init === identifier) checkPattern(parent.id, banned);
    };

    const checkVariable = (variable, banned) => {
      for (const reference of variable?.references ?? []) checkObjectUse(reference.identifier, banned);
    };

    return {
      ImportDeclaration(node) {
        const banned = bannedFor(node.source.value);
        if (!banned) return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier") {
            const imported = specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value;
            if (banned.names.has(imported)) report(specifier, banned, imported);
          } else {
            for (const variable of sourceCode.getDeclaredVariables(specifier)) checkVariable(variable, banned);
          }
        }
      },
      CallExpression(node) {
        if (node.callee.type !== "Identifier" || node.callee.name !== "require") return;
        const banned = bannedFor(node.arguments[0]?.type === "Literal" ? node.arguments[0].value : null);
        if (!banned) return;
        const parent = node.parent;
        if (parent.type === "MemberExpression" && parent.object === node) {
          const name = memberName(parent);
          if (name && banned.names.has(name)) report(parent, banned, name);
        } else if (parent.type === "VariableDeclarator" && parent.init === node) {
          if (parent.id.type === "ObjectPattern") checkPattern(parent.id, banned);
          else for (const variable of sourceCode.getDeclaredVariables(parent)) checkVariable(variable, banned);
        }
      },
      "Program:exit"(node) {
        const banned = bannedFor([...sources][0]);
        if (!banned) return;
        for (const reference of sourceCode.getScope(node).through) {
          if (reference.identifier.name === "React") checkObjectUse(reference.identifier, banned);
        }
      },
      "MethodDefinition, PropertyDefinition"(node) {
        if (!checkClassLifecycle || node.static) return;
        const name = !node.computed && node.key.type === "Identifier" ? node.key.name : null;
        if (!name || !CLASS_LIFECYCLE.has(name)) return;
        const owner = node.parent?.parent;
        if (owner?.superClass) {
          context.report({ node: node.key, messageId: "classLifecycle", data: { name, hooksDir, guide } });
        }
      },
    };
  },
};
