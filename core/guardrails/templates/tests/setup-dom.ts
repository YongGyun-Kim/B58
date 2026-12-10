import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><head><title>시작</title></head><body></body></html>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});

export const browser = {
  online: true,
  media: new Map<string, { matches: boolean; listeners: Set<() => void> }>(),
  resizeObservers: new Set<() => void>(),
};

Object.defineProperty(dom.window.navigator, "onLine", { configurable: true, get: () => browser.online });

const matchMedia = (query: string) => {
  const entry = browser.media.get(query) ?? { matches: false, listeners: new Set<() => void>() };
  browser.media.set(query, entry);
  return {
    get matches() {
      return entry.matches;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => entry.listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => entry.listeners.delete(listener),
  };
};

class FakeResizeObserver {
  callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
  }
  observe() {
    browser.resizeObservers.add(this.callback);
  }
  disconnect() {
    browser.resizeObservers.delete(this.callback);
  }
}

const globals: Record<string, unknown> = {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Event: dom.window.Event,
  KeyboardEvent: dom.window.KeyboardEvent,
  ResizeObserver: FakeResizeObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(globals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
Object.defineProperty(dom.window, "matchMedia", { configurable: true, value: matchMedia });
Object.defineProperty(dom.window, "ResizeObserver", { configurable: true, value: FakeResizeObserver });
