import { describe, it } from "node:test";
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import noComments from "../rules/no-comments.mjs";
import noCrossBoundaryImport from "../rules/no-cross-boundary-import.mjs";
import noGenericEffectWrapper from "../rules/no-generic-effect-wrapper.mjs";
import noGuardrailDisable from "../rules/no-guardrail-disable.mjs";
import noRawEffect from "../rules/no-raw-effect.mjs";
import noTimerWorkaround from "../rules/no-timer-workaround.mjs";
import agent from "../index.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  plugins: { agent },
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

tester.run("no-comments", noComments, {
  valid: [
    "const total = price * quantity;",
    "// eslint-disable-next-line no-console -- 배포 스크립트의 진행 상황 출력\nconsole.log(1);",
    "/*! MIT License */\nexport const a = 1;",
    "/// <reference types=\"vite/client\" />\nexport {};",
    "// @ts-expect-error 라이브러리 타입 정의가 v2 API를 반영하지 못함\nconst x: number = 'a';",
    "const Lazy = import(/* webpackChunkName: \"settings\" */ './Settings');",
    { code: "/** 공개 API 문서 */\nexport function f() {}", options: [{ allowJSDoc: true }] },
    { code: "// TODO(@yonggyun): 결제 모듈 교체 후 삭제\nexport {};", options: [{ allow: ["^\\s*TODO\\(@\\w+\\):"] }] },
  ],
  invalid: [
    { code: "// 사용자 목록을 불러온다\nload();", errors: [{ messageId: "comment" }] },
    { code: "const a = 1; /* 임시 처리 */", errors: [{ messageId: "comment" }] },
    { code: "/** 문서 주석 */\nexport function f() {}", errors: [{ messageId: "comment" }] },
    { code: "// @ts-ignore\nconst x: number = 'a';", errors: [{ messageId: "tsIgnore" }] },
    { code: "// @ts-expect-error\nconst x: number = 'a';", errors: [{ messageId: "tsExpectReason" }] },
  ],
});

tester.run("no-guardrail-disable", noGuardrailDisable, {
  valid: [
    "// eslint-disable-next-line no-console -- CLI 출력\nconsole.log(1);",
    "/* eslint-disable no-console -- 이 파일은 CLI 진입점이다 */",
    "const a = 1;",
  ],
  invalid: [
    { code: "// eslint-disable-next-line agent/no-timer-workaround\nsetTimeout(f);", errors: [{ messageId: "protected" }] },
    {
      code: "// eslint-disable-next-line no-restricted-imports -- 급해서\nimport { useEffect } from 'react';",
      errors: [{ messageId: "protected" }],
    },
    { code: "/* eslint agent/no-comments: off */", errors: [{ messageId: "protected" }] },
    { code: "// eslint-disable-next-line no-console\nconsole.log(1);", errors: [{ messageId: "noReason" }] },
  ],
});

tester.run("no-timer-workaround", noTimerWorkaround, {
  valid: [
    "setTimeout(close, 3000);",
    "const id = setInterval(poll, 1000);",
    "await waitFor(() => screen.getByRole('dialog'));",
    { code: "requestAnimationFrame(measure);", options: [{ allowFrame: true }] },
    { code: "await new Promise((r) => setTimeout(r, 200));", options: [{ allowSleep: true }] },
  ],
  invalid: [
    { code: "setTimeout(() => setOpen(true));", errors: [{ messageId: "defer" }] },
    { code: "setTimeout(() => setOpen(true), 0);", errors: [{ messageId: "defer" }] },
    { code: "window.setTimeout(focusInput, 0);", errors: [{ messageId: "defer" }] },
    { code: "setImmediate(flush);", errors: [{ messageId: "defer" }] },
    { code: "requestAnimationFrame(() => setReady(true));", errors: [{ messageId: "frame" }] },
    { code: "queueMicrotask(sync);", errors: [{ messageId: "frame" }] },
    { code: "await new Promise((resolve) => setTimeout(resolve, 500));", errors: [{ messageId: "sleep" }] },
    { code: "setTimeout(fix, 16);", options: [{ maxDeferDelay: 50 }], errors: [{ messageId: "defer" }] },
  ],
});

const boundary = {
  root: "/repo",
  aliases: { "@api": "apps/api/src", "@shared": "packages/shared/src" },
  zones: [
    { target: "apps/web/src", from: ["apps/api/src"] },
    { target: "packages/shared/src", from: ["apps/web/src", "apps/api/src"] },
  ],
};

tester.run("no-cross-boundary-import", noCrossBoundaryImport, {
  valid: [
    { code: "import { User } from '@shared/user';", filename: "/repo/apps/web/src/pages/Home.tsx", options: [boundary] },
    { code: "import { Button } from '../components/Button';", filename: "/repo/apps/web/src/pages/Home.tsx", options: [boundary] },
    { code: "import express from 'express';", filename: "/repo/apps/api/src/server.ts", options: [boundary] },
    { code: "import { db } from './db';", filename: "/repo/apps/api/src/server.ts", options: [boundary] },
  ],
  invalid: [
    {
      code: "import { db } from '../../../api/src/db';",
      filename: "/repo/apps/web/src/pages/Home.tsx",
      options: [boundary],
      errors: [{ messageId: "crossing" }],
    },
    {
      code: "import { createUser } from '@api/users/service';",
      filename: "/repo/apps/web/src/pages/Home.tsx",
      options: [boundary],
      errors: [{ messageId: "crossing" }],
    },
    {
      code: "export * from '../../../apps/web/src/format';",
      filename: "/repo/packages/shared/src/index.ts",
      options: [boundary],
      errors: [{ messageId: "crossing" }],
    },
    {
      code: "const m = await import('@api/secrets');",
      filename: "/repo/apps/web/src/main.tsx",
      options: [boundary],
      errors: [{ messageId: "crossing" }],
    },
    {
      code: "const db = require('../../api/src/db');",
      filename: "/repo/apps/web/src/legacy.js",
      options: [boundary],
      errors: [{ messageId: "crossing" }],
    },
  ],
});

describe("no-guardrail-disable with inline config turned off", () => {
  it("reports a blanket eslint-disable that would otherwise hide every rule", async () => {
    const { Linter } = await import("eslint");
    const linter = new Linter({ configType: "flat" });
    const messages = linter.verify("/* eslint-disable */\nsetTimeout(f);", [
      {
        plugins: { agent },
        linterOptions: { noInlineConfig: true },
        rules: { "agent/no-guardrail-disable": "error" },
      },
    ]);
    const guard = messages.filter((m) => m.ruleId === "agent/no-guardrail-disable");
    if (guard.length !== 1 || guard[0].messageId !== "blanket") {
      throw new Error(`expected one blanket report, got ${JSON.stringify(messages)}`);
    }
  });
});

const effectOptions = [{ hooksDir: "apps/web/src/lib/hooks" }];

tester.run("no-raw-effect", noRawEffect, {
  valid: [
    { code: "import * as React from 'react';\nexport const F = () => { const [n] = React.useState(0); return n; };", options: effectOptions },
    { code: "import React, { useState } from 'react';\nexport const F = () => useState(0);", options: effectOptions },
    { code: "import { useQuery } from '@tanstack/react-query';\nexport const F = () => useQuery({ queryKey: ['a'] });", options: effectOptions },
    { code: "const useEffect = (f) => f();\nuseEffect(() => 1);", options: effectOptions },
    { code: "import { useOnlineStatus } from '@/lib/hooks';\nexport const F = () => useOnlineStatus();", options: effectOptions },
    { code: "import { useDebounce } from 'react-use';\nexport const F = () => useDebounce(() => {}, 100, []);", options: effectOptions },
    { code: "class Store { componentDidMount() {} }", options: effectOptions },
  ],
  invalid: [
    { code: "import { useEffect } from 'react';", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "import { useEffect as ue } from 'react';\nue(() => {});", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "import { useInsertionEffect } from 'react';", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "import * as R from 'react';\nR.useEffect(() => {});", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "import React from 'react';\nReact.useLayoutEffect(() => {});", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "import React from 'react';\nconst { useLayoutEffect } = React;", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "import React from 'react';\nReact['useEffect'](() => {});", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "const { useEffect } = require('react');", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "require('react').useEffect(() => {});", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "const R = require('react');\nR.useEffect(() => {});", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "React.useEffect(() => {});", options: effectOptions, errors: [{ messageId: "raw" }] },
    { code: "import { useEffectOnce, useMount } from 'react-use';", options: effectOptions, errors: [{ messageId: "wrapper" }, { messageId: "wrapper" }] },
    { code: "import { useUpdateEffect } from 'ahooks';", options: effectOptions, errors: [{ messageId: "wrapper" }] },
    { code: "import * as RU from 'react-use';\nRU.useMount(() => {});", options: effectOptions, errors: [{ messageId: "wrapper" }] },
    {
      code: "import { Component } from 'react';\nclass A extends Component { componentDidMount() {} componentWillUnmount() {} }",
      options: effectOptions,
      errors: [{ messageId: "classLifecycle" }, { messageId: "classLifecycle" }],
    },
    {
      code: "import React from 'react';\nclass A extends React.PureComponent { componentDidUpdate = () => {}; }",
      options: effectOptions,
      errors: [{ messageId: "classLifecycle" }],
    },
  ],
});

tester.run("no-generic-effect-wrapper", noGenericEffectWrapper, {
  valid: [
    "export const useOnlineStatus = () => true;",
    "export function useDocumentTitle(title) {}",
    "export { useInterval } from './useInterval';",
    "export const useElementSize = () => [null, { width: 0, height: 0 }];",
  ],
  invalid: [
    { code: "export const useMount = (f) => f();", errors: [{ messageId: "generic" }] },
    { code: "export function useEffectOnce(f) {}", errors: [{ messageId: "generic" }] },
    { code: "export const useSafeEffect = () => {};", errors: [{ messageId: "generic" }] },
    { code: "export const useUpdateLayoutEffect = () => {};", errors: [{ messageId: "generic" }] },
    { code: "export { useEffect } from 'react';", errors: [{ messageId: "reexport" }] },
    { code: "export { useEffect as useRun } from 'react';", errors: [{ messageId: "reexport" }] },
    { code: "export * from 'react';", errors: [{ messageId: "reexport" }] },
    { code: "import { useEffect } from 'react';\nexport const useWhatever = useEffect;", errors: [{ messageId: "reexport" }] },
    { code: "import React from 'react';\nexport const useWhatever = React.useLayoutEffect;", errors: [{ messageId: "reexport" }] },
    { code: "import { useEffect } from 'react';\nexport { useEffect };", errors: [{ messageId: "reexport" }] },
    { code: "import { useEffect } from 'react';\nexport default useEffect;", errors: [{ messageId: "reexport" }] },
  ],
});
