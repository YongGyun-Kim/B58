const TOOL_DIRECTIVE =
  /^\s*(eslint(-disable(-next-line|-line)?|-enable)?|globals?|exported|istanbul|c8|v8|prettier-ignore|biome-ignore|webpackChunkName|webpackIgnore|@vite-ignore|#__PURE__|@__PURE__|@jsx|@jsxImportSource|@jsxRuntime|@ts-nocheck|@ts-check)\b/;
const TS_EXPECT = /^\s*@ts-expect-error\b(.*)$/;
const TS_IGNORE = /^\s*@ts-ignore\b/;
const TRIPLE_SLASH = /^\/\s*<reference\b/;

export default {
  meta: {
    type: "suggestion",
    docs: {
      description: "설명 주석을 금지하고, 설명을 이름·타입·테스트·lint 메시지로 옮기게 한다.",
    },
    schema: [
      {
        type: "object",
        properties: {
          allow: { type: "array", items: { type: "string" } },
          allowJSDoc: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      comment:
        "주석이 있다. 주석은 낡고, 읽히지 않고, 강제할 수 없다. 에이전트는 우회책을 설명하는 주석을 근거로 같은 우회책을 다른 곳에도 퍼뜨린다. 다음 행동: 설명하려던 내용을 변수·함수 이름, 타입, 테스트, lint 메시지로 옮기고 이 주석을 지워라. 우회책을 설명하는 주석이라면 우회책 자체를 없애라.",
      tsIgnore:
        "@ts-ignore는 아래 줄의 모든 타입 오류를 조용히 숨긴다. 다음 행동: 타입 오류의 원인을 고쳐라. 정말 예외라면 @ts-expect-error 뒤에 이유를 적어라. 그러면 오류가 사라졌을 때 컴파일러가 알려 준다.",
      tsExpectReason:
        "@ts-expect-error 뒤에 이유가 없다. 다음 행동: 왜 이 타입 오류를 허용하는지 한 문장으로 적어라. 예: // @ts-expect-error 라이브러리 X의 타입 정의가 v2 API를 반영하지 못함",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const allow = (options.allow ?? []).map((source) => new RegExp(source));
    const allowJSDoc = options.allowJSDoc ?? false;
    const sourceCode = context.sourceCode;

    return {
      Program() {
        for (const comment of sourceCode.getAllComments()) {
          const text = comment.value;
          if (comment.type === "Shebang") continue;
          if (comment.type === "Block" && text.startsWith("!")) continue;
          if (comment.type === "Line" && TRIPLE_SLASH.test(text)) continue;
          if (allowJSDoc && comment.type === "Block" && text.startsWith("*")) continue;
          if (TS_IGNORE.test(text)) {
            context.report({ loc: comment.loc, messageId: "tsIgnore" });
            continue;
          }
          const expect = TS_EXPECT.exec(text);
          if (expect) {
            if (expect[1].replace(/^[\s:–—-]+/, "").trim().length < 3) {
              context.report({ loc: comment.loc, messageId: "tsExpectReason" });
            }
            continue;
          }
          if (TOOL_DIRECTIVE.test(text)) continue;
          if (allow.some((pattern) => pattern.test(text))) continue;
          context.report({ loc: comment.loc, messageId: "comment" });
        }
      },
    };
  },
};
