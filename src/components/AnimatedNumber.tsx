import { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  decimals?: number;
  durationMs?: number;
}

/**
 * Renders the initial value immediately (zero payload delay) and smoothly
 * interpolates subsequent live telemetry changes. Honors prefers-reduced-motion.
 */
export function AnimatedNumber({ value, decimals = 2, durationMs = 260 }: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || Math.abs(value - fromRef.current) < 0.001) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }

    const startVal = fromRef.current;
    const startMs = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startMs) / durationMs);
      const eased = 1 - (1 - t) ** 3;
      const next = startVal + (value - startVal) * eased;
      fromRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [value, durationMs]);

  return <>{display.toFixed(decimals)}</>;
}
