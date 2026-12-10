import tseslint from "typescript-eslint";
import agent from "./eslint/plugin-agent/index.mjs";

const layout = {
  web: "apps/web/src",
  api: "apps/api/src",
  shared: "packages/shared/src",
  hooksDir: "apps/web/src/lib/hooks",
  effectAllowed: ["apps/web/src/lib/hooks/**", "apps/web/src/lib/scheduling/**"],
  envAllowed: ["apps/web/src/config/**", "apps/api/src/config/**"],
  aliases: {
    "@web": "apps/web/src",
    "@api": "apps/api/src",
    "@shared": "packages/shared/src",
  },
};

const sourceFiles = (dir) => [`${dir}/**/*.{js,jsx,ts,tsx,mjs,cjs}`];

const boundaryZones = [
  {
    target: layout.web,
    from: [layout.api],
    reason: "웹 번들에 서버 코드가 섞이면 비밀 값과 Node 전용 모듈이 브라우저로 새어 나간다.",
    fix: "필요한 타입이나 순수 함수는 packages/shared로 옮기고, 데이터는 API 호출로 받아라.",
  },
  {
    target: layout.api,
    from: [layout.web],
    reason: "서버가 UI 코드에 의존하면 React와 브라우저 전용 코드가 서버 런타임에 끌려온다.",
    fix: "공용 타입이나 검증 스키마를 packages/shared로 옮겨 양쪽이 그곳을 import하게 하라.",
  },
  {
    target: layout.shared,
    from: [layout.web, layout.api],
    reason: "공용 패키지가 앱에 의존하면 순환 의존이 생기고 공용 코드가 앱 하나에 묶인다.",
    fix: "공용 코드에 필요한 값은 인자로 받게 바꾸고, 앱 코드는 앱 안에 남겨라.",
  },
];

const envMessage =
  "환경 변수는 config 모듈 한 곳에서만 읽는다. 여기저기서 process.env를 읽으면 기본값과 검증이 흩어지고, 빠진 값이 런타임에 늦게 터진다. 다음 행동: apps/*/src/config에 검증된 설정 객체를 두고 그 객체를 import하라. 새 변수가 필요하면 config 모듈에 스키마와 함께 추가하라.";

const restrictedTypes = [
  {
    selector: "TSAnyKeyword",
    message:
      "any는 타입 검사를 끈다. 에이전트는 any 하나를 근거로 주변 코드까지 느슨하게 만든다. 다음 행동: 실제 모양을 타입으로 적어라. 모르는 외부 입력이면 unknown으로 받고 런타임 검증(예: zod)으로 좁혀라.",
  },
  {
    selector: "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type='TSUnknownKeyword']",
    message:
      "as unknown as는 타입 시스템을 우회하는 이중 캐스팅이다. 이런 캐스팅이 여러 곳에 생기면 설계가 틀렸다는 신호다. 다음 행동: 타입이 어디서 어긋나는지 찾아 타입 정의나 데이터 흐름을 고쳐라. 외부 입력이라면 런타임 검증으로 좁혀라.",
  },
];

const restrictedImportMetaEnv = {
  selector: "MemberExpression[object.type='MetaProperty'][property.name='env']",
  message: envMessage,
};

const processEnv = { object: "process", property: "env", message: envMessage };
const rawEffect = [
  "error",
  { hooksDir: layout.hooksDir, guide: `${layout.hooksDir}/README.md` },
];

export default [
  {
    ignores: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/coverage/**", "**/.agent-app/**"],
  },
  {
    files: ["**/*.{js,jsx,ts,tsx,mjs,cjs}"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    plugins: { agent },
    rules: {
      "agent/no-comments": "warn",
      "agent/no-guardrail-disable": "error",
      "agent/no-timer-workaround": "error",
      "agent/no-cross-boundary-import": ["error", { zones: boundaryZones, aliases: layout.aliases }],
      "no-restricted-syntax": ["error", ...restrictedTypes, restrictedImportMetaEnv],
      "no-restricted-properties": ["error", processEnv],
    },
  },
  {
    files: sourceFiles(layout.web),
    rules: {
      "agent/no-raw-effect": rawEffect,
    },
  },
  {
    files: layout.effectAllowed,
    rules: {
      "agent/no-raw-effect": "off",
      "agent/no-timer-workaround": "off",
      "agent/no-generic-effect-wrapper": "error",
    },
  },
  {
    files: layout.envAllowed,
    rules: {
      "no-restricted-properties": "off",
      "no-restricted-syntax": ["error", ...restrictedTypes],
    },
  },
  {
    files: ["templates/lib-hooks/**"],
    rules: {
      "agent/no-generic-effect-wrapper": "error",
    },
  },
  {
    files: ["tools/**", "eslint/**", "eslint.config.mjs"],
    rules: {
      "no-restricted-properties": "off",
      "agent/no-timer-workaround": ["error", { allowSleep: true }],
    },
  },
];
