# 가입

## 무엇을 하나
이메일로 계정을 만든다. 성공하면 가입 영역의 상태 문구가 "가입 완료: (이메일)"로 바뀐다.

## 하위 기능
- 이메일 형식 검사. 서버가 형식이 틀린 이메일에 400 invalid_email을 돌려준다.

## 가는 길
첫 화면(/)의 "가입" 영역에 있다. 별도 메뉴는 없다.

## CLI로 조작
npm run app -- open /
npm run app -- fill 'role=textbox[name="이메일"]' kim@example.com
npm run app -- click 'role=button[name="가입"]'
npm run app -- snapshot --selector 'role=region[name="가입"]'

## 완료 증거
snapshot에서 status 값이 "가입 완료: kim@example.com"이다. `npm run app -- api GET /api/health`의 users 값이 1 늘어난다.

## 알려진 함정
- 상태 문구는 처음에 비어 있어 snapshot에 `status`만 보인다.
- 서버는 사용자를 메모리에 저장한다. 서버를 다시 켜면 목록이 초기화된다.

## 관련 코드
- `examples/demo-app/index.html`
- `examples/demo-app/server.mjs`
