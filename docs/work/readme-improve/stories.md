# README를 처음 보는 사람이 B58이 무엇이고 어떻게 쓰는지 빨리 알 수 있게 고친다 스토리

## US1.1

- 요구사항: FR1, FR2, FR3
- 스토리: 저장소를 처음 연 사람으로서, B58이 막는 문제를 README 맨 앞에서 읽기를 원한다. 그래야 설치하기 전에 이 엔진이 나에게 필요한지 판단한다.
- 우선순위: 필수

### AC1.1.1

- Given 이 작업을 마친 `README.md`
- When `README.md`의 `#` 제목부터 첫 번째 `##` 제목까지의 요소를 위에서부터 차례로 읽는다
- Then 순서가 `#` 제목, 언어 링크 줄, `<picture>` 엔진 그림, 소개 문단, Release 배지, `## 왜 B58인가`다
- 판정 방법: 실행 확인

### AC1.1.2

- Given 이 작업을 마친 `README.md`
- When "왜 B58인가" 절의 목록을 읽는다
- Then 목록 항목이 6개이고, 항목마다 LLM에만 맡겼을 때 생기는 일과 B58의 장치가 모두 있다. 장치는 `b58 report`, `events.jsonl`, 문서 해시에 묶인 승인, `b58-verifier`, 요구사항 형식 검사, 기능 지도를 하나씩 가리킨다
- 판정 방법: 실행 확인

### AC1.1.3

- Given 이 작업을 마친 `README.md`와 `experiments/01-interpretation-check/results.md`
- When "왜 B58인가" 절에서 숫자가 있는 문장을 찾는다
- Then 숫자는 `results.md`의 값과 같고, 같은 문장에 질문 12개, Claude Haiku·Sonnet·Opus, 모델마다 1회, `results.md`의 링크가 있다
- 판정 방법: 실행 확인

### AC1.1.4

- Given 이 작업을 마친 `README.md`와 `README.en.md`
- When 두 파일의 "왜 B58인가" 절과 "Why B58" 절에서 용어 "빈도 표현"의 예에 든 말을 찾는다
- Then 찾은 말이 0개다
- 판정 방법: 실행 확인

## US1.2

- 요구사항: FR4, FR5, FR9
- 스토리: 저장소를 처음 연 사람으로서, 단계의 흐름과 시작 명령을 출력 필드 설명 없이 읽기를 원한다. 그래야 첫 작업을 바로 시작한다.
- 우선순위: 필수

### AC1.2.1

- Given 이 작업을 마친 `README.md`
- When 두 번째 `##` 절을 읽는다
- Then 제목이 "동작 방식"이고, 요구사항, 설계, 개발, 검증, 기능 지도의 5행이 이 순서로 있는 표가 1개 있다
- 판정 방법: 실행 확인

### AC1.2.2

- Given 이 작업을 마친 `README.md`
- When 세 번째 `##` 절을 처음부터 끝까지 읽는다
- Then 제목이 "빠른 시작"이고, 설치 명령, `b58 init`, `/b58 <할 일>`이 이 순서로 있다
- 판정 방법: 실행 확인

### AC1.2.3

- Given 이 작업을 마친 `README.md`
- When "빠른 시작" 절에서 코드 블록의 언어와 표의 첫 열 제목을 모두 뽑는다
- Then 언어가 `json`인 코드 블록이 0개이고, 첫 열 제목이 "필드"인 표가 0개다
- 판정 방법: 실행 확인

### AC1.2.4

- Given 이 작업의 PR 브랜치를 GitHub 웹에서 연 사람
- When `README.md`의 첫 화면부터 "빠른 시작" 절의 끝까지 읽는다
- Then 읽은 사람이 B58이 막는 문제 1개, 단계 5개의 순서, 설치 명령, `/b58` 입력을 말한다
- 판정 방법: 사용자 확인

## US1.3

- 요구사항: FR6, FR7, FR8
- 스토리: 이미 B58을 쓰는 사람으로서, 순서가 바뀐 README에서도 예전 설명과 링크를 그대로 찾기를 원한다. 그래야 참조하던 내용을 잃지 않는다.
- 우선순위: 필수

### AC1.3.1

- Given 이 작업의 시작 커밋의 `README.md`와 이 작업을 마친 `README.md`
- When 두 파일의 본문을 문장 단위로 나눠 비교한다
- Then 이전 파일에만 있는 문장은 "왜 B58인가" 절의 문장, 절 이름과 링크만 바뀐 문장, 옮긴 절을 가리키던 연결 문장뿐이다
- 판정 방법: 실행 확인

### AC1.3.2

- Given 이 작업을 마친 `README.md`와 `README.en.md`
- When 두 파일의 상대 경로 링크와 `#` 링크를 모두 뽑아 저장소의 파일과 GitHub 제목 앵커에 대조한다
- Then 잇는 곳이 없는 링크가 0개다
- 판정 방법: 실행 확인

### AC1.3.3

- Given 이 작업을 마친 `README.en.md`
- When `README.md#`로 시작하는 링크의 한국어 앵커를 `README.md`의 제목에서 GitHub 규칙으로 만든 앵커와 대조한다
- Then 일치하지 않는 앵커가 0개다
- 판정 방법: 실행 확인

### AC1.3.4

- Given 이 작업을 마친 작업 트리
- When 저장소 최상위 폴더에서 `npx prettier --check README.md README.en.md docs/conventions.md docs/work/readme-improve`를 실행한다
- Then 종료 코드가 0이다
- 판정 방법: 실행 확인

## US1.4

- 요구사항: FR10, FR11, FR12, FR14
- 스토리: 한국어를 읽지 못하는 사람으로서, B58이 막는 문제와 흐름과 시작 방법을 영어로 읽기를 원한다. 그래야 이 엔진을 쓸지 판단한다.
- 우선순위: 필수

### AC1.4.1

- Given 이 작업을 마친 `README.en.md`
- When `##` 제목을 위에서부터 읽는다
- Then "Why B58", "How it works", "Quick start", "Commands", "License"가 이 순서로 있고, 본문의 문장이 영어다
- 판정 방법: 실행 확인

### AC1.4.2

- Given 이 작업을 마친 `README.en.md`
- When 첫 번째 `##` 제목 앞의 글과 문서 안의 `README.md` 링크를 읽는다
- Then 첫 번째 `##` 제목 앞에 `2026-12-23`과 `README.md` 링크가 있는 문장이 있고, 한국어 README의 참조 절로 가는 링크가 1개 이상 있다
- 판정 방법: 실행 확인

### AC1.4.3

- Given 이 작업을 마친 `README.md`와 `README.en.md`
- When 두 파일의 `#` 제목 바로 다음 줄을 읽는다
- Then `README.md`의 줄은 `README.en.md`로 잇고, `README.en.md`의 줄은 `README.md`로 잇는다
- 판정 방법: 실행 확인

### AC1.4.4

- Given 이 작업을 마친 `README.en.md`
- When "Quick start" 절 앞의 글을 읽는다
- Then 단계 지시문, 요구사항 문서의 형식, 명령 출력의 글이 한국어라는 문장이 있다
- 판정 방법: 실행 확인

### AC1.4.5

- Given 이 작업을 마친 `README.md`와 `README.en.md`
- When 두 파일의 설치 명령과 명령 표의 명령 열을 비교한다
- Then 설치 명령의 글자가 같고, 명령 표에 같은 명령 11개가 같은 순서로 있다
- 판정 방법: 실행 확인

## US1.5

- 요구사항: FR13, FR10
- 스토리: 이 저장소의 코드를 가져다 쓰려는 사람으로서, README에서 라이선스를 확인하기를 원한다. 그래야 쓸 수 있는 조건을 안다.
- 우선순위: 필수

### AC1.5.1

- Given 이 작업을 마친 `README.md`
- When 마지막 `##` 절을 읽는다
- Then 제목이 "라이선스"이고, MIT와 `LICENSE` 파일로 가는 링크가 있다
- 판정 방법: 실행 확인

### AC1.5.2

- Given 이 작업을 마친 `README.md`, `README.en.md`, `LICENSE`, `package.json`
- When 네 파일에 적힌 라이선스 이름을 비교한다
- Then `README.md`의 "라이선스" 절, `README.en.md`의 "License" 절, `LICENSE`의 첫 줄, `package.json`의 `license`가 모두 MIT다
- 판정 방법: 실행 확인
