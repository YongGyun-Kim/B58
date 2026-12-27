# 같은 검사가 거듭 실패하면 판단 에이전트의 진단을 받고, 그래도 실패하면 사용자에게 넘긴다 계약

## CT1

- 경계: 작업 기록 `events.jsonl`의 새 사건
- 출처: FR8, FR9, FR16
- 모양:

  ```ts
  type Advice = "retry" | "redesign" | "ask" | "unreadable";
  type AdviceRecorded = {
    seq: number;
    at: string;
    type: "advice-recorded";
    stage: string;
    advice: Advice;
    cause: string;
    attempt: string;
    check: string;
    agent: string | null;
    evidence: string;
  };
  type RetryResumed = {
    seq: number;
    at: string;
    type: "retry-resumed";
    stage: string;
    session: string;
    prompt: string;
    origin: "typed" | "unmarked";
  };
  ```

- 오류: 칸이 빠졌거나 `advice`가 네 값이 아니면 기록을 읽을 때 `record-corrupt` 오류를 낸다. 다른 사건과 같다.

## CT2

- 경계: `core/engine/record.ts`의 `WorkState`. `b58 status` 출력에도 그대로 나온다
- 출처: FR1, FR3, FR13, FR20
- 모양:

  ```ts
  type RetryStatus = "counting" | "needs-advice" | "retrying" | "needs-user";
  type CheckFailures = {
    id: string;
    count: number;
    sinceAdvice: number;
    reports: { at: string; evidence: string }[];
  };
  type RetryState = {
    status: RetryStatus;
    since: { seq: number; at: string } | null;
    failures: CheckFailures[];
    advice: Omit<AdviceRecorded, "seq" | "type" | "agent"> | null;
    unreadable: number;
  };
  type WorkState = {
    retry: RetryState;
    holds: {
      seq: number;
      at: string;
      stage: string;
      checks: { id: string; count: number }[];
    }[];
  };
  ```

- 오류: 없음. `since`는 판단 대기와 멈춤에서만 값이 있다. `holds`는 작업이 멈춤 상태가 된 기록 전체이고, 이어서 해도 지우지 않는다.

## CT3

- 경계: `b58 report`와 `b58 next` 출력의 새 칸 `retry`
- 출처: FR3, FR10, FR11, FR12, FR14
- 모양:

  ```ts
  type RetryOutput = {
    status: RetryStatus;
    stuck: { id: string; count: number }[];
    advice: {
      advice: Advice;
      cause: string;
      attempt: string;
      check: string;
    } | null;
    remaining: number | null;
    next: string;
  } | null;
  ```

- 오류: 개발 단계와 검증 단계가 아니거나 세는 중이면 `retry`가 `null`이다. 그 밖의 상태에서는 `report`의 `next`와 `next`의 `after`가 `retry.next`와 같은 안내를 준다. `remaining`은 판단을 받고 다시 시도하는 동안에만 2나 1이다. 설계 문서가 없는 작업의 `redesign`은 `retry`와 같은 안내를 준다.

## CT4

- 경계: 판단 대기 상태와 멈춤 상태의 `b58 report` 거부
- 출처: FR4, FR15, FR16
- 모양:

  ```ts
  type RetryRefused = {
    error: {
      code: "advice-needed" | "answer-needed";
      message: string;
      next: string;
    };
  };
  ```

- 오류: 상태가 시작된 뒤에 사용자가 직접 입력한 턴이 아니면 `pre-tool-use` 훅이 종료 코드 2로 호출을 거부한다. 훅을 거치지 않은 호출은 엔진이 확인 기록이 없는 것을 보고 위의 오류와 종료 코드 2로 끝낸다. 두 경우 모두 검사를 실행하지 않고 기록을 쓰지 않는다.

## CT5

- 경계: `b58 brief` 출력의 새 칸 `stuck`
- 출처: FR5
- 모양:

  ```ts
  type StuckBrief = {
    status: RetryStatus;
    checks: {
      id: string;
      count: number;
      reports: { at: string; evidence: string }[];
    }[];
    design: { exists: boolean; path: string };
  } | null;
  ```

- 오류: 막힌 검사가 없으면 `null`이다. 막힌 검사가 있는데 요구사항 문서를 읽지 못하면 오류로 끝내지 않고 `purpose`와 `size`를 `null`로, `criteria`를 빈 목록으로 준다. 막힌 검사가 문서의 형식 검사여도 판단 에이전트가 증거를 읽을 수 있게 하기 위해서다.

## CT6

- 경계: 판단 에이전트의 마지막 답. `subagent-stop` 훅이 읽는다
- 출처: FR6, FR8, FR9
- 모양:

  ```text
  판단: <다시 시도 | 설계로 돌아가기 | 사용자에게 묻기>
  작업: <작업 ID>

  원인
  - <증거 파일이나 다시 실행한 명령에서 본 것과 원인>

  다음 시도
  - <앞에서 해 보지 않은 것. 파일과 줄 또는 명령>

  확인 방법
  - <다음 시도가 맞았는지 b58 report 전에 확인하는 명령과 기대하는 결과>
  ```

- 오류: 판단 줄이 정확히 하나가 아니거나 필요한 구역이 비어 있으면 `unreadable`로 기록한다. 구역이 "없음"이면 비어 있는 것으로 본다. 작업 줄이 없으면 판단 대기 상태인 작업이 하나일 때만 그 작업에 기록한다. 판단 대기 상태가 아닌 작업을 가리키면 기록하지 않는다. 판단 에이전트가 턴 상한에 닿아 훅이 실행되지 않으면 아무것도 기록되지 않는다. 이때를 위해 판단 대기 상태의 안내에 "넘겼는데 기록이 없으면 한 번만 더 넘기고, 또 없으면 사용자에게 보고하고 멈춘다"를 함께 쓴다.

## CT7

- 경계: 대시보드 데이터 `DashboardWork`
- 출처: FR20, FR22
- 모양: `awaitingAnswer: boolean` 칸을 더한다. `entries`에는 `label`이 "판단: 다시 시도"처럼 판단의 이름인 줄, "답 대기"인 줄, "이어서 함"인 줄이 늘어난다. 판단 줄의 `text`는 원인이고, 답 대기 줄의 `text`는 막힌 검사의 ID와 실패 수다.
- 오류: 없음. 이전 엔진이 쓴 기록에서는 `awaitingAnswer`가 `false`다. 다만 같은 검사가 이미 3번 이상 실패한 열린 작업은 판단 대기 상태이고, 이때도 `false`다.
