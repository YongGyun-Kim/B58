# 달별 합계 화면

## 가는 길

브라우저에서 `/monthly`를 열거나, `/`에서 "달별 합계" 링크를 누른다. "첫 화면" 링크를 누르면 `/`로 돌아간다. 지출이 있는 달의 합계가 늦은 달부터 보인다.

## CLI로 조작

개발 서버를 `npm run dev`로 띄운다(기본 `http://localhost:3000`). 다른 포트를 쓰면 `agent-app.config.json`의 `appUrl`, `apiUrl`, `port`를 맞춘다.

```bash
npm run app -- launch
npm run app -- open /
npm run app -- fill 'role=textbox[name="날짜"]' 2026-11-30
npm run app -- fill 'role=textbox[name="내용"]' '점심'
npm run app -- fill 'role=textbox[name="금액(원)"]' 1000
npm run app -- click 'role=button[name="저장"]'
npm run app -- click 'role=link[name="달별 합계"]'
npm run app -- wait-settle
npm run app -- snapshot
npm run app -- click 'role=link[name="첫 화면"]'
npm run app -- eval 'localStorage.clear()'
npm run app -- open /monthly
npm run app -- stop
```

## 알려진 함정

- 3000번 포트를 다른 프로젝트의 서버가 쓰고 있을 수 있다. 화면에 "달별 합계" 제목이 있는지 확인한다.
- 지출은 브라우저의 localStorage(`expenses` 키)에 남는다. 확인을 시작할 때 저장된 기록이 있으면 합계가 달라진다.
- 설정 파일을 바꾸지 않고 다른 포트를 확인하려면 `npm run app -- open http://localhost:3001/`처럼 전체 주소를 연다. 이때 `doctor`의 `app` 항목은 3000번을 검사한다.

## 관련 코드

- `src/app/monthly/page.tsx`

## 실행으로 확인한 기준

- expense-monthly-summary FR4: 첫 화면의 "달별 합계" 링크로 달별 화면에 가고 저장한 달의 합계가 보인다.
- expense-monthly-summary FR5: "첫 화면" 링크로 첫 화면에 돌아간다.
- amount-won-symbol FR3: 달별 합계가 "₩9,000" 형식으로 보인다.

## 바꾼 작업

- expense-monthly-summary
- amount-won-symbol
