const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mountApp } = require("../app.js");

const START = new Date(2026, 11, 13, 10, 0, 0).getTime();

function fakeElement() {
  const listeners = {};
  return {
    textContent: "",
    value: "",
    addEventListener: (type, listener) => (listeners[type] = listener),
    fire: (type) => listeners[type](),
  };
}

function fakeStorage() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
}

// 페이지 하나를 연다. 같은 storage를 넘기면 페이지를 다시 연 것이 된다.
function open({ storage = fakeStorage(), at = START, saved } = {}) {
  if (saved) storage.setItem("pomodoro", JSON.stringify(saved));
  let time = at;
  const scheduled = [];
  const sound = {
    schedule: (delay) => scheduled.push({ at: time + delay }),
    cancel: () => (scheduled.at(-1).cancelled = true),
  };
  const elements = {};
  for (const id of "phase time count start pause reset focus short long".split(
    " ",
  )) {
    elements[id] = fakeElement();
  }
  const app = mountApp({ elements, storage, sound, now: () => time });

  return {
    storage,
    click: (id) => elements[id].fire("click"),
    input(id, value) {
      elements[id].value = value;
      elements[id].fire("change");
    },
    wait(seconds) {
      time += seconds * 1000;
      app.refresh();
    },
    setTime(next) {
      time = next;
      app.refresh();
    },
    text: (id) => elements[id].textContent,
    value: (id) => elements[id].value,
    played: () =>
      scheduled.filter((item) => !item.cancelled && item.at <= time).length,
  };
}

// 구간을 시작하고 남은 시간이 seconds초가 되게 한다.
function runUntilLeft(page, minutes, seconds) {
  page.click("start");
  page.wait(minutes * 60 - seconds);
}

test("AC1.1.2 일시정지하면 남은 시간이 줄지 않는다", () => {
  const page = open();
  runUntilLeft(page, 25, 24 * 60);
  page.click("pause");
  page.wait(60);
  assert.equal(page.text("time"), "24:00");
  page.wait(30 * 60);
  assert.equal(page.played(), 0);
});

test("AC1.1.3 다시 시작하면 남은 시간이 이어서 줄어든다", () => {
  const page = open();
  runUntilLeft(page, 25, 24 * 60);
  page.click("pause");
  page.click("start");
  page.wait(60);
  assert.equal(page.text("time"), "23:00");
});

test("AC1.1.4 초기화하면 현재 구간만 되돌리고 횟수는 유지한다", () => {
  const page = open({ saved: { count: 2, countDate: "2026-12-13" } });
  runUntilLeft(page, 25, 10 * 60);
  page.click("reset");
  assert.equal(page.text("phase"), "집중");
  assert.equal(page.text("time"), "25:00");
  assert.equal(page.text("count"), "2");
  page.wait(30 * 60);
  assert.equal(page.text("time"), "25:00");
  assert.equal(page.played(), 0);
});

test("AC1.1.5 화면 갱신이 10분 동안 없어도 남은 시간이 맞다", () => {
  const page = open();
  page.click("start");
  page.wait(600);
  assert.equal(page.text("time"), "15:00");
});

test("AC2.1.1 집중이 끝나면 알림음을 내고 짧은 휴식을 대기한다", () => {
  const page = open();
  runUntilLeft(page, 25, 1);
  page.wait(2);
  assert.equal(page.played(), 1);
  assert.equal(page.text("phase"), "짧은 휴식");
  assert.equal(page.text("time"), "05:00");
  page.wait(60);
  assert.equal(page.text("time"), "05:00");
});

test("AC2.1.2 4번째 집중이 끝나면 긴 휴식을 대기한다", () => {
  const page = open({ saved: { count: 3, countDate: "2026-12-13" } });
  runUntilLeft(page, 25, 1);
  page.wait(2);
  assert.equal(page.text("phase"), "긴 휴식");
  assert.equal(page.text("time"), "15:00");
  assert.equal(page.text("count"), "4");
});

test("AC2.1.3 휴식이 끝나면 집중을 대기하고 횟수는 그대로다", () => {
  const page = open();
  runUntilLeft(page, 25, 0);
  runUntilLeft(page, 5, 1);
  page.wait(2);
  assert.equal(page.played(), 2);
  assert.equal(page.text("phase"), "집중");
  assert.equal(page.text("time"), "25:00");
  assert.equal(page.text("count"), "1");
});

test("AC3.1.1 같은 날짜에 다시 열면 횟수를 표시한다", () => {
  const first = open();
  for (let i = 0; i < 2; i += 1) {
    runUntilLeft(first, 25, 0);
    runUntilLeft(first, 5, 0);
  }
  const second = open({ storage: first.storage });
  assert.equal(second.text("count"), "2");
});

test("AC3.1.2 날짜가 바뀐 뒤에 열면 횟수가 0이다", () => {
  const page = open({
    at: new Date(2026, 11, 14, 0, 0, 0).getTime(),
    saved: { count: 2, countDate: "2026-12-13" },
  });
  assert.equal(page.text("count"), "0");
});

test("AC3.1.3 날짜가 바뀐 뒤에 집중이 끝나면 횟수가 1이다", () => {
  const page = open({ saved: { count: 2, countDate: "2026-12-13" } });
  page.setTime(new Date(2026, 11, 13, 23, 45, 0).getTime());
  page.click("start");
  page.setTime(new Date(2026, 11, 14, 0, 10, 0).getTime());
  assert.equal(page.text("count"), "1");
});

test("AC4.1.1 대기 중인 집중 길이를 바꾸면 남은 시간이 바뀐다", () => {
  const page = open();
  page.input("focus", "50");
  assert.equal(page.text("time"), "50:00");
});

test("AC4.1.2 진행 중에 바꾼 길이는 초기화한 뒤에 적용한다", () => {
  const page = open();
  runUntilLeft(page, 25, 24 * 60);
  page.input("focus", "50");
  assert.equal(page.text("time"), "24:00");
  page.click("reset");
  assert.equal(page.text("time"), "50:00");
});

test("AC4.1.3 1분과 180분을 설정한다", () => {
  const page = open();
  page.input("focus", "1");
  assert.equal(page.text("time"), "01:00");
  page.input("focus", "180");
  assert.equal(page.text("time"), "180:00");
});

test("AC4.1.4 범위를 벗어난 값은 이전 길이를 유지한다", () => {
  const page = open();
  for (const value of ["0", "181", "1.5", ""]) {
    page.input("focus", value);
    assert.equal(page.value("focus"), "25", `입력값 "${value}"`);
    assert.equal(page.text("time"), "25:00", `입력값 "${value}"`);
  }
});

test("AC4.1.5 다시 열면 저장한 길이를 표시한다", () => {
  const first = open();
  first.input("focus", "50");
  first.input("short", "10");
  first.input("long", "30");
  const second = open({ storage: first.storage });
  assert.deepEqual(
    ["focus", "short", "long"].map((id) => second.value(id)),
    ["50", "10", "30"],
  );
  assert.equal(second.text("time"), "50:00");
});
