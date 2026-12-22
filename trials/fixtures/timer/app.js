// 화면, 저장소, 알림음을 타이머 상태에 연결한다.
(function (root) {
  const Timer =
    typeof module !== "undefined" ? require("./timer.js") : root.Timer;
  const STORAGE_KEY = "pomodoro";
  const PHASE_NAMES = { focus: "집중", short: "짧은 휴식", long: "긴 휴식" };

  function load(storage) {
    try {
      return JSON.parse(storage.getItem(STORAGE_KEY));
    } catch {
      return null;
    }
  }

  function mountApp({ elements, storage, sound, now }) {
    let state = Timer.create(load(storage));

    function save() {
      const { durations, count, countDate } = state;
      storage.setItem(
        STORAGE_KEY,
        JSON.stringify({ durations, count, countDate }),
      );
    }

    function render() {
      elements.phase.textContent = PHASE_NAMES[state.phase];
      elements.time.textContent = Timer.format(state.remainingMs);
      elements.count.textContent = String(Timer.todayCount(state, now()));
    }

    function refresh() {
      const count = state.count;
      const countDate = state.countDate;
      state = Timer.update(state, now());
      if (state.count !== count || state.countDate !== countDate) save();
      render();
    }

    function showDurations() {
      for (const phase of Object.keys(PHASE_NAMES)) {
        elements[phase].value = String(state.durations[phase]);
      }
    }

    elements.start.addEventListener("click", () => {
      refresh();
      if (state.status === "running") return;
      state = Timer.start(state, now());
      sound.schedule(state.remainingMs);
      render();
    });

    // 끝난 구간의 알림음은 취소하지 않고, 진행 중인 구간의 예약만 취소한다.
    function stopWith(action) {
      refresh();
      if (state.status === "running") sound.cancel();
      state = action(state, now());
      render();
    }

    elements.pause.addEventListener("click", () => stopWith(Timer.pause));
    elements.reset.addEventListener("click", () => stopWith(Timer.reset));

    for (const phase of Object.keys(PHASE_NAMES)) {
      elements[phase].addEventListener("change", () => {
        refresh();
        state = Timer.setDuration(state, phase, elements[phase].value);
        save();
        showDurations();
        render();
      });
    }

    showDurations();
    render();
    return { refresh };
  }

  if (typeof module !== "undefined") {
    module.exports = { mountApp };
    return;
  }

  const ids = [
    "phase",
    "time",
    "count",
    "start",
    "pause",
    "reset",
    "focus",
    "short",
    "long",
  ];
  const app = mountApp({
    elements: Object.fromEntries(
      ids.map((id) => [id, document.getElementById(id)]),
    ),
    storage: localStorage,
    sound: root.createSound(root.AudioContext),
    now: Date.now,
  });
  setInterval(app.refresh, 250);
})(globalThis);
