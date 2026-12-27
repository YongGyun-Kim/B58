import type { DashboardData } from "./dashboard.ts";

// 대시보드 HTML의 틀이다. 외부 파일, 외부 스크립트, 외부 글꼴을 불러오지 않는다. 한 파일로 오프라인에서 열린다.
// 기록의 글은 <script type="application/json">에 넣고, 화면에는 textContent로만 넣는다. innerHTML에 기록의 글을 넣지 않는다.
// 아래 스크립트는 브라우저가 실행하는 코드다. 브라우저 코드 안에서는 템플릿 리터럴의 치환과 백틱을 쓰지 않는다.
// 치환은 SCRIPT에 FILTER_SCRIPT를 넣는 한 곳만 쓴다.
// 화면은 칸반 보드다. 보기 전용이라서 카드를 끌어 옮기지 못한다. 단계는 엔진의 검사로만 넘어간다(D37).
// 넓은 화면에서는 보드가 화면 높이 안에 들어가고 칸마다 안에서 스크롤한다. 작업의 자세한 내용은 화면 전체를 덮는 다이얼로그로 연다(D38).
// 보드 위의 필터로 카드를 거른다. 거르는 데 쓰는 값은 데이터(dashboard.ts)가 계산한다(D39).

// 카드를 거르는 함수다. 브라우저 스크립트에 이 글이 그대로 들어간다. 테스트는 같은 글을 실행해 확인한다.
// filter는 { query, waiting, failed, designed, days }이고, days가 null이면 기간으로 거르지 않는다. generated는 만든 시각의 밀리초다.
// 검색어는 정규식으로 바꾸지 않고, 작업 ID나 제목에 그대로 들어 있는지만 본다. 대소문자는 가리지 않는다.
// 기간은 만든 시각에서 마지막 기록 시각까지가 days일 이하인 작업이다. 하루는 24시간으로 센다.
export const FILTER_SCRIPT = `
  var DAY = 86400000;

  // 필터가 하나라도 켜져 있는지다. 빈칸만 있는 검색어는 켜지 않은 것으로 본다.
  function filtering(filter) {
    return filter.query.trim() !== "" || filter.waiting || filter.failed || filter.designed || filter.days !== null;
  }

  function matches(work, filter, generated) {
    if (filter.waiting && !work.awaitingApproval) return false;
    if (filter.failed && work.failedReports === 0) return false;
    if (filter.designed && !work.designed) return false;
    if (filter.days !== null && generated - Date.parse(work.lastEventAt) > filter.days * DAY) return false;
    var query = filter.query.trim().toLowerCase();
    if (query === "") return true;
    return work.id.toLowerCase().indexOf(query) !== -1 || work.title.toLowerCase().indexOf(query) !== -1;
  }
`;

const STYLE = `
:root {
  color-scheme: light;
  --bg: #f6f7f9;
  --card: #ffffff;
  --lane: #eaecef;
  --text: #1d2228;
  --muted: #5b6470;
  --line: #d9dde3;
  --link: #1a4fa0;
  --fail: #a12222;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
/* 다이얼로그가 열려 있으면 뒤의 페이지가 스크롤되지 않는다. */
html.locked { overflow: hidden; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 14px/1.55 system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif;
  /* 한글 낱말 중간에서 줄을 꺾지 않는다. 한 줄에 들어가지 않는 긴 낱말만 꺾는다. */
  word-break: keep-all;
  overflow-wrap: break-word;
}
main { max-width: 1440px; margin: 0 auto; padding: 24px 16px 48px; }
/* 보드가 있으면 페이지를 화면 높이에 맞추고, 남은 높이를 보드에 준다. 카드가 늘어도 페이지는 길어지지 않는다. */
main.with-board { display: flex; flex-direction: column; height: 100vh; height: 100dvh; padding-bottom: 12px; }
main.with-board > * { flex: none; }
h1 { font-size: 22px; margin: 0 0 6px; }
h2 { font-size: 17px; margin: 0; overflow-wrap: anywhere; }
h3 { font-size: 13px; margin: 20px 0 6px; color: var(--muted); }
p { margin: 0; }
a { color: var(--link); }
.meta { color: var(--muted); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; list-style: none; padding: 0; margin: 10px 0 0; color: var(--muted); font-size: 12px; }
.legend li { display: flex; align-items: center; gap: 6px; }
.legend .seg { width: 18px; flex: none; }
.filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 12px; }
.search { display: flex; align-items: center; gap: 6px; flex: 0 1 280px; min-width: 0; }
.search label { flex: none; font-size: 13px; color: var(--muted); }
.search input { flex: 1 1 auto; min-width: 0; font: inherit; font-size: 13px; color: var(--text); background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; }
.search input:focus-visible { outline: 2px solid var(--link); outline-offset: 1px; }
.choices { display: flex; flex-wrap: wrap; gap: 6px; }
/* 켠 필터는 색을 채운다. 화면 낭독기는 aria-pressed로 상태를 읽는다. */
.button[aria-pressed="true"] { background: var(--link); border-color: var(--link); color: #ffffff; }
.filter-hint { margin-top: 6px; font-size: 12px; }
.result { margin-top: 6px; font-size: 13px; font-weight: 600; }
.result:empty { margin: 0; }
.board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(168px, 1fr); gap: 8px; margin-top: 14px; overflow-x: auto; padding-bottom: 6px; }
main.with-board > .board { flex: 1 1 0; min-height: 320px; grid-template-rows: minmax(0, 1fr); overflow-y: hidden; }
.column { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--lane); border-radius: 8px; }
.column-head { flex: none; display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 10px 12px 8px; }
.column-head h2 { font-size: 13px; }
/* 칸 머리는 그대로 두고 카드만 칸 안에서 스크롤한다. */
.column-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 8px 8px; }
.count { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.cards { display: grid; gap: 6px; }
.none { color: var(--muted); font-size: 12px; padding: 2px 4px 4px; }
/* 화면 낭독기용 글자(.sr)가 카드 안에 머물게 카드를 기준 위치로 둔다. 그러지 않으면 칸 밖의 글자가 페이지를 길게 만든다. */
.card { position: relative; display: block; background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; color: inherit; text-decoration: none; -webkit-user-drag: none; }
.card:hover { border-color: #9aa3ad; }
.card:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
.card.waiting { border-left: 4px solid var(--text); padding-left: 7px; }
.card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.card-id { font-weight: 600; font-size: 13px; overflow-wrap: anywhere; }
.card-title { margin-top: 2px; font-size: 13px; word-break: keep-all; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.card-progress { margin-top: 6px; font-size: 12px; color: var(--muted); }
.mini { display: flex; align-items: center; gap: 3px; list-style: none; padding: 0; margin: 4px 0 0; }
.seg { display: block; flex: 1 1 0; height: 6px; border-radius: 3px; border: 1px solid transparent; }
.g-completed { background: #2e7d46; }
.g-active { background: #1a4fa0; height: 10px; }
.g-reopened { background: #c06a00; height: 10px; }
.g-skipped { background: repeating-linear-gradient(135deg, #aeb5be 0 2px, #ffffff 2px 4px); border-color: #aeb5be; }
.g-pending { background: #ffffff; border-color: #aeb5be; }
.g-cancelled { background: #b42828; }
.facts { display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: 6px; font-size: 12px; color: var(--muted); }
.fail { color: var(--fail); font-weight: 600; }
.button { font: inherit; font-size: 13px; color: var(--text); background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 4px 12px; cursor: pointer; }
.button:hover:not(:disabled) { border-color: #9aa3ad; }
.button:disabled { color: #9aa3ad; cursor: default; }
.button:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
.more { display: block; width: 100%; margin-top: 6px; color: var(--link); font-size: 12px; }
.panel { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
/* 작업의 자세한 내용을 보여 주는 다이얼로그다. 화면 전체를 덮고 다이얼로그 안에서만 스크롤한다. */
.sheet { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: var(--bg); color: var(--text); overflow-y: auto; overscroll-behavior: contain; }
.sheet::backdrop { background: rgba(29, 34, 40, 0.4); }
.sheet-bar { position: sticky; top: 0; z-index: 1; background: var(--card); border-bottom: 1px solid var(--line); }
.sheet-head { max-width: 1100px; margin: 0 auto; padding: 10px 16px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sheet-content { max-width: 1100px; margin: 0 auto; padding: 16px 16px 48px; }
.close { margin-left: auto; }
.work-title { margin: 0 0 2px; font-size: 15px; overflow-wrap: anywhere; }
.pager { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
.place { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { font-weight: 600; color: var(--muted); white-space: nowrap; }
td { word-break: keep-all; overflow-wrap: break-word; }
td.time { white-space: nowrap; }
.flow { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; padding: 0; margin: 12px 0 0; }
.flow li { border: 1px solid var(--line); border-radius: 6px; padding: 6px 10px; min-width: 92px; }
.flow .name { display: block; font-weight: 600; }
.flow .state { font-size: 12px; }
.badge { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; border: 1px solid transparent; }
.s-completed { background: #e6f4ea; color: #1e6b34; }
.s-active, .s-open { background: #e3edfd; color: #1a4fa0; }
.s-reopened { background: #fff1d6; color: #8a5300; }
.s-skipped { background: #eef0f3; color: #5b6470; }
.s-pending { background: #ffffff; color: #5b6470; border-style: dashed; border-color: #b8bec7; }
.s-cancelled { background: #fde8e8; color: #a12222; }
.s-waiting { background: var(--text); color: #ffffff; }
.entry-text { white-space: pre-wrap; }
.problems summary { cursor: pointer; color: var(--link); }
.problems ol { margin: 6px 0 0; padding-left: 20px; }
.problems li { white-space: pre-wrap; margin-bottom: 6px; }
.links { margin: 0; padding-left: 20px; }
.empty { color: var(--muted); }
/* 좁거나 낮은 화면에서는 칸 안에서 스크롤하지 않는다. 칸 안의 스크롤과 페이지의 스크롤이 겹치지 않는다. */
@media (max-width: 600px), (max-height: 520px) {
  main.with-board { display: block; height: auto; padding-bottom: 32px; }
  main.with-board > .board { min-height: 0; grid-template-rows: none; overflow-y: visible; }
  .column-body { overflow-y: visible; }
}
@media (max-width: 600px) {
  main { padding: 16px 10px 32px; }
  /* 좁은 화면에서는 검색 칸이 한 줄을 다 쓰고, 단추는 다음 줄부터 감싼다. */
  .search { flex: 1 1 100%; }
  /* 좁은 화면에서는 칸을 위아래로 쌓는다. */
  .board { grid-auto-flow: row; grid-template-columns: minmax(0, 1fr); overflow-x: visible; }
  .sheet-head { padding: 8px 10px; }
  .sheet-content { padding: 12px 10px 32px; }
  /* 좁은 화면에서는 표의 줄마다 칸을 위아래로 쌓고, 칸 앞에 머리글을 붙인다. */
  table, tbody, tr, td { display: block; width: 100%; }
  thead { display: none; }
  tr { border-bottom: 1px solid var(--line); padding: 6px 0; }
  td { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 8px; border: 0; padding: 2px 0; overflow-wrap: anywhere; }
  td::before { content: attr(data-label); color: var(--muted); font-size: 12px; }
  td > .badge { justify-self: start; }
  td.time { white-space: normal; }
  .flow li { min-width: 0; flex: 1 1 40%; }
}
`;

const SCRIPT = `
(function () {
  "use strict";
${FILTER_SCRIPT}
  var data = JSON.parse(document.getElementById("b58-data").textContent);
  var app = document.getElementById("app");
  var SAFE_LINK = /^\\.\\.\\/\\.\\.\\/[A-Za-z0-9%._~\\/-]+$/;
  // 주소의 해시에서 작업 ID를 읽는다. 엔진의 작업 ID 규칙(WORK_ID)과 같은 모양만 받는다.
  var WORK_HASH = /^#work=([a-z0-9][a-z0-9-]{1,39})$/;
  // 끝남 칸과 그만둠 칸이 처음에 보여 주고, "더 보기"를 누를 때마다 더 보여 주는 카드 수다. 재지 않고 정한 값이다.
  var CARDS = 5;
  // 기록 표의 한 페이지에 보여 주는 줄 수다. 재지 않고 정한 값이다.
  var ROWS = 20;
  var ORDER = ["completed", "active", "reopened", "skipped", "pending", "cancelled"];
  // 기간 필터의 선택지다. 재지 않고 정한 값이다.
  var PERIODS = [{ days: null, label: "전체" }, { days: 7, label: "최근 7일" }, { days: 30, label: "최근 30일" }];
  var generated = Date.parse(data.generatedAt);
  // 지금 켠 필터다. 주소에 남기지 않고 이 페이지가 열려 있는 동안만 기억한다(D39).
  var filter = { query: "", waiting: false, failed: false, designed: false, days: null };
  // 보드의 칸마다 { node, show }다. 필터가 바뀌면 show로 칸을 다시 그린다.
  var lanes = [];
  // 필터 단추의 상태를 filter에 맞추는 함수들이다. 필터가 바뀔 때마다 refresh가 부른다.
  var controls = [];
  var byId = new Map();
  data.works.forEach(function (work) {
    byId.set(work.id, work);
  });
  // 보드에 그린 카드다. 다이얼로그를 닫으면 연 카드로 초점을 돌려준다.
  var cards = new Map();
  var sheet = null;
  var sheetBar = null;
  var closeButton = null;
  var current = null;
  var opener = null;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function append(parent, children) {
    children.forEach(function (child) {
      if (child) parent.appendChild(child);
    });
    return parent;
  }

  function button(className, text) {
    var node = el("button", "button " + className, text);
    node.type = "button";
    return node;
  }

  function badge(kind, label) {
    return el("span", "badge s-" + kind, label);
  }

  function two(value) {
    return (value < 10 ? "0" : "") + value;
  }

  function time(iso) {
    if (!iso) return "-";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return String(iso);
    return date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()) +
      " " + two(date.getHours()) + ":" + two(date.getMinutes());
  }

  // 카드에는 짧게 쓴다. 만든 시각과 같은 해이면 연도를 뺀다.
  function short(iso) {
    var text = time(iso);
    var year = new Date(data.generatedAt).getFullYear() + "-";
    return text.indexOf(year) === 0 ? text.slice(year.length) : text;
  }

  function span(ms) {
    var seconds = Math.round(ms / 1000);
    if (seconds < 60) return seconds + "초";
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + "분 " + (seconds % 60) + "초";
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + "시간 " + (minutes % 60) + "분";
    return Math.floor(hours / 24) + "일 " + (hours % 24) + "시간";
  }

  function duration(stage) {
    if (stage.durationMs === null) return "-";
    return span(stage.durationMs) + (stage.ongoing ? "째" : "");
  }

  function cell(content, className, label) {
    var td = el("td", className);
    td.setAttribute("data-label", label);
    if (typeof content === "string") td.textContent = content;
    else if (content) td.appendChild(content);
    return td;
  }

  // 칸이 { value, className }이면 칸에 클래스를 붙인다.
  function fillRows(body, headers, rows) {
    rows.forEach(function (row) {
      var line = el("tr");
      row.forEach(function (item, index) {
        if (item && item.value !== undefined) line.appendChild(cell(item.value, item.className, headers[index]));
        else line.appendChild(cell(item, null, headers[index]));
      });
      body.appendChild(line);
    });
  }

  function table(headers, rows) {
    var wrap = el("div", "scroll");
    var node = el("table");
    var head = el("tr");
    headers.forEach(function (header) {
      head.appendChild(el("th", null, header));
    });
    node.appendChild(append(el("thead"), [head]));
    var body = el("tbody");
    fillRows(body, headers, rows);
    node.appendChild(body);
    wrap.appendChild(node);
    return wrap;
  }

  function at(iso) {
    return { value: time(iso), className: "time" };
  }

  function link(item) {
    if (!SAFE_LINK.test(item.href)) return el("span", null, item.name);
    var anchor = el("a", null, item.name);
    anchor.setAttribute("href", item.href);
    return anchor;
  }

  function header() {
    var counts = data.counts;
    return append(el("header"), [
      el("h1", null, "B58 작업 현황"),
      el("p", "meta", "프로젝트 " + data.project + " · 만든 시각 " + time(data.generatedAt) + " · 엔진 " + data.engine),
      el("p", "meta", "작업 " + data.works.length + "개 · 열림 " + counts.open + " · 끝남 " + counts.completed + " · 그만둠 " + counts.cancelled),
      el("p", "meta", "만든 시각의 기록이에요. 새로 보려면 b58 dashboard를 다시 실행하세요.")
    ]);
  }

  // 카드의 작은 흐름에 나온 상태만 범례에 쓴다.
  function legend() {
    var labels = {};
    data.works.forEach(function (work) {
      work.stages.forEach(function (stage) {
        labels[stage.status] = stage.label;
      });
    });
    var list = el("ul", "legend");
    ORDER.forEach(function (status) {
      if (!Object.prototype.hasOwnProperty.call(labels, status)) return;
      list.appendChild(append(el("li"), [el("span", "seg g-" + status), el("span", null, labels[status])]));
    });
    return list;
  }

  // 단계마다 막대 하나다. 색과 높이와 무늬로 상태를 나누고, 글자는 화면 낭독기와 마우스를 올렸을 때 읽힌다.
  function mini(work) {
    var list = el("ol", "mini");
    work.stages.forEach(function (stage) {
      var item = el("li", "seg g-" + stage.status);
      item.setAttribute("title", stage.title + " " + stage.label);
      item.appendChild(el("span", "sr", stage.title + " " + stage.label));
      list.appendChild(item);
    });
    return list;
  }

  function stageOf(work) {
    for (var i = 0; i < work.stages.length; i += 1) {
      if (work.stages[i].id === work.stage) return work.stages[i];
    }
    return null;
  }

  // 작업 ID가 규칙에 맞을 때만 주소의 해시를 만든다.
  function hashOf(id) {
    var hash = "#work=" + id;
    return WORK_HASH.test(hash) ? hash : null;
  }

  function workInHash() {
    var match = WORK_HASH.exec(location.hash);
    return match ? match[1] : null;
  }

  // 카드는 자세한 내용으로 가는 링크다. 끌어서 옮기지 못하게 draggable을 끈다.
  function card(work) {
    var node = el("a", work.awaitingApproval || work.awaitingAnswer ? "card waiting" : "card");
    node.setAttribute("href", hashOf(work.id) || "#");
    node.setAttribute("draggable", "false");
    node.addEventListener("click", function (event) {
      // 새 탭이나 새 창으로 여는 누르기는 브라우저에 맡긴다. 새 탭은 주소의 해시를 읽어 다이얼로그를 연다.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(work, node, true);
    });
    cards.set(work.id, node);
    var stage = stageOf(work);
    var head = append(el("div", "card-head"), [el("span", "card-id", work.id)]);
    if (work.awaitingApproval) head.appendChild(badge("waiting", "승인 대기"));
    if (work.awaitingAnswer) head.appendChild(badge("waiting", "답 대기"));
    if (stage && stage.status === "reopened") head.appendChild(badge("reopened", stage.label));
    var facts = el("div", "facts");
    if (work.phase === "open") {
      facts.appendChild(el("span", null, "이 단계에서 " + span(Math.max(0, generated - Date.parse(work.enteredAt))) + "째"));
    } else {
      facts.appendChild(el("span", null, (work.phase === "cancelled" ? "그만둠 " : "끝 ") + short(work.endedAt)));
    }
    if (stage && stage.failedReports > 0) facts.appendChild(el("span", "fail", "실패한 보고 " + stage.failedReports));
    return append(node, [head, el("p", "card-title", work.title), el("p", "card-progress", work.progress), mini(work), facts]);
  }

  // 단계 칸은 열린 작업을 모두 보여 준다. 끝남 칸과 그만둠 칸은 최근 카드부터 CARDS개씩 보여 준다.
  // 필터가 켜져 있으면 거른 카드만 보여 주고, 칸 머리에 "거른 수 / 전체 수"를 쓴다.
  function column(item) {
    var all = [];
    item.works.forEach(function (id) {
      if (byId.has(id)) all.push(byId.get(id));
    });
    var works = all;
    var list = el("div", "cards");
    var count = el("span", "count");
    var more = button("more", null);
    var body = append(el("div", "column-body"), [list, more]);
    var step = 0;
    var shown = 0;
    function grow() {
      var first = null;
      works.slice(shown, shown + step).forEach(function (work) {
        var node = card(work);
        if (!first) first = node;
        list.appendChild(node);
      });
      shown = Math.min(works.length, shown + step);
      more.textContent = "더 보기 (" + (works.length - shown) + "개 남음)";
      more.hidden = shown >= works.length;
      return first;
    }
    more.addEventListener("click", function () {
      var first = grow();
      // 남은 카드가 없어 단추가 사라지면 새로 보인 첫 카드로 초점을 옮긴다.
      if (more.hidden && first) first.focus();
    });
    // 필터를 바꿀 때마다 칸을 처음부터 다시 그린다. 펼친 카드 수도 처음으로 돌아간다.
    function show() {
      works = all.filter(function (work) {
        return matches(work, filter, generated);
      });
      list.textContent = "";
      shown = 0;
      step = item.kind === "stage" ? works.length : CARDS;
      if (works.length === 0) list.appendChild(el("p", "none", "없음"));
      count.textContent = filtering(filter) ? works.length + " / " + all.length + "개" : all.length + "개";
      grow();
    }
    var node = append(el("section", "column"), [
      append(el("div", "column-head"), [el("h2", null, item.title), count]),
      body
    ]);
    return { node: node, show: show };
  }

  function board() {
    var node = el("div", "board");
    node.id = "board";
    data.columns.forEach(function (item) {
      var lane = column(item);
      lanes.push(lane);
      node.appendChild(lane.node);
    });
    return node;
  }

  // 켠 필터를 aria-pressed로 알리는 단추다. 누를 때마다 켜고 끈다.
  function toggle(label, key) {
    var node = button("toggle", label);
    node.addEventListener("click", function () {
      filter[key] = !filter[key];
      refresh();
    });
    controls.push(function () {
      node.setAttribute("aria-pressed", filter[key] ? "true" : "false");
    });
    return node;
  }

  // 검색 칸, 빠른 필터, 기간, 초기화 단추를 담은 줄과 그 아래의 설명이다.
  function filters() {
    var input = el("input");
    input.type = "search";
    input.id = "filter-query";
    input.setAttribute("autocomplete", "off");
    input.setAttribute("spellcheck", "false");
    input.setAttribute("placeholder", "작업 ID나 제목");
    input.addEventListener("input", function () {
      filter.query = input.value;
      refresh();
    });
    var label = el("label", null, "검색");
    label.htmlFor = "filter-query";
    var period = el("div", "choices");
    period.setAttribute("role", "group");
    period.setAttribute("aria-label", "기간");
    PERIODS.forEach(function (item) {
      var node = button("period", item.label);
      node.addEventListener("click", function () {
        filter.days = item.days;
        refresh();
      });
      controls.push(function () {
        node.setAttribute("aria-pressed", filter.days === item.days ? "true" : "false");
      });
      period.appendChild(node);
    });
    var reset = button("reset", "초기화");
    reset.addEventListener("click", function () {
      filter = { query: "", waiting: false, failed: false, designed: false, days: null };
      input.value = "";
      refresh();
      // 초기화 단추가 꺼지므로 초점을 검색 칸으로 옮긴다.
      input.focus();
    });
    controls.push(function () {
      reset.disabled = !filtering(filter);
    });
    var row = append(el("div", "filters"), [
      append(el("div", "search"), [label, input]),
      append(el("div", "choices"), [
        toggle("승인 대기", "waiting"),
        toggle("실패 있음", "failed"),
        toggle("설계 거침", "designed")
      ]),
      period,
      reset
    ]);
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "필터");
    row.setAttribute("aria-describedby", "filter-hint");
    var hint = el("p", "meta filter-hint", "실패 있음은 모든 단계의 보고를 봐요. 최근 7일은 만든 시각 전 7일 안에 마지막 기록이 있는 작업이에요.");
    hint.id = "filter-hint";
    return [row, hint];
  }

  // 필터를 바꾸면 단추의 상태, 칸, 거른 결과의 수를 다시 맞춘다. 거른 결과의 줄은 aria-live라서 화면 낭독기가 읽는다.
  var result = el("p", "result");
  result.setAttribute("aria-live", "polite");
  function refresh() {
    controls.forEach(function (update) {
      update();
    });
    cards.clear();
    lanes.forEach(function (lane) {
      lane.show();
    });
    if (!filtering(filter)) {
      result.textContent = "";
      return;
    }
    var found = data.works.filter(function (work) {
      return matches(work, filter, generated);
    }).length;
    result.textContent = found === 0 ? "조건에 맞는 작업이 없어요." : "조건에 맞는 작업이 " + found + "개예요.";
  }

  function flow(work) {
    var list = el("ol", "flow");
    work.stages.forEach(function (stage) {
      list.appendChild(append(el("li", "s-" + stage.status), [
        el("span", "name", stage.title),
        el("span", "state", stage.label + " · " + duration(stage))
      ]));
    });
    return list;
  }

  function stages(work) {
    return table(["단계", "상태", "걸린 시간", "실패한 보고", "실패한 검사"], work.stages.map(function (stage) {
      return [
        stage.title,
        badge(stage.status, stage.label),
        { value: duration(stage), className: "time" },
        String(stage.failedReports),
        stage.failedChecks.length > 0 ? stage.failedChecks.join(", ") : "-"
      ];
    }));
  }

  function detail(entry) {
    var box = el("div");
    if (entry.text) box.appendChild(el("div", "entry-text", entry.text));
    if (entry.problems.length > 0) {
      var list = el("ol");
      entry.problems.forEach(function (problem) {
        list.appendChild(el("li", null, problem));
      });
      box.appendChild(append(el("details", "problems"), [el("summary", null, "문제 " + entry.problems.length + "개"), list]));
    }
    return box;
  }

  // 기록 표는 ROWS줄씩 나눠 보여 준다. 줄이 ROWS개 이하면 페이지 단추를 두지 않는다.
  function entries(work) {
    var section = append(el("section"), [el("h3", null, "기록")]);
    var total = work.entries.length;
    if (total === 0) {
      section.appendChild(el("p", "empty", "승인, 건너뜀, 다시 열림, 검증 판정, 판단, 그만둠 기록이 없어요."));
      return section;
    }
    var headers = ["시각", "단계", "일", "내용"];
    function rowsOf(page) {
      return work.entries.slice(page * ROWS, page * ROWS + ROWS).map(function (entry) {
        return [at(entry.at), entry.stage, entry.label, detail(entry)];
      });
    }
    var wrap = table(headers, rowsOf(0));
    section.appendChild(wrap);
    if (total <= ROWS) return section;
    var body = wrap.querySelector("tbody");
    var last = Math.ceil(total / ROWS) - 1;
    var page = 0;
    var prev = button("prev", "이전");
    var next = button("next", "다음");
    var place = el("span", "place");
    place.setAttribute("aria-live", "polite");
    function show(target) {
      page = target;
      body.textContent = "";
      fillRows(body, headers, rowsOf(page));
      place.textContent = (page * ROWS + 1) + "–" + Math.min(total, page * ROWS + ROWS) + " / " + total;
      prev.disabled = page === 0;
      next.disabled = page === last;
      // 표의 위쪽이 머리 줄 뒤로 숨었으면 표의 처음이 보이게 다이얼로그를 스크롤한다.
      var top = section.getBoundingClientRect().top;
      var bottom = sheetBar.getBoundingClientRect().bottom;
      if (top < bottom) sheet.scrollTop += top - bottom - 8;
    }
    prev.addEventListener("click", function () {
      show(page - 1);
      if (prev.disabled) next.focus();
    });
    next.addEventListener("click", function () {
      show(page + 1);
      if (next.disabled) prev.focus();
    });
    section.appendChild(append(el("div", "pager"), [prev, place, next]));
    show(0);
    return section;
  }

  function links(work) {
    if (work.documents.length === 0 && work.maps.length === 0) return el("p", "empty", "작업 문서와 기능 지도가 없어요.");
    var list = el("ul", "links");
    work.documents.forEach(function (item) {
      list.appendChild(append(el("li"), [document.createTextNode("작업 문서 "), link(item)]));
    });
    work.maps.forEach(function (item) {
      list.appendChild(append(el("li"), [document.createTextNode("기능 지도 "), link(item)]));
    });
    return list;
  }

  // 다이얼로그 하나를 만들어 두고, 열 때마다 그 작업의 내용으로 채운다.
  function makeSheet() {
    var node = el("dialog", "sheet");
    node.setAttribute("aria-labelledby", "sheet-id sheet-title");
    closeButton = button("close", "닫기");
    closeButton.addEventListener("click", function () {
      node.close();
    });
    // 닫기 단추, Esc, 뒤로 가기가 모두 close 이벤트로 온다.
    node.addEventListener("close", closed);
    return node;
  }

  function fill(work) {
    sheet.textContent = "";
    var id = el("h2", null, work.id);
    id.id = "sheet-id";
    var head = append(el("div", "sheet-head"), [id, badge(work.phase, work.phaseLabel)]);
    if (work.awaitingApproval) head.appendChild(badge("waiting", "승인 대기"));
    if (work.awaitingAnswer) head.appendChild(badge("waiting", "답 대기"));
    head.appendChild(closeButton);
    sheetBar = append(el("div", "sheet-bar"), [head]);
    var title = el("p", "work-title", work.title);
    title.id = "sheet-title";
    var ended = work.phase === "cancelled" ? " · 그만둔 시각 " : " · 끝 ";
    sheet.appendChild(sheetBar);
    sheet.appendChild(append(el("div", "sheet-content"), [
      title,
      el("p", "meta", "진행 " + work.progress + " · 시작 " + time(work.startedAt) + ended + time(work.endedAt) + " · 시작한 엔진 " + work.engine),
      flow(work),
      el("h3", null, "단계"),
      stages(work),
      entries(work),
      el("h3", null, "문서"),
      links(work)
    ]));
  }

  // push가 참이면 기록에 주소를 하나 더한다. 그러면 브라우저의 뒤로 가기로 다이얼로그가 닫힌다.
  function open(work, from, push) {
    var hash = hashOf(work.id);
    if (push && hash) {
      try {
        history.pushState({ b58: work.id }, "", hash);
      } catch (error) {
        // 주소를 바꾸지 못해도 다이얼로그는 연다.
      }
    }
    current = work.id;
    opener = from;
    fill(work);
    if (sheet.open) {
      closeButton.focus();
    } else {
      document.documentElement.classList.add("locked");
      sheet.showModal();
    }
    sheet.scrollTop = 0;
  }

  function clearHash() {
    try {
      history.replaceState(null, "", location.href.split("#")[0]);
    } catch (error) {
      location.hash = "";
    }
  }

  // 닫으면 주소의 해시를 지우고 연 카드로 초점을 돌려준다.
  // 카드를 눌러 더한 주소면 뒤로 가서 지운다. 주소로 연 다이얼로그는 지금 주소에서 해시만 지운다.
  function closed() {
    document.documentElement.classList.remove("locked");
    var id = current;
    current = null;
    var hashed = workInHash();
    if (hashed !== null) {
      if (history.state && history.state.b58 === hashed) history.back();
      else clearHash();
    }
    var back = opener || cards.get(id) || null;
    opener = null;
    if (back && back.isConnected) back.focus();
  }

  // 주소의 해시가 있는 작업을 가리키면 다이얼로그를 열고, 아니면 닫는다.
  function sync() {
    var id = workInHash();
    var work = id === null ? undefined : byId.get(id);
    if (work) {
      if (current !== work.id) open(work, cards.get(work.id) || null, false);
      return;
    }
    if (sheet.open) sheet.close();
  }

  document.title = "B58 작업 현황 - " + data.project;
  app.textContent = "";
  app.appendChild(header());
  if (data.works.length === 0) {
    app.appendChild(el("p", "panel empty", "아직 작업이 없어요. Claude Code에서 /b58과 할 일을 입력하면 작업이 시작돼요."));
    return;
  }
  app.className = "with-board";
  app.appendChild(el("p", "meta", "보기 전용 보드예요. 카드는 엔진의 검사를 통과해야 다음 칸으로 넘어가요. 카드를 누르면 단계, 기록, 문서를 볼 수 있어요."));
  app.appendChild(legend());
  filters().forEach(function (node) {
    app.appendChild(node);
  });
  app.appendChild(result);
  app.appendChild(board());
  refresh();
  sheet = makeSheet();
  app.appendChild(sheet);
  window.addEventListener("hashchange", sync);
  window.addEventListener("popstate", sync);
  sync();
})();
`;

// <script> 안에서 </script>와 <!--가 생기지 않게 <를 <로 바꾼다. JSON.parse가 원래 글자로 되돌린다.
export function embedJson(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function sha256(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("base64");
}

// 콘텐츠 보안 정책은 이 파일의 스크립트 하나만 실행하게 한다. 다른 주소에서 아무것도 불러오지 못한다.
export function renderDashboard(data: DashboardData): string {
  const policy = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `script-src 'sha256-${sha256(SCRIPT)}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>B58 작업 현황</title>
<style>${STYLE}</style>
</head>
<body>
<main id="app"><p>화면을 그리려면 JavaScript가 필요해요.</p></main>
<script type="application/json" id="b58-data">${embedJson(data)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
