# README

## 가는 길

- 저장소 최상위 폴더의 `README.md`(한국어)와 `README.en.md`(영문 요약)를 연다. GitHub 저장소의 첫 화면은 `README.md`를 보여 준다.
- 한국어 README의 앞부분은 제목, 언어 링크 줄, 엔진 그림, 소개 문단, Release 배지, "왜 B58인가", "동작 방식", "빠른 시작"의 순서다. 출력 필드와 장치의 세부는 "명령" 절 뒤의 참조 절에 있고, 마지막 절은 "라이선스"다.
- 영문 요약에는 "Why B58", "How it works", "Quick start", "Commands", "License"만 있다. 첫 번째 `##` 제목 앞의 문장에 한국어 README와 맞춘 날짜가 있다.

## CLI로 조작

- 포맷 검사: `npx prettier --check README.md README.en.md`
- 이 지도를 만든 작업을 시작하기 전의 README: `git show 64018e8:README.md`

## 알려진 함정

- `docs/decisions.md`가 README의 절을 이름으로 가리킨다. 진행 상황 보기, 대시보드, 진행 상황 보기의 한계, Claude Code 연결부, 설계 단계, 컨벤션 문서, 프로젝트의 검사 명령 확인이다. 이 절의 이름을 바꾸면 `docs/decisions.md`의 줄도 고친다.
- 명령이나 검사를 더하면 두 README의 명령 표와, 단계 표 아래에 검사와 명령의 수를 적은 문장을 함께 고친다. 설치 명령도 두 README에 같은 글자로 있어야 한다.
- 한국어 README의 "왜 B58인가", "동작 방식", "빠른 시작", "명령", "라이선스"를 고치면 영문 요약도 고치고 맨 위의 날짜를 바꾼다. 나머지 절은 영문 요약에 없다.
- 영문 요약은 한국어 README의 절로 `README.md#<한국어 앵커>` 링크를 건다. 한국어 README의 절 이름을 바꾸면 이 링크가 깨진다.
- README는 제품 코드 파일이 아니다. README만 바꾼 작업에서는 엔진이 이 지도를 바뀐 파일에 닿는 지도로 계산하지 않으므로, 이 지도의 기준이 다음 작업의 검증 에이전트에게 넘어가지 않는다.

## 관련 코드

- `README.md`
- `README.en.md`

## 실행으로 확인한 기준

- readme-improve AC1.1.1: 한국어 README의 첫 `##` 절이 "왜 B58인가"이고, 그 앞이 제목, 언어 링크 줄, 엔진 그림, 소개 문단, 배지의 순서다
- readme-improve AC1.1.2: "왜 B58인가"의 목록이 문제와 장치의 짝 6개다
- readme-improve AC1.1.3: 측정값 문장에 질문 12개, 모델 3종, 모델마다 1회, 결과 파일 링크가 함께 있다
- readme-improve AC1.1.4: "왜 B58인가"와 "Why B58"에 빈도 표현이 없다
- readme-improve AC1.2.1: 두 번째 `##` 절이 "동작 방식"이고 단계 5행의 표가 있다
- readme-improve AC1.2.2: 세 번째 `##` 절이 "빠른 시작"이고 설치 명령, `b58 init`, `/b58` 입력이 이 순서로 있다
- readme-improve AC1.2.3: "빠른 시작"에 `json` 코드 블록과 "필드" 표가 없다
- readme-improve AC1.3.2: 두 README의 상대 경로 링크와 `#` 링크가 모두 이어진다
- readme-improve AC1.3.3: 영문 요약의 `README.md#` 링크의 앵커가 한국어 README의 제목과 맞는다
- readme-improve AC1.3.4: 두 README와 작업 문서가 Prettier 검사를 통과한다
- readme-improve AC1.4.1: 영문 요약의 `##` 절이 Why B58, How it works, Quick start, Commands, License의 순서이고 본문이 영어다
- readme-improve AC1.4.2: 영문 요약의 첫 `##` 앞에 맞춘 날짜와 `README.md` 링크, 참조 절 링크가 있다
- readme-improve AC1.4.3: 두 README의 제목 바로 다음 줄이 서로를 잇는다
- readme-improve AC1.4.4: 영문 요약의 Quick start 앞에 B58이 한국어로 동작한다는 알림이 있다
- readme-improve AC1.5.1: 한국어 README의 마지막 `##` 절이 "라이선스"이고 MIT와 `LICENSE` 링크가 있다
- readme-improve AC1.5.2: 두 README, `LICENSE`, `package.json`의 라이선스가 모두 MIT다
- retry-limit AC1.6.4: "Claude Code 연결부" 절에 판단을 받는 조건, 멈추는 조건, 이어서 하는 방법이 있고 "대시보드" 절에 "답 대기"가 나타나고 사라지는 조건이 있다
- no-comments-option AC1.6.2: "주석 규칙" 절에 도구 주석의 목록과 엔진이 찾지 못하는 주석이 있다
- no-comments-option AC1.6.3: 두 README의 명령 표에 같은 명령 12개가 같은 순서로 있고, 검사 12개와 명령 12개라는 수가 같다
- comment-rule-confirm FR9: "주석 규칙" 절에 적힌 바꾸는 방법과 한계를 그대로 실행하면 적힌 결과가 나오고, 터미널에서 `b58 comments`를 직접 실행하라는 문장이 없다

## 바꾼 작업

- readme-improve
- retry-limit
- no-comments-option
- comment-rule-confirm
