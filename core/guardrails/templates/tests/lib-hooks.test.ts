import { browser } from "./setup-dom.ts";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useDocumentTitle } from "../lib-hooks/useDocumentTitle.ts";
import { useElementSize } from "../lib-hooks/useElementSize.ts";
import { useEventListener } from "../lib-hooks/useEventListener.ts";
import { useInterval } from "../lib-hooks/useInterval.ts";
import { useMediaQuery } from "../lib-hooks/useMediaQuery.ts";
import { useOnlineStatus } from "../lib-hooks/useOnlineStatus.ts";

const renderHook = <P, T>(hook: (props: P) => T, initialProps: P, render?: (value: T) => ReactNode) => {
  let current!: T;
  const Probe = (props: P) => {
    current = hook(props);
    return render ? render(current) : null;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe as (p: object) => ReactNode, initialProps as object)));
  return {
    get current() {
      return current;
    },
    rerender: (props: P) => act(() => root.render(createElement(Probe as (p: object) => ReactNode, props as object))),
    unmount: () => act(() => root.unmount()),
  };
};

describe("useOnlineStatus", () => {
  it("브라우저가 오프라인으로 바뀌면 false를 돌려준다", () => {
    browser.online = true;
    const view = renderHook(() => useOnlineStatus(), {});
    assert.equal(view.current, true);
    act(() => {
      browser.online = false;
      window.dispatchEvent(new Event("offline"));
    });
    assert.equal(view.current, false);
    view.unmount();
    browser.online = true;
  });
});

describe("useMediaQuery", () => {
  it("미디어 쿼리 결과가 바뀌면 다시 렌더링한다", () => {
    const query = "(min-width: 768px)";
    const view = renderHook(() => useMediaQuery(query), {});
    assert.equal(view.current, false);
    const entry = browser.media.get(query);
    assert.ok(entry);
    act(() => {
      entry.matches = true;
      for (const listener of entry.listeners) listener();
    });
    assert.equal(view.current, true);
    view.unmount();
    assert.equal(entry.listeners.size, 0);
  });
});

describe("useEventListener", () => {
  it("다시 구독하지 않고 최신 핸들러를 부르며, 언마운트하면 해제한다", () => {
    const calls: string[] = [];
    const view = renderHook(
      ({ label }: { label: string }) => useEventListener("keydown", () => calls.push(label)),
      { label: "첫 핸들러" },
    );
    act(() => window.dispatchEvent(new KeyboardEvent("keydown")));
    view.rerender({ label: "새 핸들러" });
    act(() => window.dispatchEvent(new KeyboardEvent("keydown")));
    view.unmount();
    window.dispatchEvent(new KeyboardEvent("keydown"));
    assert.deepEqual(calls, ["첫 핸들러", "새 핸들러"]);
  });
});

describe("useInterval", () => {
  it("지연 시간마다 최신 콜백을 부르고, null이면 멈춘다", () => {
    mock.timers.enable({ apis: ["setInterval"] });
    try {
      let count = 0;
      const view = renderHook(({ delay }: { delay: number | null }) => useInterval(() => (count += 1), delay), { delay: 1000 as number | null });
      act(() => mock.timers.tick(3000));
      assert.equal(count, 3);
      view.rerender({ delay: null });
      act(() => mock.timers.tick(3000));
      assert.equal(count, 3);
      view.unmount();
    } finally {
      mock.timers.reset();
    }
  });
});

describe("useDocumentTitle", () => {
  it("제목을 바꾸고 언마운트하면 원래 제목으로 돌린다", () => {
    document.title = "시작";
    const view = renderHook(({ title }: { title: string }) => useDocumentTitle(title), { title: "설정" });
    assert.equal(document.title, "설정");
    view.rerender({ title: "알림" });
    assert.equal(document.title, "알림");
    view.unmount();
    assert.equal(document.title, "시작");
  });
});

describe("useElementSize", () => {
  it("ref가 붙은 요소의 크기를 재고, 크기가 바뀌면 갱신한다", () => {
    let box = { width: 120, height: 40 };
    const view = renderHook(
      () => useElementSize<HTMLDivElement>(),
      {},
      ([ref]) =>
        createElement("div", {
          ref: (node: HTMLDivElement | null) => {
            if (node) node.getBoundingClientRect = () => ({ ...box, x: 0, y: 0, top: 0, left: 0, right: box.width, bottom: box.height, toJSON: () => box });
            ref(node);
          },
        }),
    );
    assert.deepEqual(view.current[1], { width: 120, height: 40 });
    act(() => {
      box = { width: 300, height: 80 };
      for (const notify of browser.resizeObservers) notify();
    });
    assert.deepEqual(view.current[1], { width: 300, height: 80 });
    view.unmount();
    assert.equal(browser.resizeObservers.size, 0);
  });
});
