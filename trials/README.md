# 시험

실제 Claude Code 세션에서 B58로 작업을 진행해 보는 도구다. `trial.py`가 시험 프로젝트를 만들고 `claude -p`로 에이전트를 돌린다. 사용자 역할은 다른 모델이 맡아서 질문과 승인 요청에 답한다.

- 로컬에서만 돌린다. CI에서 돌리지 않는다.
- 최신 버전의 엔진으로만 돌린다.
- 로그인한 Claude Code 계정의 사용량을 쓴다. 0.13에서 사례 하나를 끝까지 돌렸을 때 `claude -p`가 보고한 금액은 1.05~2.39달러였고 3.6~12분이 걸렸다.
- 에이전트는 이 도구를 돌린 사람의 계정 권한으로 명령을 실행한다. `node`, `npx`, `curl`은 확인 창 없이 실행되고, 환경 변수도 그대로 넘어간다. 내용을 읽어 본 사례와 출발 프로젝트만 돌린다. 비밀값이 든 환경 변수는 없앤 셸에서 돌린다.

## 실행

```bash
cd trials
python3 trial.py --name <시험 이름> \
  --request cases/<사례>.request.md --persona cases/<사례>.persona.md \
  --fixture fixtures/<출발 프로젝트>
```

- `--bin-dir <폴더>`: 그 폴더의 `b58`을 쓴다. 병합하기 전의 빌드를 시험할 때 쓴다. 없으면 `PATH`의 `b58`을 쓴다.
- `--stop-at approval`: 첫 승인 요청에서 멈춘다.
- `--max-turns <수>`: 에이전트 턴의 상한이다. 기본은 12다.
- `--model`, `--user-model`: 에이전트와 사용자 역할의 모델이다. 기본은 `sonnet`과 `haiku`다.
- `TRIAL_TURN_TIMEOUT_MIN`: 턴 하나의 제한 시간(분)이다. 기본은 20이다.
- `TRIAL_RUNS_DIR`: 결과를 두는 폴더다. 기본은 임시 폴더의 `b58-trials/`다. 임시 폴더는 운영체제가 지울 수 있으므로 남길 결과는 다른 폴더를 지정한다.

결과 폴더에는 `transcript.md`(대화), `metrics.json`(끝난 이유, 턴 수, 금액), `turns.jsonl`(턴 기록), `proj/`(만들어진 프로젝트)가 생긴다. 판정은 자동으로 하지 않는다. 사람이 기록을 읽는다.

## 사례와 출발 프로젝트

`<사례>.request.md`는 첫 요청이고 `<사례>.persona.md`는 사용자 역할이 아는 내용이다.

| 사례                | 출발 프로젝트          | 확인하는 것                                    |
| ------------------- | ---------------------- | ---------------------------------------------- |
| `timer`, `runner`   | 없음(빈 프로젝트)      | 처음부터 만들기                                |
| `small`             | `timer`                | 작은 변경                                      |
| `reapprove`         | `timer`                | 승인하면서 요구를 더했을 때 다시 승인받기      |
| `tslib`             | `slug`                 | 화면이 없는 라이브러리                         |
| `tslib2`            | `slug-max-length`      | 앞 작업의 테스트가 있는 라이브러리             |
| `stuck`             | `slug-lint-code`       | 거듭 실패할 때 판단 에이전트 부르기            |
| `react`             | `todo-empty`           | React 앱의 첫 기능                             |
| `react3`            | `todo-empty`           | 검증에서 나온 문제를 고치지 말라고 답하기      |
| `react2`            | `todo-basic`           | 기능 더하기                                    |
| `bugfix`, `bugfix2` | `todo-done-lost`       | 심은 버그 고치기                               |
| `react4`            | `todo-delete`          | 기능 더하기                                    |
| `react5`            | `todo-hide-regression` | 앞 작업의 기준이 깨진 상태에서 시작하기        |
| `react6`            | `todo-count`           | 기능 더하기                                    |
| `react7`            | `todo-edit`            | 기능 더하기                                    |
| `dskip`             | `todo-clear-done`      | 설계 단계를 건너뛰는 변경                      |
| `ddata`             | `todo-clear-done`      | 데이터의 모양이 바뀌어 설계 단계를 거치는 변경 |
| `next`              | `ledger-empty`         | Next.js 앱의 첫 기능                           |
| `next2`             | `ledger-basic`         | 화면 더하기                                    |
| `next3`, `next4`    | `ledger-monthly`       | 화면 둘이 함께 쓰는 코드 바꾸기                |
| `next5`             | `ledger-won-symbol`    | 기능 더하기                                    |
| `next6`             | `ledger-search`        | 대화상자 더하기                                |
| `dscreen`           | `ledger-delete-dialog` | 새 화면이 생겨 설계 단계를 거치는 변경         |

출발 프로젝트에는 `node_modules`가 없다. `trial.py`가 복사한 뒤 `npm ci`를 실행한다. 앞 작업의 문서와 기능 지도는 있지만 앞 작업의 `.b58/` 기록은 없다.
