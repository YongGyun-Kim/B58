# README

## 가는 길

- 저장소 최상위 폴더의 `README.md`(한국어)와 `README.en.md`(영문)를 연다. GitHub 저장소의 첫 화면은 `README.md`를 보여 준다.
- 명령, 출력 필드, 훅, 한계의 세부는 `docs/reference.md`(참조 문서, 한국어)에 있다. 두 README가 이 문서의 절로 링크를 건다.

## CLI로 조작

- 포맷 검사: `npx prettier --check README.md README.en.md docs/reference.md`
- 참조 문서로 나누기 전의 README: `git show 04aa491:README.md`

## 알려진 함정

- `docs/decisions.md`가 참조 문서의 절을 이름으로 가리킨다. 절의 이름을 바꾸면 `docs/decisions.md`의 줄과 두 README의 `docs/reference.md#<앵커>` 링크도 고친다.
- 명령이나 검사를 더하면 참조 문서의 명령 표와, 단계 표 아래에 검사와 명령의 수를 적은 문장을 함께 고친다. 사람이 쓰는 명령이면 두 README의 명령 표에도 더한다.
- 한국어 README를 고치면 영문 README도 고친다. "자세한 문서"와 "개발" 절만 영문에 없다.
- 단계의 순서나 설계 단계를 여는 조건을 바꾸면 두 README의 `mermaid` 흐름도도 고친다.
- 구조도는 `docs/images/architecture*.svg` 네 개(한국어와 영어, 밝은 화면과 어두운 화면)다. 구성 요소나 연결을 바꾸면 네 파일과 두 README의 대체 글을 함께 고치고, GitHub에서 열어 글자가 잘리지 않는지 본다.
- README는 제품 코드 파일이 아니다. README만 바꾼 작업에서는 엔진이 이 지도를 바뀐 파일에 닿는 지도로 계산하지 않으므로, 이 지도의 기준이 다음 작업의 검증 에이전트에게 넘어가지 않는다.

## 관련 코드

- `README.md`
- `README.en.md`
- `docs/reference.md`

## 실행으로 확인한 기준

- readme-improve AC1.1.1: 한국어 README의 첫 `##` 절이 "왜 B58인가"이고, 그 앞이 제목, 언어 링크 줄, 엔진 그림, 소개 문단, 배지의 순서다
- readme-improve AC1.1.4: "왜 B58인가"와 "Why B58"에 빈도 표현이 없다
- readme-improve AC1.3.2: 두 README의 상대 경로 링크와 `#` 링크가 모두 이어진다
- readme-improve AC1.3.4: 두 README와 작업 문서가 Prettier 검사를 통과한다
- readme-improve AC1.4.3: 두 README의 제목 바로 다음 줄이 서로를 잇는다
- readme-improve AC1.4.4: 영문 요약의 Quick start 앞에 B58이 한국어로 동작한다는 알림이 있다
- readme-improve AC1.5.1: 한국어 README의 마지막 `##` 절이 "라이선스"이고 MIT와 `LICENSE` 링크가 있다
- readme-improve AC1.5.2: 두 README, `LICENSE`, `package.json`의 라이선스가 모두 MIT다
- retry-limit AC1.6.4: 참조 문서의 "Claude Code 연결부" 절에 판단을 받는 조건, 멈추는 조건, 이어서 하는 방법이 있고 "대시보드" 절에 "답 대기"가 나타나고 사라지는 조건이 있다
- no-comments-option AC1.6.2: 참조 문서의 "주석 규칙" 절에 도구 주석의 목록과 엔진이 찾지 못하는 주석이 있다
- comment-rule-confirm FR9: 참조 문서의 "주석 규칙" 절에 적힌 바꾸는 방법과 한계를 그대로 실행하면 적힌 결과가 나오고, 터미널에서 `b58 comments`를 직접 실행하라는 문장이 없다

## 바꾼 작업

- readme-improve
- retry-limit
- no-comments-option
- comment-rule-confirm
