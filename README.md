# B58 - 코딩 에이전트를 위한 개발 워크플로우 엔진

B58은 코딩 에이전트에게 개발 단계를 하나씩 지시하고, 단계의 완료를 검사 명령의 결과로 판정하고, 작업의 상태를 에이전트 밖의 파일에 저장한다. 하네스와 무관한 명령줄 프로그램 하나이고 macOS와 Linux에서 실행된다.

[![Release](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml/badge.svg)](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml)

아래의 빠른 시작은 [최신 릴리스](https://github.com/YongGyun-Kim/B58/releases/latest)를 설치한다.

## 빠른 시작

### 1. B58 설치

macOS와 Linux:

```sh
curl -fsSL https://github.com/YongGyun-Kim/B58/releases/latest/download/install.sh | sh
```

설치 스크립트는 이 기기에 맞는 실행 파일을 받고, 체크섬을 확인하고, `~/.local/bin/b58`에 둔다. 실행 파일 안에 런타임이 들어 있어서 Bun과 Node를 설치하지 않아도 된다. `b58`을 찾을 수 없으면 설치 스크립트가 출력한 안내대로 `~/.local/bin`을 PATH에 추가한다. Windows는 지원하지 않는다.

지원하는 기기는 arm64와 x64다. CI가 실행해서 확인하는 것은 macOS arm64, Linux x64, Linux arm64용 실행 파일이다. macOS x64용은 빌드만 하고 실행해 보지 않는다.

| 환경 변수         | 뜻                                           |
| ----------------- | -------------------------------------------- |
| `B58_INSTALL_DIR` | 설치 폴더. 기본값은 `~/.local/bin`이다       |
| `B58_VERSION`     | 설치할 버전. 생략하면 최신 릴리스를 설치한다 |

### 2. 프로젝트의 검사 명령 정하기

B58은 단계를 끝낼 때 프로젝트의 lint를 실행한다. 기본 명령은 `node tools/lint.mjs --json`이고, [가드레일 킷](core/guardrails/README.md)의 lint 도구를 가리킨다. 다른 명령을 쓰는 프로젝트는 프로젝트 폴더의 `.b58/config.json`에 명령을 적는다.

```json
{
  "checks": {
    "lint": { "command": ["npm", "run", "lint"] }
  }
}
```

검사는 종료 코드가 0이면 통과다. 가드레일 킷과 하네스 연결부를 프로젝트에 넣어 주는 설치 명령은 아직 없다.

### 3. 작업 시작

프로젝트 폴더에서 작업 ID와 제목을 주고 시작한다.

```sh
b58 start add-login --title "로그인 화면 추가"
```

B58은 첫 단계의 지시문과 이 단계가 통과해야 할 검사를 JSON으로 출력한다. 지시문대로 일한 뒤 보고한다.

```sh
b58 report
```

`report`는 검사를 직접 실행한다. 모두 통과하면 다음 단계로 넘어가고 종료 코드 0을 돌려준다. 하나라도 실패하면 단계를 그대로 두고, 종료 코드 1과 실패한 검사의 출력을 돌려준다. 아래는 줄인 예다.

```json
{
  "stage": { "id": "10-develop", "title": "개발" },
  "passed": false,
  "checks": [
    {
      "id": "lint",
      "passed": false,
      "exitCode": 1,
      "evidence": ".b58/work/add-login/evidence/2-lint.json",
      "output": {
        "ok": false,
        "failing": [
          { "file": "apps/web/src/Login.tsx", "rule": "agent/no-raw-effect" }
        ]
      }
    }
  ],
  "next": "실패한 검사가 알려 준 문제를 고친 뒤 b58 report를 다시 실행한다."
}
```

세션이 바뀌었거나 어디까지 했는지 모르면 `b58 next`를 실행한다. 현재 단계의 지시문과 직전 실패의 증거 파일 위치가 다시 나온다.

## 에이전트에 연결하기

B58은 명령줄 프로그램이라서 셸 명령을 실행할 수 있는 에이전트가 부를 수 있다. Claude Code용 연결부(스킬 하나와 훅)는 아직 없다. 연결부가 없는 동안에는 에이전트의 규칙 파일(`AGENTS.md`, `CLAUDE.md`)에 아래 내용을 적는다.

```text
작업을 시작하거나 이어갈 때 b58 next를 실행하고 지시문을 따른다.
단계의 일을 마치면 b58 report를 실행한다. 통과하지 못하면 출력이 알려 준 문제를 고치고 다시 실행한다.
.b58 폴더의 파일은 고치지 않는다.
```

## 왜 B58인가

B58은 두 가지를 에이전트에게 맡기지 않는다. 단계가 끝났는지에 대한 판정과 작업 상태의 보관이다.

- 완료 판정: `b58 report`가 검사 명령을 직접 실행하고 종료 코드로 판정한다. 에이전트가 "통과했다"고 알리는 경로가 없다.
- 증거: 검사마다 실행한 명령, 종료 코드, 출력을 `.b58/work/<작업 ID>/evidence/`에 파일로 남긴다.
- 상태: 작업의 상태를 사건 기록 `events.jsonl` 한 파일에서 매번 계산한다. 상태 파일이 따로 없어서 기록과 상태가 어긋나지 않는다.
- 지시: `b58 next`는 현재 단계의 지시문과 검사만 출력한다. 에이전트는 전체 절차를 기억하지 않아도 된다.
- 단계 2개(개발, 검증), 검사 1개(lint), 명령 5개

> [!IMPORTANT]
> 지금은 뼈대다. 검증 단계의 검사는 개발 단계와 같은 lint 하나다. 에이전트가 `.b58` 폴더의 기록 파일을 직접 고치는 것을 막는 장치가 없다. 요구사항, 설계, 승인 단계는 아직 없다.

## 명령

| 명령                                 | 하는 일                                                         |
| ------------------------------------ | --------------------------------------------------------------- |
| `b58 start <작업 ID> --title <제목>` | 작업을 시작하고 첫 단계의 지시문을 출력한다                     |
| `b58 next`                           | 현재 단계의 지시문을 출력한다                                   |
| `b58 report`                         | 현재 단계의 검사를 실행한다. 모두 통과하면 다음 단계로 넘어간다 |
| `b58 status`                         | 작업의 상태를 출력한다                                          |
| `b58 update`                         | 최신 릴리스로 엔진을 갱신한다. `--check`는 확인만 한다          |

- 출력은 JSON이다. 오류는 표준 오류에 `code`, `message`, `next`를 담아 출력한다.
- 종료 코드는 0(명령이 끝났다), 1(`report`의 검사가 실패했다), 2(명령을 실행하지 못했다)다.
- 열린 작업이 여러 개면 `--work <작업 ID>`로 대상을 지정한다.
- 대소문자를 구분하는 파일 시스템에서는 설치 스크립트가 `B58` 이름도 함께 만든다.

## 업데이트

```sh
b58 update --check
b58 update
```

`b58 update`는 새 실행 파일을 받아 체크섬을 확인하고, 실제로 실행해 본 뒤에 기존 파일과 바꾼다. 확인에 실패하면 기존 파일을 그대로 둔다. 이전 버전으로 돌아가려면 설치 스크립트를 `B58_VERSION`과 함께 다시 실행한다.

## 문서

| 문서                                                                | 읽을 때                                      |
| ------------------------------------------------------------------- | -------------------------------------------- |
| [요구사항 문장 규칙](docs/requirements/writing-rules.md)            | 요구사항 문장의 단어와 문장 구조를 정할 때   |
| [요구사항 문서 형식](docs/requirements/spec-format.md)              | 요구사항 문서와 스토리 문서를 쓸 때          |
| [용어집 규칙](docs/requirements/glossary-rules.md)                  | 용어를 더하거나 바꿀 때                      |
| [설계 문서 형식](docs/design/design-format.md)                      | 규칙, 데이터, 상태, 화면을 설계 문서로 쓸 때 |
| [가드레일 킷](core/guardrails/README.md)                            | lint 규칙, 검증 CLI, 기능 지도를 볼 때       |
| [가드레일 킷의 배경과 출처](docs/agent-workflow/SESSION-HANDOFF.md) | 가드레일 킷이 따르는 방식의 근거를 확인할 때 |

요구사항과 설계 문서의 형식은 정해져 있다. 엔진에는 이 문서를 쓰는 단계가 아직 없다.

## 저장소 구성

- `core/engine/` - 엔진 본체
- `core/stages/` - 단계 정의. 머리말이 검사 목록이고 본문이 지시문이다
- `core/checks/` - 검사 정의
- `core/guardrails/` - 가드레일 킷. 에이전트용 lint 규칙, lint 도구, 검증 CLI, 기능 지도
- `scripts/` - 실행 파일 빌드, 설치 스크립트, 다음 버전 계산
- `tests/` - 엔진, 설치와 업데이트, 버전 계산의 테스트
- `docs/` - 요구사항과 설계 문서의 형식, 가드레일 킷의 배경
- `experiments/` - 요구사항 문서의 해석이 일치하는지 본 실험
- `dist/` - 빌드 결과물. git에 넣지 않는다

단계와 검사를 바꿀 때는 `core/stages/`와 `core/checks/`의 파일을 고친다. 릴리스 빌드가 이 두 폴더를 실행 파일에 넣는다.

## 개발

Bun 1.4.2를 쓴다. 의존성을 설치하고 검증을 실행한다.

```sh
bun install --frozen-lockfile
bun run verify
```

자주 쓰는 명령:

```sh
bun core/engine/cli.ts --help                                    # 소스에서 엔진 실행
bun scripts/package.ts build --version 0.0.0 --out dist current  # 이 기기용 실행 파일 빌드
bun scripts/release-plan.ts plan                                 # 병합하면 게시될 버전 계산
cd core/guardrails && npm ci && npm run verify                   # 가드레일 킷 검증
```

`bun run verify`는 타입 검사, 테스트, 포맷 검사를 실행한다.

### 릴리스

`main`에 병합하면 GitHub Actions가 다음 버전을 계산하고, 검증을 실행하고, 실행 파일 네 개를 빌드해 릴리스를 게시한다. 태그는 워크플로가 만든다.

다음 버전은 마지막 릴리스 뒤에 쌓인 커밋의 제목으로 정한다. 커밋 제목은 `<종류>: <내용>` 형식으로 쓴다.

| 종류                                                        | 올리는 자리   | 쓰는 경우                                 |
| ----------------------------------------------------------- | ------------- | ----------------------------------------- |
| `feat`                                                      | minor         | 기능을 더한다                             |
| `fix`, `perf`, `revert`                                     | patch         | 동작을 고친다                             |
| `docs`, `test`, `ci`, `build`, `chore`, `refactor`, `style` | 올리지 않는다 | 사용자가 받는 파일의 동작이 바뀌지 않는다 |

- 커밋이 여러 개면 가장 높은 자리 하나만 올린다. 버전을 올리는 커밋이 없으면 릴리스하지 않는다.
- 기존 사용자의 것이 깨지는 변경은 종류 뒤에 느낌표를 붙인다. 예: `feat!: 기록 형식 변경`. 1.0.0 전에는 minor를, 그 뒤에는 major를 올린다.
- 릴리스가 한 번도 없으면 첫 병합이 0.1.0을 게시한다.
- 릴리스는 Linux 러너만 쓴다. macOS용 실행 파일도 Linux 러너에서 만든다. macOS에서의 테스트와 실행 확인은 PR에서 한다.
- PR의 검사가 커밋 제목과 PR 제목의 형식을 확인하고, 병합하면 게시될 버전을 작업 요약에 적는다.
- 스쿼시 병합하면 PR 제목이 커밋 제목이 된다. 그래서 PR 제목은 커밋들보다 낮은 자리를 올리는 종류로 쓸 수 없다.

버전을 직접 정하려면 Actions 화면에서 Release 워크플로를 실행하고 버전을 입력한다. 1.0.0은 이 방법으로 올린다.

## 문제 해결

오류 출력의 `next` 필드가 다음 행동을 알려 준다. 자주 만나는 경우:

| 증상                                                     | 해결                                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `b58`을 찾을 수 없다                                     | `~/.local/bin`을 PATH에 추가한다                                                |
| `no-record` 오류                                         | 프로젝트 폴더에서 실행하거나 `b58 start`로 작업을 시작한다                      |
| `work-ambiguous` 오류                                    | `--work <작업 ID>`로 작업을 지정한다                                            |
| `report`의 검사에 `error`가 있고 `exitCode`가 `null`이다 | 검사 명령을 실행하지 못한 것이다. `.b58/config.json`에 프로젝트의 명령을 적는다 |
| `record-corrupt` 오류                                    | `.b58` 폴더의 기록 파일을 git에서 되돌린다                                      |
| `update`가 `not-installed` 오류를 낸다                   | 소스에서 실행한 것이다. 저장소에서 `git pull`을 실행한다                        |
| `update`가 `update-checksum` 오류를 낸다                 | 다시 실행한다. 반복되면 릴리스의 파일을 확인한다                                |

## 참고

- [AI-DLC](https://github.com/awslabs/aidlc-workflows) - 엔진이 단계를 지시하고 상태를 관리하는 구조를 참고했다
- [pstack](https://github.com/cursor/plugins/tree/main/pstack) - 가드레일 킷이 따르는 lint와 검증 방식의 출처다
- [릴리스 목록](https://github.com/YongGyun-Kim/B58/releases)
