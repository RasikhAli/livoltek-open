# Livoltek Open Design System

Three-file token-driven UI kit (`tokens.css`, `kit.css`, `README.md`) inspired by calm precision energy monitors.

## Themes
- **Dark (default)**: Obsidian Precision neutral graphite (`#090b0e` canvas, `#111419` surface).
- **Light**: Daylight Lab (`#f3f5f8` canvas, `#ffffff` surface).
- Initial `data-theme` is resolved synchronously in `index.html` from `localStorage('livoltek-theme')` or `prefers-color-scheme` to prevent theme flash.

## Colour Semantics
- **Action accent**: Blue (`--accent`) is strictly reserved for interactive primary buttons, active nav states, and focus rings.
- **State & Energy**:
  - Healthy / Grid Feed-in: Emerald (`--state-ok` / `--energy-export`)
  - Solar PV / Warning: Amber (`--energy-solar` / `--state-warn`)
  - Battery ESS: Teal (`--energy-battery`)
  - Home / EPS Load: Sky (`--energy-load`)
  - Grid Import / Fault: Rose (`--energy-import` / `--state-danger`)

## Controls & Radii
- App buttons, inputs, and segmented controls use **8px corners** (`--radius-control`).
- **Pills (`--radius-pill`) are labels only** (status tags, never buttons).
- Quiet button variant (`.btn--quiet`) is strictly allow-listed for icon-only `40px` controls carrying an `aria-label`.
- Settings uses a native `<dialog>` (`showModal()`), centered with a header close icon button and Escape handling.

## Motion Seeds (`src/motion/seeds.ts`)
- **Snap**: Tab pill transitions, hover lifts, node selections.
- **Silk**: View entrances, dialog reveals.
- Numeric KPI payloads render immediately without entry animations.
- Root `<MotionConfig reducedMotion="user">` and `@media (prefers-reduced-motion: reduce)` disable non-essential motion.

## Responsive Floor
- Supported down to **320px** width.
- Desktop uses a sticky `58px` header with centered nav rail; mobile (`< 768px`) uses a fixed bottom navigation bar with `44px+` touch targets.
