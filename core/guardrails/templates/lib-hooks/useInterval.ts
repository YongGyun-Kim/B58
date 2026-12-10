import { useEffect, useLayoutEffect, useRef } from "react";

export const useInterval = (callback: () => void, delayMs: number | null): void => {
  const latestCallback = useRef(callback);
  useLayoutEffect(() => {
    latestCallback.current = callback;
  });
  useEffect(() => {
    if (delayMs === null) return undefined;
    const id = setInterval(() => latestCallback.current(), delayMs);
    return () => clearInterval(id);
  }, [delayMs]);
};
