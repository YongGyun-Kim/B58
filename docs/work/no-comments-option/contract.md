# 코드에 주석을 쓰지 않는 규칙을 사용자가 골라서 켠다 계약

## CT1

- 경계: `.b58/config.json`
- 출처: FR4, FR6
- 모양:

  ```ts
  type CommentRule = "off" | "new" | "all";
  type Config = {
    comments?: CommentRule;
    checks?: Record<string, { command: string[] }>;
  };
  ```

- 오류: 파일이 JSON 객체가 아니거나 `comments`가 세 값이 아니면 이 파일을 읽는 명령이 `config-invalid` 오류와 종료 코드 2로 끝난다. 지금 `checks`가 틀렸을 때와 같다. 파일이나 폴더가 심볼릭 링크이면 `b58 comments`가 쓰지 않고 `config-unsafe-path` 오류를 낸다.

## CT2

- 경계: `b58 comments <off, new, all 중 하나>`
- 출처: FR6, FR7
- 모양:

  ```ts
  type CommentsResult = {
    comments: CommentRule;
    previous: CommentRule | null;
    path: ".b58/config.json";
    existing: { comments: number; files: number } | null;
    next: string;
  };
  ```

- 오류: 값이 없거나 세 값이 아니면 `usage` 오류에 쓸 수 있는 값 세 개를 쓰고 종료 코드 2로 끝난다. 저장된 값은 바뀌지 않는다. `.b58` 폴더가 없으면 지금의 `no-record` 오류가 난다. `existing`은 `all`일 때만 값이 있고, 그때 `next`는 남은 주석을 지우려면 별도 작업으로 시작하라고 안내한다.

## CT3

- 경계: `b58 start`와 `b58 next` 출력의 새 칸 `comments`
- 출처: FR1, FR4, FR5, FR14, FR15
- 모양:

  ```ts
  type CommentQuestion = {
    existing: { comments: number; files: number };
    options: { value: CommentRule; title: string; result: string }[];
    next: string;
  };
  type CommentsOutput = {
    choice: CommentRule | null;
    question: CommentQuestion | null;
    rule: string | null;
  };
  ```

- 오류: 요구사항 단계, 개발 단계, 검증 단계에만 이 칸이 있다. `question`은 요구사항 단계에서 고른 적이 없고 물어야 하는 프로젝트일 때만 값이 있다. `rule`은 개발 단계와 검증 단계에서 규칙이 `new`나 `all`일 때만 값이 있다.

## CT4

- 경계: `b58 report` 출력의 `review`에 더하는 칸 `comments`
- 출처: FR2
- 모양:

  ```ts
  type ReviewComments = { comments: CommentQuestion | null };
  ```

- 오류: 요구사항 단계가 아니거나 물을 것이 없으면 `null`이다.

## CT5

- 경계: 검사 `comments`의 결과. 증거 파일에는 전체를, `b58 report` 출력에는 `found`의 앞 20개를 쓴다
- 출처: FR9, FR10, FR12, FR16, FR17
- 모양:

  ```ts
  type FoundComment = { file: string; line: number; text: string };
  type CommentsRun = {
    id: string;
    builtin: "comments";
    passed: boolean;
    skipped?: true;
    choice: CommentRule | null;
    found: FoundComment[];
    unread: string[];
    reason: string;
    next: string;
  };
  ```

- 오류: 막는 주석이 있으면 `passed`가 `false`이고 `next`가 주석을 지우고 뜻을 이름, 타입, 테스트로 옮기라고 안내한다. `next`는 규칙을 끄라고 안내하지 않는다. 읽지 못한 파일은 `unread`에 쓰고 실패로 하지 않는다. 고른 적이 없거나 바뀐 파일을 알 수 없으면 `skipped`가 `true`이고 `reason`에 이유를 쓴다. `text`는 주석의 앞 80자다.

## CT6

- 경계: 작업이 끝났을 때 `summary`에 더하는 칸 `comments`
- 출처: FR11, FR16
- 모양:

  ```ts
  type SummaryComments = {
    choice: CommentRule | null;
    remaining: { comments: number; files: number } | null;
    unread: string[];
  };
  ```

- 오류: `remaining`은 규칙이 `all`일 때만 값이 있다. 도구 주석은 세지 않는다. `unread`는 이 작업이 바꾼 대상 파일 가운데 읽지 못한 파일이다.

## CT7

- 경계: 요구사항 단계의 `b58 approve`
- 출처: FR3, FR5
- 모양:

  ```ts
  type CommentsNotChosen = {
    error: { code: "comments-not-chosen"; message: string; next: string };
  };
  ```

- 오류: 물어야 하는 프로젝트에서 고른 적이 없으면 승인을 기록하지 않고 위의 오류와 종료 코드 2로 끝난다. `next`는 사용자가 고른 값으로 `b58 comments`를 먼저 실행하라고 안내하고, 고르지 않고 승인만 했으면 `off`로 저장하라고 안내한다. 다른 단계의 `b58 approve`는 막지 않는다.

## CT8

- 경계: `pre-tool-use` 훅이 보는 `b58 comments` 호출
- 출처: FR8
- 모양: 종료 코드 2와 표준 오류의 이유 한 문단
- 오류: 설계 문서의 RU5가 거부하는 호출이면 실행하지 않는다. 이유에는 규칙을 바꾸려면 사용자에게 묻고 멈추라고 쓴다. 서브에이전트의 호출에는 메인 세션이 실행한다고 쓴다.

## CT9

- 경계: `core/engine/comments.ts`
- 출처: FR1, FR9, FR10, FR11, FR16
- 모양:

  ```ts
  type Comment = { line: number; text: string; tool: boolean };
  declare function readCommentRule(root: string): CommentRule | null;
  declare function writeCommentRule(root: string, rule: CommentRule): void;
  declare function findComments(path: string, source: string): Comment[] | null;
  declare function countComments(root: string): {
    comments: number;
    files: number;
  };
  ```

- 오류: `findComments`는 문법을 읽지 못하면 `null`을 준다. `countComments`는 읽지 못한 파일을 세지 않는다.
