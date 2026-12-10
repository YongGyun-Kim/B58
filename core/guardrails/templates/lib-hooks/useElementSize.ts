import { useLayoutEffect, useState } from "react";

export type ElementSize = { width: number; height: number };

const EMPTY_SIZE: ElementSize = { width: 0, height: 0 };

export const useElementSize = <T extends Element>(): [(node: T | null) => void, ElementSize] => {
  const [node, setNode] = useState<T | null>(null);
  const [size, setSize] = useState<ElementSize>(EMPTY_SIZE);
  useLayoutEffect(() => {
    if (!node) return undefined;
    const measure = () => {
      const box = node.getBoundingClientRect();
      setSize((previous) =>
        previous.width === box.width && previous.height === box.height ? previous : { width: box.width, height: box.height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, size];
};
