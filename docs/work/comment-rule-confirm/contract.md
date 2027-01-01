# 사용자가 직접 입력한 턴이라는 확인 기록이 없으면 엔진이 주석 규칙을 바꾸지 않게 한다 계약

## CT1

- 경계: `.b58/local/comments-grant.json`
- 출처: FR1, FR5, FR6
- 모양:

  ```ts
  type CommentsGrant = { typedAt: string };
  ```

- 오류: 파일이 JSON이 아니거나 `typedAt`이 문자열이 아니면 파일을 지우고 확인 기록이 없는 것으로 본다. `.b58` 폴더나 `.b58/local` 폴더가 심볼릭 링크이면 훅은 쓰지 않고 지금의 `local-unsafe-path` 오류를 낸다.

## CT2

- 경계: `b58 comments <off, new, all 중 하나>`
- 출처: FR1, FR2, FR3, FR5, FR6, FR7
- 모양:

  ```ts
  type CommentsNotConfirmed = {
    error: { code: "comments-not-confirmed"; message: string; next: string };
  };
  ```

- 오류: 설계 문서의 RU2가 저장하지 않는다고 한 호출이면 주석 규칙을 그대로 두고 위의 오류와 종료 코드 2로 끝난다. `next`에는 네 가지를 쓴다. 주석 검사가 실패했으면 주석을 지운다. 규칙을 바꿔야 하면 메인 세션이 사용자에게 묻고 멈춘다. 사용자가 이미 답한 턴이면 `b58 comments <값>`을 앞이나 사이에 다른 낱말 없이 다시 실행한다. 터미널에서 직접 실행했으면 Claude Code에 주석 규칙을 바꾸라고 말한다. 성공했을 때의 출력과 `usage`, `no-record`, `config-invalid`, `config-unsafe-path` 오류는 지금과 같다.

## CT3

- 경계: `pre-tool-use` 훅이 보는 `b58 comments` 호출
- 출처: FR1, FR4, FR8
- 모양: 종료 코드 0. 표준 출력과 표준 오류에 아무것도 쓰지 않는다
- 오류: 확인하지 못한 호출도 거부하지 않는다. 확인 기록을 남기지 않아서 엔진이 거부한다. 같은 셸 명령에 `b58 approve`처럼 훅이 거부하는 다른 호출이 있으면 지금처럼 셸 명령 전체를 거부하고 확인 기록을 남기지 않는다.

## CT4

- 경계: `core/engine/local.ts`
- 출처: FR1, FR6
- 모양:

  ```ts
  declare function writeCommentsGrant(root: string, typedAt: string): void;
  declare function takeCommentsGrant(root: string): string | null;
  declare function clearCommentsGrant(root: string): void;
  ```

- 오류: `takeCommentsGrant`는 확인 기록을 지우고 `typedAt`을 준다. 확인 기록이 없거나 읽지 못하면 `null`을 준다.

## CT5

- 경계: `core/engine/comments.ts`
- 출처: FR4, FR5
- 모양:

  ```ts
  declare function isTypedAfterReports(root: string, typedAt: string): boolean;
  ```

- 오류: 열린 작업 가운데 하나라도 마지막 보고(없으면 시작)가 `typedAt`과 같거나 늦으면 `false`다. 열린 작업이 없으면 `true`다.
