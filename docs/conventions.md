# 컨벤션

## 스택

- CV1. 엔진은 TypeScript로 쓰고 Bun으로 실행한다. 근거: `package.json`, `tsconfig.json`
- CV2. TypeScript는 strict 모드, 모듈은 ESNext, 모듈 해석은 Bundler로 쓴다. 근거: `tsconfig.json`
- CV3. 엔진은 런타임 의존성(`dependencies`)을 두지 않고 Node와 Bun의 내장 모듈만 쓴다. 근거: `package.json`
- CV4. 포맷은 저장소에 고정한 Prettier의 기본 설정으로 맞춘다. 근거: `.prettierrc.json`

## 폴더와 파일

- CV5. 엔진 본체는 `core/engine/`에 기능마다 파일 하나로 두고, 파일 이름은 영문 소문자와 하이픈으로 쓴다. 근거: `core/engine/dashboard-page.ts`
- CV6. 단계 정의는 `core/stages/<번호>-<이름>.md`에 두고, 머리말에 검사 목록을, 본문에 지시문을 쓴다. 근거: `core/stages/12-features.md`
- CV7. 검사 정의는 `core/checks/<검사 ID>.json`에 둔다. 근거: `core/checks/test.json`
- CV8. Claude Code 연결부의 원본은 `harness/claude/`에 둔다. 근거: `harness/claude/hooks.json`
- CV9. 빌드, 설치, 릴리스 스크립트는 `scripts/`에 둔다. 근거: `scripts/package.ts`
- CV10. 가드레일 킷은 `core/guardrails/`에 따로 `package.json`을 둔 프로젝트로 둔다. 근거: `core/guardrails/package.json`

## 코드

- CV11. 모듈은 이름 있는 내보내기(`export function`, `export const`, `export type`)만 쓰고 기본 내보내기를 쓰지 않는다. 근거: `core/engine/progress.ts`
- CV12. 상대 경로 import에는 `.ts` 확장자를 붙이고, 내장 모듈은 `node:` 접두사로 가져온다. 근거: `core/engine/cli.ts`
- CV13. 사람에게 알리는 오류는 `EngineError`에 코드, 메시지, 다음에 할 일을 담아 던진다. 근거: `core/engine/errors.ts`
- CV14. 명령의 출력은 JSON으로 쓰고, 사용법과 오류 메시지는 한국어 평서체로 쓴다. 근거: `core/engine/cli.ts`

## 테스트

- CV15. 엔진의 테스트는 `tests/<대상>.test.ts`에 두고 `bun:test`로 쓴다. 근거: `tests/progress.test.ts`
- CV16. 테스트 이름은 확인하는 동작을 한국어 문장으로 쓴다. 근거: `tests/spec.test.ts`
- CV17. 여러 테스트가 함께 쓰는 프로젝트 준비와 명령 실행 함수는 `tests/helpers.ts`에 둔다. 근거: `tests/helpers.ts`
