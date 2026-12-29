export type QualityTier = 'auto' | 'battery-saver' | 'low' | 'balanced' | 'high' | 'ultra';
export type ResolvedQualityTier = 'low' | 'balanced' | 'high' | 'ultra';
export type SceneDeviceId = 'solar' | 'inverter' | 'battery' | 'grid' | 'house';
export type CameraPresetId = 'property' | 'solar' | 'inverter' | 'battery' | 'grid' | 'topdown';
export type EnvironmentMode = 'auto' | 'day' | 'sunset' | 'night';
export type LightingPhase = 'morning' | 'day' | 'golden' | 'night';

export interface ScenePerfStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  tier: ResolvedQualityTier;
  lighting: LightingPhase;
}

export interface AnchoredLabelPos {
  id: SceneDeviceId;
  x: number;
  y: number;
  visible: boolean;
}

export function detectWebGLSupport(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}

export function resolveQualityTier(requested: QualityTier): ResolvedQualityTier {
  if (requested === 'low' || requested === 'balanced' || requested === 'high' || requested === 'ultra') {
    return requested;
  }
  if (requested === 'battery-saver') return 'low';
  if (typeof navigator === 'undefined') return 'balanced';
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory || 4;
  const isTouch = typeof window !== 'undefined' && window.innerWidth < 768;
  if (cores <= 2 || mem <= 2) return 'low';
  if (isTouch || cores <= 4 || mem <= 4) return 'balanced';
  return 'high';
}

export function getLightingPhase(hourFloat: number): LightingPhase {
  const h = ((hourFloat % 24) + 24) % 24;
  if (h >= 5.5 && h < 8.5) return 'morning';
  if (h >= 8.5 && h < 16.75) return 'day';
  if (h >= 16.75 && h < 19.25) return 'golden';
  return 'night';
}

/**
 * Returns local fractional hour for a given IANA timezone (defaults to Asia/Karachi
 * when configured for this installation, otherwise browser local time).
 */
export function getLocalHourFloat(tsMs: number = Date.now(), timeZone?: string | null): number {
  try {
    const tz = timeZone && timeZone.includes('/') ? timeZone : timeZone === 'Karachi' ? 'Asia/Karachi' : undefined;
    if (tz) {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hour: 'numeric',
        minute: 'numeric',
        hour12: false,
      });
      const parts = fmt.formatToParts(new Date(tsMs));
      const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 12);
      const min = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
      return (hour % 24) + min / 60;
    }
  } catch {
    // Fall back to system clock
  }
  const d = new Date(tsMs);
  return d.getHours() + d.getMinutes() / 60;
}
