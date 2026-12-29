import { useRef, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react';

interface SpotlightSurfaceProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
  className?: string;
}

/**
 * Inspired by React Bits SpotlightCard: subtle cursor-tracking sheen
 * driven by CSS variables with zero layout shift.
 */
export function SpotlightSurface({ children, className = '', ...rest }: SpotlightSurfaceProps) {
  const ref = useRef<HTMLElement | null>(null);

  const handleMove = (e: MouseEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
    el.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
    el.style.setProperty('--spot-opacity', '1');
  };

  const handleLeave = () => {
    ref.current?.style.setProperty('--spot-opacity', '0');
  };

  return (
    <section
      ref={ref}
      className={`panel spotlight-surface ${className}`}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      {...rest}
    >
      {children}
    </section>
  );
}
