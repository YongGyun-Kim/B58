import type { DashboardData } from "./dashboard.ts";

// 대시보드 HTML의 틀이다. 외부 파일, 외부 스크립트, 외부 글꼴을 불러오지 않는다. 한 파일로 오프라인에서 열린다.
// 기록의 글은 <script type="application/json">에 넣고, 화면에는 textContent로만 넣는다. innerHTML에 기록의 글을 넣지 않는다.
// 아래 스크립트는 브라우저가 실행하는 코드다. 템플릿 리터럴의 치환과 백틱을 쓰지 않는다.
// 화면은 칸반 보드다. 보기 전용이라서 카드를 끌어 옮기지 못한다. 단계는 엔진의 검사로만 넘어간다(D37).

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
.board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(168px, 1fr); gap: 8px; align-items: start; margin-top: 14px; overflow-x: auto; padding-bottom: 6px; }
.column { background: var(--lane); border-radius: 8px; padding: 8px; min-width: 0; }
.column-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 2px 4px 8px; }
.column-head h2 { font-size: 13px; }
.count { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.cards { display: grid; gap: 6px; }
.none { color: var(--muted); font-size: 12px; padding: 2px 4px 4px; }
.card { display: block; background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; color: inherit; text-decoration: none; -webkit-user-drag: none; }
.card:hover { border-color: #9aa3ad; }
.card:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; }
.card.waiting { border-left: 4px solid var(--text); padding-left: 7px; }
.card[aria-current="true"] { border-color: var(--link); box-shadow: 0 0 0 1px var(--link); }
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
.more > summary { font-size: 12px; color: var(--link); cursor: pointer; padding: 2px 4px; }
.more[open] > summary { margin-bottom: 6px; }
.detail { margin-top: 20px; }
.panel { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 16px; }
.panel-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.close { margin-left: auto; }
.work-title { margin: 4px 0 2px; font-size: 15px; overflow-wrap: anywhere; }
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
.problems summary { cursor: pointer; color: var(--link); }
.problems ol { margin: 6px 0 0; padding-left: 20px; }
.problems li { white-space: pre-wrap; margin-bottom: 6px; }
.links { margin: 0; padding-left: 20px; }
.empty { color: var(--muted); }
@media (max-width: 600px) {
  main { padding: 16px 10px 32px; }
  /* 좁은 화면에서는 칸을 위아래로 쌓는다. */
  .board { grid-auto-flow: row; grid-template-columns: minmax(0, 1fr); overflow-x: visible; }
  .panel { padding: 12px; }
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
  var data = JSON.parse(document.getElementById("b58-data").textContent);
  var app = document.getElementById("app");
  var SAFE_LINK = /^\\.\\.\\/\\.\\.\\/[A-Za-z0-9%._~\\/-]+$/;
  // 끝남 칸과 그만둠 칸은 최근 카드 몇 개만 펼치고 나머지는 접어 둔다.
  var SHOWN = 5;
  var ORDER = ["completed", "active", "reopened", "skipped", "pending", "cancelled"];
  var generated = Date.parse(data.generatedAt);
  var byId = new Map();
  data.works.forEach(function (work) {
    byId.set(work.id, work);
  });
  var panels = [];
  var hint = null;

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
  function table(headers, rows) {
    var wrap = el("div", "scroll");
    var node = el("table");
    var head = el("tr");
    headers.forEach(function (header) {
      head.appendChild(el("th", null, header));
    });
    node.appendChild(append(el("thead"), [head]));
    var body = el("tbody");
    rows.forEach(function (row) {
      var line = el("tr");
      row.forEach(function (item, index) {
        if (item && item.value !== undefined) line.appendChild(cell(item.value, item.className, headers[index]));
        else line.appendChild(cell(item, null, headers[index]));
      });
      body.appendChild(line);
    });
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

  // 카드는 자세한 내용으로 가는 링크다. 끌어서 옮기지 못하게 draggable을 끈다.
  function card(work) {
    var node = el("a", work.awaitingApproval ? "card waiting" : "card");
    node.setAttribute("href", "#" + work.anchor);
    node.setAttribute("draggable", "false");
    node.setAttribute("data-anchor", work.anchor);
    var stage = stageOf(work);
    var head = append(el("div", "card-head"), [el("span", "card-id", work.id)]);
    if (work.awaitingApproval) head.appendChild(badge("waiting", "승인 대기"));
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

  function column(item) {
    var works = [];
    item.works.forEach(function (id) {
      if (byId.has(id)) works.push(byId.get(id));
    });
    var list = el("div", "cards");
    if (works.length === 0) list.appendChild(el("p", "none", "없음"));
    var limit = item.kind === "stage" ? works.length : SHOWN;
    works.slice(0, limit).forEach(function (work) {
      list.appendChild(card(work));
    });
    var rest = works.slice(limit);
    if (rest.length > 0) {
      var folded = el("div", "cards");
      rest.forEach(function (work) {
        folded.appendChild(card(work));
      });
      list.appendChild(append(el("details", "more"), [el("summary", null, "이전 " + rest.length + "개 더 보기"), folded]));
    }
    return append(el("section", "column"), [
      append(el("div", "column-head"), [el("h2", null, item.title), el("span", "count", works.length + "개")]),
      list
    ]);
  }

  function board() {
    var node = el("div", "board");
    node.id = "board";
    data.columns.forEach(function (item) {
      node.appendChild(column(item));
    });
    return node;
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
    if (entry.text) box.appendChild(el("div", null, entry.text));
    if (entry.problems.length > 0) {
      var list = el("ol");
      entry.problems.forEach(function (problem) {
        list.appendChild(el("li", null, problem));
      });
      box.appendChild(append(el("details", "problems"), [el("summary", null, "문제 " + entry.problems.length + "개"), list]));
    }
    return box;
  }

  function entries(work) {
    if (work.entries.length === 0) return el("p", "empty", "승인, 건너뜀, 다시 열림, 검증 판정, 그만둠 기록이 없어요.");
    return table(["시각", "단계", "일", "내용"], work.entries.map(function (entry) {
      return [at(entry.at), entry.stage, entry.label, detail(entry)];
    }));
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

  // 작업 하나의 자세한 내용이다. 주소의 #work-N이 이 작업을 가리킬 때만 보인다.
  function panel(work) {
    var section = el("section", "panel");
    section.id = work.anchor;
    section.hidden = true;
    var ended = work.phase === "cancelled" ? " · 그만둔 시각 " : " · 끝 ";
    var close = el("a", "close", "닫기");
    close.setAttribute("href", "#board");
    var head = append(el("div", "panel-head"), [el("h2", null, work.id), badge(work.phase, work.phaseLabel)]);
    if (work.awaitingApproval) head.appendChild(badge("waiting", "승인 대기"));
    head.appendChild(close);
    return append(section, [
      head,
      el("p", "work-title", work.title),
      el("p", "meta", "진행 " + work.progress + " · 시작 " + time(work.startedAt) + ended + time(work.endedAt) + " · 시작한 엔진 " + work.engine),
      flow(work),
      el("h3", null, "단계"),
      stages(work),
      el("h3", null, "기록"),
      entries(work),
      el("h3", null, "문서"),
      links(work)
    ]);
  }

  // 주소의 # 뒤가 가리키는 작업의 자세한 내용을 보여 주고, 그 작업의 카드를 표시한다.
  function select(scroll) {
    var anchor = location.hash.slice(1);
    var chosen = null;
    panels.forEach(function (node) {
      node.hidden = node.id !== anchor;
      if (!node.hidden) chosen = node;
    });
    hint.hidden = chosen !== null;
    Array.prototype.forEach.call(app.querySelectorAll(".card"), function (node) {
      if (node.getAttribute("data-anchor") !== anchor) {
        node.removeAttribute("aria-current");
        return;
      }
      node.setAttribute("aria-current", "true");
      var folded = node.closest("details");
      if (folded) folded.open = true;
    });
    if (chosen && scroll) chosen.scrollIntoView({ block: "start" });
  }

  document.title = "B58 작업 현황 - " + data.project;
  app.textContent = "";
  app.appendChild(header());
  if (data.works.length === 0) {
    app.appendChild(el("p", "panel empty", "아직 작업이 없어요. Claude Code에서 /b58과 할 일을 입력하면 작업이 시작돼요."));
    return;
  }
  app.appendChild(el("p", "meta", "보기 전용 보드예요. 카드는 엔진의 검사를 통과해야 다음 칸으로 넘어가요."));
  app.appendChild(legend());
  app.appendChild(board());
  var area = el("div", "detail");
  hint = el("p", "panel empty", "카드를 누르면 여기에 단계, 기록, 문서가 보여요.");
  area.appendChild(hint);
  data.works.forEach(function (work) {
    var node = panel(work);
    panels.push(node);
    area.appendChild(node);
  });
  app.appendChild(area);
  window.addEventListener("hashchange", function () {
    select(true);
  });
  select(location.hash.length > 1);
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
