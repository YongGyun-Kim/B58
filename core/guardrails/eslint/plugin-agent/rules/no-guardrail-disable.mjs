const DISABLE = /^\s*eslint-disable(-next-line|-line)?(?:\s+([^]*?))?\s*(?:--\s*([^]*))?$/;
const INLINE_CONFIG = /^\s*eslint\s+([^]*?)\s*(?:--[^]*)?$/;
const CONFIG_RULE_NAME = /([@\w./-]+)\s*:/g;

export default {
  meta: {
    type: "problem",
    docs: {
      description: "가드레일 규칙을 인라인 주석으로 끄지 못하게 하고, 다른 규칙을 끌 때는 이유를 요구한다.",
    },
    schema: [
      {
        type: "object",
        properties: {
          protectedRules: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      protected:
        "가드레일 규칙 {{rule}}을(를) 주석으로 끌 수 없다. 이 규칙은 반복되는 실수를 막으려고 팀이 정한 것이다. 다음 행동: 규칙 메시지가 가리키는 근본 원인을 고쳐라. 이 위치가 정말 예외라면 eslint.config.mjs의 허용 디렉터리에 추가하는 변경을 따로 올리고 사람의 리뷰를 받아라.",
      blanket:
        "규칙 이름 없이 eslint-disable을 쓰면 이 범위의 모든 검사가 꺼진다. 다음 행동: 끌 규칙 하나만 적고, 그 뒤에 `-- 이유`를 붙여라.",
      noReason:
        "lint를 끄는 주석에 이유가 없다. 다음 행동: 먼저 규칙이 가리키는 원인을 고쳐라. 정말 예외라면 `// eslint-disable-next-line 규칙이름 -- 이유` 형태로 이유를 적어라.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const protectedRules = options.protectedRules ?? ["agent/", "no-restricted-"];
    const isProtected = (rule) =>
      protectedRules.some((prefix) => (prefix.endsWith("/") || prefix.endsWith("-") ? rule.startsWith(prefix) : rule === prefix));

    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const inline = comment.type === "Block" ? INLINE_CONFIG.exec(comment.value) : null;
          if (inline) {
            const configured = [...inline[1].matchAll(CONFIG_RULE_NAME)].map((m) => m[1]).filter(isProtected);
            if (configured.length > 0) {
              context.report({ loc: comment.loc, messageId: "protected", data: { rule: configured.join(", ") } });
            }
            continue;
          }
          const match = DISABLE.exec(comment.value);
          if (!match) continue;
          const rules = (match[2] ?? "")
            .split(",")
            .map((rule) => rule.trim())
            .filter(Boolean);
          const reason = (match[3] ?? "").trim();
          if (rules.length === 0) {
            context.report({ loc: comment.loc, messageId: "blanket" });
            continue;
          }
          const blocked = rules.filter(isProtected);
          if (blocked.length > 0) {
            context.report({ loc: comment.loc, messageId: "protected", data: { rule: blocked.join(", ") } });
            continue;
          }
          if (reason.length < 3) {
            context.report({ loc: comment.loc, messageId: "noReason" });
          }
        }
      },
    };
  },
};
