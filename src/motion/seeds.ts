import type { HTMLMotionProps, Transition } from 'framer-motion';

/**
 * Motion seeds for Livoltek Open (single source of truth).
 * - SNAP: crisp dashboard controls, tabs, hover states
 * - SILK: smooth view transitions and overlays
 * Note: Never animate numeric KPI payloads on mount.
 */

export const SNAP = {
  tabTransition: {
    type: 'spring',
    stiffness: 480,
    damping: 36,
    mass: 0.7,
  } satisfies Transition,

  press: {
    whileTap: { scale: 0.97 },
    transition: { duration: 0.1 },
  } satisfies Pick<HTMLMotionProps<'button'>, 'whileTap' | 'transition'>,

  hoverLift: {
    whileHover: { y: -1 },
    transition: { duration: 0.14, ease: [0.2, 0, 0, 1] },
  } satisfies Pick<HTMLMotionProps<'div'>, 'whileHover' | 'transition'>,
};

export const SILK = {
  view: {
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: -4 },
    transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  } satisfies Pick<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'exit' | 'transition'>,

  panel: {
    initial: { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
  } satisfies Pick<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'transition'>,

  toast: {
    initial: { opacity: 0, y: 12, scale: 0.96 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: 8, scale: 0.96 },
    transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
  } satisfies Pick<HTMLMotionProps<'div'>, 'initial' | 'animate' | 'exit' | 'transition'>,
};
