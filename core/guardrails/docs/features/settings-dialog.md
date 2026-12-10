# 설정 대화상자

## 무엇을 하나
알림 설정을 바꾸는 모달 대화상자를 연다. 열리면 "설정" 제목과 "알림 받기" 체크박스가 보인다.

## 하위 기능
- 알림 받기 켜고 끄기
- 닫기 버튼이나 Escape 키로 닫기

## 가는 길
첫 화면(/) 아래쪽의 "설정 열기" 버튼을 누른다.

## CLI로 조작
npm run app -- open /
npm run app -- click 'role=button[name="설정 열기"]'
npm run app -- click 'role=checkbox[name="알림 받기"]'
npm run app -- press Escape

## 완료 증거
snapshot에 dialog "설정"이 나타난다. 닫은 뒤에는 dialog가 snapshot에서 사라진다.

## 알려진 함정
- 대화상자가 닫혀 있을 때 "닫기" 버튼은 숨겨져 있어 role 선택자로 찾을 수 없다.
- 알림 설정은 아직 저장되지 않는다. 새로고침하면 체크가 풀린다.

## 관련 코드
- `examples/demo-app/index.html`
