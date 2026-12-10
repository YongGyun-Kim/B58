const GLOBAL_OBJECTS = new Set(["window", "globalThis", "global", "self"]);
const DEFERRERS = new Set(["setTimeout", "setImmediate"]);
const FRAME_DEFERRERS = new Set(["requestAnimationFrame", "queueMicrotask"]);

function calleeName(node) {
  const callee = node.callee;
  if (callee.type === "Identifier") return callee.name;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    GLOBAL_OBJECTS.has(callee.object.name) &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name;
  }
  return null;
}

function isPromiseSleep(node, ancestors) {
  const firstArg = node.arguments[0];
  if (!firstArg || firstArg.type !== "Identifier") return false;
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const ancestor = ancestors[i];
    if (
      (ancestor.type === "ArrowFunctionExpression" || ancestor.type === "FunctionExpression") &&
      ancestor.params[0]?.type === "Identifier" &&
      ancestor.params[0].name === firstArg.name
    ) {
      const parent = ancestors[i - 1];
      return parent?.type === "NewExpression" && parent.callee.type === "Identifier" && parent.callee.name === "Promise";
    }
  }
  return false;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description: "타이머로 실행 순서를 미루거나 고정 시간을 기다리는 우회책을 막는다.",
    },
    schema: [
      {
        type: "object",
        properties: {
          maxDeferDelay: { type: "number" },
          allowFrame: { type: "boolean" },
          allowSleep: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      defer:
        "{{call}}으로 실행 순서를 다음 틱으로 미루고 있다. 이것은 대개 상태 흐름이나 렌더링 순서 문제를 덮는 우회책이고, 에이전트는 이 패턴을 다른 곳에 복사한다. 다음 행동: 값이 준비되는 지점을 찾아 그곳에서 처리하거나, 이벤트·콜백·await로 순서를 명시하라. 정말 필요한 스케줄링이면 lib/scheduling 같은 한 모듈에 모으고 그 디렉터리만 이 규칙에서 제외하라.",
      frame:
        "{{name}}으로 다음 프레임이나 마이크로태스크까지 실행을 미루고 있다. 렌더링 순서 문제를 타이밍으로 덮으면 성능 저하와 간헐적 버그로 돌아온다. 다음 행동: 측정이나 애니메이션이 아니라면 데이터 흐름을 고쳐라. 측정이나 애니메이션이라면 그 로직을 허용된 훅/유틸 디렉터리로 옮겨라.",
      sleep:
        "Promise와 setTimeout으로 고정 시간을 기다리고 있다. 고정 대기는 느린 환경에서는 실패하고 빠른 환경에서는 시간을 낭비한다. 다음 행동: 기다리는 조건(응답, 이벤트, 상태 변화, 요소 등장)을 직접 기다려라. 재시도가 목적이면 최대 횟수와 백오프가 있는 공용 retry 유틸을 써라.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const maxDeferDelay = options.maxDeferDelay ?? 0;
    const allowFrame = options.allowFrame ?? false;
    const allowSleep = options.allowSleep ?? false;

    return {
      CallExpression(node) {
        const name = calleeName(node);
        if (!name) return;
        if (FRAME_DEFERRERS.has(name)) {
          if (!allowFrame) context.report({ node, messageId: "frame", data: { name } });
          return;
        }
        if (!DEFERRERS.has(name)) return;
        if (name === "setTimeout" && isPromiseSleep(node, context.sourceCode.getAncestors(node))) {
          if (!allowSleep) context.report({ node, messageId: "sleep" });
          return;
        }
        const delay = name === "setImmediate" ? undefined : node.arguments[1];
        const noDelay = delay === undefined;
        const smallLiteral = delay?.type === "Literal" && typeof delay.value === "number" && delay.value <= maxDeferDelay;
        if (noDelay || smallLiteral) {
          context.report({ node, messageId: "defer", data: { call: noDelay ? `${name}(…)` : `${name}(…, ${delay.value})` } });
        }
      },
    };
  },
};
