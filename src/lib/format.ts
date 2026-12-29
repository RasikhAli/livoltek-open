export function fmtNum(val: number | null | undefined, digits = 2, fallback = '—'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return fallback;
  return val.toFixed(digits);
}

/**
 * Formats power cleanly:
 * - >= 0.1 kW -> "1.29" + "kW"
 * - 0 < |kw| < 0.1 kW -> "4" + "W"
 * - 0 -> "0.00" + "kW"
 */
export function fmtPowerParts(kw: number | null | undefined): { value: string; unit: string } {
  if (kw === null || kw === undefined || !Number.isFinite(kw)) {
    return { value: '—', unit: '' };
  }
  const abs = Math.abs(kw);
  if (abs > 0 && abs < 0.1) {
    return { value: String(Math.round(abs * 1000)), unit: 'W' };
  }
  return { value: abs.toFixed(2), unit: 'kW' };
}

export function fmtPower(kw: number | null | undefined): string {
  const parts = fmtPowerParts(kw);
  return parts.unit ? `${parts.value} ${parts.unit}` : parts.value;
}

export function fmtDuration(minutes: number | null | undefined): string | null {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function fmtRelativeTime(tsMs: number | null | undefined, nowMs: number): string {
  if (!tsMs) return 'never';
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m ago`;
}

export function fmtCountdown(targetMs: number | null | undefined, nowMs: number): string | null {
  if (!targetMs) return null;
  const diffSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  if (diffSec <= 0) return 'now';
  if (diffSec < 60) return `${diffSec}s`;
  return `${Math.floor(diffSec / 60)}m ${diffSec % 60}s`;
}
