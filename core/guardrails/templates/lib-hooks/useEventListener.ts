import { useEffect, useLayoutEffect, useRef } from "react";

type ListenerTarget = Window | Document | HTMLElement;

export function useEventListener<K extends keyof WindowEventMap>(
  type: K,
  handler: (event: WindowEventMap[K]) => void,
  target?: Window | null,
  options?: AddEventListenerOptions,
): void;
export function useEventListener<K extends keyof DocumentEventMap>(
  type: K,
  handler: (event: DocumentEventMap[K]) => void,
  target: Document | null,
  options?: AddEventListenerOptions,
): void;
export function useEventListener<K extends keyof HTMLElementEventMap>(
  type: K,
  handler: (event: HTMLElementEventMap[K]) => void,
  target: HTMLElement | null,
  options?: AddEventListenerOptions,
): void;
export function useEventListener(
  type: string,
  handler: (event: Event) => void,
  target?: ListenerTarget | null,
  options?: AddEventListenerOptions,
): void {
  const latestHandler = useRef(handler);
  useLayoutEffect(() => {
    latestHandler.current = handler;
  });
  const resolvedTarget = target === undefined ? (typeof window === "undefined" ? null : window) : target;
  const capture = options?.capture ?? false;
  const passive = options?.passive;
  const once = options?.once;
  useEffect(() => {
    if (!resolvedTarget) return undefined;
    const listener = (event: Event) => latestHandler.current(event);
    const listenerOptions = { capture, passive, once };
    resolvedTarget.addEventListener(type, listener, listenerOptions);
    return () => resolvedTarget.removeEventListener(type, listener, listenerOptions);
  }, [type, resolvedTarget, capture, passive, once]);
}
