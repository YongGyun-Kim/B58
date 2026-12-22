// 타이머의 상태 계산. 화면과 저장소를 다루지 않는다.
(function (root) {
  const DEFAULT_DURATIONS = { focus: 25, short: 5, long: 15 };
  const MIN_MINUTES = 1;
  const MAX_MINUTES = 180;
  const LONG_BREAK_EVERY = 4;

  function dateKey(time) {
    const date = new Date(time);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  }

  function isValidMinutes(value) {
    return (
      Number.isInteger(value) && value >= MIN_MINUTES && value <= MAX_MINUTES
    );
  }

  function toIdle(state, phase) {
    return {
      ...state,
      phase,
      status: "idle",
      remainingMs: state.durations[phase] * 60000,
      endAt: null,
    };
  }

  // 저장된 값이 없거나 잘못됐으면 기본값을 쓴다.
  function create(saved) {
    const durations = { ...DEFAULT_DURATIONS };
    for (const phase of Object.keys(durations)) {
      const value = saved?.durations?.[phase];
      if (isValidMinutes(value)) durations[phase] = value;
    }
    const count = Number.isInteger(saved?.count) ? saved.count : 0;
    const countDate = saved?.countDate ?? null;
    return toIdle({ durations, count, countDate }, "focus");
  }

  function todayCount(state, now) {
    return state.countDate === dateKey(now) ? state.count : 0;
  }

  function start(state, now) {
    if (state.status === "running") return state;
    return { ...state, status: "running", endAt: now + state.remainingMs };
  }

  function pause(state, now) {
    if (state.status !== "running") return state;
    return {
      ...state,
      status: "paused",
      remainingMs: state.endAt - now,
      endAt: null,
    };
  }

  function reset(state) {
    return toIdle(state, state.phase);
  }

  // 현재 시각을 반영한다. 구간이 끝났으면 다음 구간을 대기 상태로 만든다.
  function update(state, now) {
    if (state.status !== "running") return state;
    if (now < state.endAt) {
      return { ...state, remainingMs: state.endAt - now };
    }
    if (state.phase !== "focus") return toIdle(state, "focus");

    // 화면 갱신이 늦어도 횟수는 구간이 끝난 날짜에 센다.
    const count = todayCount(state, state.endAt) + 1;
    const next = count % LONG_BREAK_EVERY === 0 ? "long" : "short";
    return toIdle({ ...state, count, countDate: dateKey(state.endAt) }, next);
  }

  function setDuration(state, phase, input) {
    const text = String(input).trim();
    const minutes = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!isValidMinutes(minutes)) return state;
    const changed = {
      ...state,
      durations: { ...state.durations, [phase]: minutes },
    };
    const appliesNow = state.phase === phase && state.status === "idle";
    return appliesNow ? toIdle(changed, phase) : changed;
  }

  function format(ms) {
    const seconds = Math.ceil(ms / 1000);
    const pad = (value) => String(value).padStart(2, "0");
    return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
  }

  const api = {
    create,
    start,
    pause,
    reset,
    update,
    setDuration,
    todayCount,
    format,
  };
  if (typeof module !== "undefined") module.exports = api;
  else root.Timer = api;
})(globalThis);
