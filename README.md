# B58

**한국어** | [English](README.en.md)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/inline6-dark.svg">
    <img src="docs/images/inline6-light.svg" width="440" alt="반으로 자른 직렬 6기통 엔진이 1-5-3-6-2-4 순서로 120°마다 한 실린더씩 점화하며 도는 선화">
  </picture>
</p>

B58은 코딩 에이전트에게 개발 단계를 하나씩 지시하고, 검사를 직접 실행해서 단계가 끝났는지 판정하는 명령줄 프로그램이다. Claude Code에 연결해서 쓴다.

[![Release](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml/badge.svg)](https://github.com/YongGyun-Kim/B58/actions/workflows/release.yml)

## 왜 B58인가

| 에이전트에게만 맡기면 생길 수 있는 일     | B58을 쓰면                                                                                    |
| ----------------------------------------- | --------------------------------------------------------------------------------------------- |
| 에이전트가 "다 됐다"고 스스로 판단한다    | 엔진이 검사를 실행하고 종료 코드로 판정한다                                                   |
| 대화가 압축되면 진행 상황이 사라진다      | 엔진이 진행 상황을 파일에 기록한다                                                            |
| 사용자의 확인 없이 다음 단계로 넘어간다   | 사용자가 승인한 문서가 그대로일 때만 넘어간다                                                 |
| 코드를 쓴 에이전트가 자기 코드를 검증한다 | 코드를 쓰지 않은 에이전트가 제품을 실행해서 검증한다                                          |
| 다음 작업이 앞 작업의 결과를 모른다       | 확인한 기준을 기능마다 문서(기능 지도)에 남기고, 그 기능을 바꾸는 다음 작업에서 다시 확인한다 |

## 시작하기

macOS와 Linux에 설치한다. Windows는 지원하지 않는다.

```sh
curl -fsSL https://github.com/YongGyun-Kim/B58/releases/latest/download/install.sh | sh
```

프로젝트 폴더에서 Claude Code에 연결한다.

```sh
b58 init
```

그 폴더에서 Claude Code를 새로 열고 할 일을 입력한다.

```text
/b58 로그인 화면 추가
```

- `b58`을 찾을 수 없으면 `~/.local/bin`을 PATH에 추가한다.
- 검사에는 `package.json`의 `lint`, `typecheck`, `test` 스크립트를 쓴다. `lint`나 `typecheck` 스크립트가 없으면 그 검사를 건너뛴다. 자동 테스트로 확인할 기준이 있는 작업은 `test` 스크립트가 없으면 실패한다. [다른 명령으로 바꾸기](docs/reference.md#검사-명령-바꾸기)
- 세션이 바뀌면 `/b58`만 입력한다. 멈춘 곳부터 이어서 한다.

## 동작 방식

사용자는 문서를 승인하고, 에이전트는 나머지를 진행한다.

```mermaid
flowchart TD
    req["<b>1. 요구사항</b><br/>무엇을 만들지<br/>문서화"]
    req -->|"승인 (구조가 바뀌는 작업)"| design["<b>2. 설계</b><br/>어떻게 만들지<br/>문서화"]
    req -->|"승인 (그 밖의 작업)"| dev["<b>3. 개발</b><br/>코드와<br/>테스트 작성"]
    design -->|"승인"| dev
    dev --> verify["<b>4. 검증</b><br/>개발과 다른<br/>에이전트가 실행"]
    verify --> map["<b>5. 기능 지도</b><br/>가는 길과 확인한<br/>기준을 기록"]
```

- "구조가 바뀌는 작업"은 새 화면이나 API를 만들거나, 데이터의 모양을 바꾸거나, 의존성을 더하거나, 기존 화면과 API를 합쳐 2개 이상 바꾸는 작업이다. [정확한 조건](docs/reference.md#설계-단계를-여는-조건)
- 단계마다 검사를 모두 통과해야 다음으로 넘어간다. 통과하지 못하면 에이전트가 고치고 다시 보고한다.
- 개발과 검증에서 같은 검사가 3번 실패하면 다른 에이전트가 원인을 진단한다. 진단한 뒤에도 2번 더 실패하면 멈추고 사용자에게 묻는다.

에이전트는 엔진에 묻고 보고할 뿐, 기록을 직접 고치지 않는다.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/architecture-dark.svg">
    <img src="docs/images/architecture-light.svg" width="975" alt="B58의 구조도. 메인 에이전트는 엔진에 보고하고 지시와 판정을 받는다. 훅은 사용자의 입력과 명령을 보고 승인을 확인하고 기록을 지킨다. 엔진은 검사를 실행하고 작업 기록을 쓴다. 검증 에이전트는 엔진에서 기준을 받아 제품을 조작하고 판정을 엔진에 보낸다. 기능 지도의 기준은 다음 작업에 전달된다.">
  </picture>
</p>

## 명령

사람이 쓰는 명령은 아래와 같다. 나머지는 Claude Code가 실행한다. [전체 명령](docs/reference.md#명령)

| 명령                | 하는 일                                                |
| ------------------- | ------------------------------------------------------ |
| `b58 init`          | 프로젝트를 Claude Code에 연결한다                      |
| `b58 status --text` | 작업마다 어느 단계인지 표로 보여 준다                  |
| `b58 dashboard`     | 모든 작업을 칸반 보드로 만들어 브라우저로 연다         |
| `b58 update`        | 최신 버전으로 바꾼다. 그 뒤 `b58 init`을 다시 실행한다 |

승인하거나, 작업을 그만두거나, 코드의 주석을 금지하는 [주석 규칙](docs/reference.md#주석-규칙)을 바꿀 때는 터미널이 아니라 Claude Code 채팅에 말한다.

## 한계

- Claude Code에서만 끝까지 진행할 수 있다. 다른 에이전트는 승인을 기록하지 못해서 요구사항 단계를 넘어가지 못한다.
- 작은 작업도 요구사항 단계를 거친다.
- 엔진은 사용자가 답했는지만 확인한다. 그 답이 승인이라는 뜻인지는 에이전트가 해석한다.
- B58은 에이전트가 실행하는 명령의 글자를 보고 기록을 지킨다. 에이전트가 스크립트 파일로 기록을 고치거나 사용자의 답을 꾸며 내는 것은 막지 못한다. [나머지 한계](docs/reference.md#연결부의-한계)

## 자세한 문서

| 문서                                                   | 내용                                   |
| ------------------------------------------------------ | -------------------------------------- |
| [참조 문서](docs/reference.md)                         | 명령, 출력, 검사, 훅, 한계의 전체 설명 |
| [문제 해결](docs/reference.md#문제-해결)               | 오류마다 할 일                         |
| [요구사항 문서 형식](docs/requirements/spec-format.md) | 에이전트가 쓰는 요구사항 문서의 형식   |
| [설계 문서 형식](docs/design/design-format.md)         | 에이전트가 쓰는 설계 문서의 형식       |
| [설계 결정 기록](docs/decisions.md)                    | B58을 이렇게 만든 이유                 |

## 개발

Bun 1.4.2가 필요하다. [저장소 구성](docs/reference.md#저장소-구성)과 [릴리스 방법](docs/reference.md#릴리스)은 참조 문서에 있다.

```sh
bun install --frozen-lockfile
bun run verify
```

단계를 지시하는 구조는 [AI-DLC](https://github.com/awslabs/aidlc-workflows)를, lint와 검증 방식은 [pstack](https://github.com/cursor/plugins/tree/main/pstack)을 참고했다.

## 라이선스

[MIT](LICENSE)
