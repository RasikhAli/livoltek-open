import type { HourlyForecastPoint, WeatherConfig, WeatherSnapshot } from './types';

const CACHE_TTL_MS = 15 * 60_000;

const WMO_LABELS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Rime fog',
  51: 'Light drizzle',
  53: 'Drizzle',
  55: 'Dense drizzle',
  61: 'Light rain',
  63: 'Rain',
  65: 'Heavy rain',
  71: 'Light snow',
  73: 'Snow',
  75: 'Heavy snow',
  80: 'Rain showers',
  81: 'Heavy showers',
  95: 'Thunderstorm',
};

export class WeatherService {
  private cached: { key: string; snapshot: WeatherSnapshot } | null = null;
  private inflight: Promise<WeatherSnapshot | null> | null = null;

  /**
   * Fetches real local weather & solar irradiance from Open-Meteo (free, no API key).
   * STRICTLY returns null unless the user explicitly enables it and provides lat/lon.
   */
  async getWeather(cfg: WeatherConfig, nowMs: number = Date.now()): Promise<WeatherSnapshot | null> {
    if (
      !cfg.enabled ||
      cfg.latitude === undefined ||
      cfg.longitude === undefined ||
      !Number.isFinite(cfg.latitude) ||
      !Number.isFinite(cfg.longitude)
    ) {
      this.cached = null;
      return null;
    }

    const lat = Number(cfg.latitude.toFixed(3));
    const lon = Number(cfg.longitude.toFixed(3));
    const key = `${lat},${lon}:${cfg.locationLabel ?? ''}`;

    if (this.cached && this.cached.key === key && nowMs - this.cached.snapshot.fetchedAt < CACHE_TTL_MS) {
      return this.cached.snapshot;
    }

    if (this.inflight) return this.inflight;

    this.inflight = (async () => {
      try {
        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(String(lat))}` +
          `&longitude=${encodeURIComponent(String(lon))}` +
          `&current=temperature_2m,cloud_cover,weather_code,shortwave_radiation` +
          `&hourly=shortwave_radiation,cloud_cover&forecast_days=2&timezone=auto`;
        const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) return this.cached?.key === key ? this.cached.snapshot : null;
        const json = (await res.json()) as {
          current?: {
            time?: string;
            temperature_2m?: number;
            cloud_cover?: number;
            weather_code?: number;
            shortwave_radiation?: number;
          };
          hourly?: {
            time?: string[];
            shortwave_radiation?: number[];
            cloud_cover?: number[];
          };
        };
        const cur = json.current;
        if (!cur) return this.cached?.key === key ? this.cached.snapshot : null;

        // Slice next 24 real hourly irradiance forecast points starting from current local hour
        const forecast24h: HourlyForecastPoint[] = [];
        const times = json.hourly?.time ?? [];
        const rads = json.hourly?.shortwave_radiation ?? [];
        const clouds = json.hourly?.cloud_cover ?? [];
        const curPrefix = typeof cur.time === 'string' ? cur.time.slice(0, 13) : '';
        let startIdx = curPrefix ? times.findIndex((t) => t.slice(0, 13) >= curPrefix) : 0;
        if (startIdx < 0) startIdx = 0;
        for (let i = startIdx; i < Math.min(times.length, startIdx + 24); i++) {
          const t = times[i];
          if (!t) continue;
          const r = rads[i];
          const cl = clouds[i];
          forecast24h.push({
            timeIso: t,
            hourLabel: t.slice(11, 16) || t,
            irradianceWm2: typeof r === 'number' && Number.isFinite(r) ? Math.max(0, Math.round(r)) : 0,
            cloudCoverPct: typeof cl === 'number' && Number.isFinite(cl) ? Math.round(cl) : null,
          });
        }

        const code = typeof cur.weather_code === 'number' ? cur.weather_code : null;
        const snapshot: WeatherSnapshot = {
          temperatureC: typeof cur.temperature_2m === 'number' ? Math.round(cur.temperature_2m * 10) / 10 : null,
          cloudCoverPct: typeof cur.cloud_cover === 'number' ? Math.round(cur.cloud_cover) : null,
          irradianceWm2: typeof cur.shortwave_radiation === 'number' ? Math.round(cur.shortwave_radiation) : null,
          weatherCode: code,
          condition: code !== null ? (WMO_LABELS[code] ?? 'Clear / variable') : 'Variable',
          fetchedAt: nowMs,
          locationLabel: cfg.locationLabel?.trim() || null,
          forecast24h,
        };
        this.cached = { key, snapshot };
        return snapshot;
      } catch {
        return this.cached?.key === key ? this.cached.snapshot : null;
      } finally {
        this.inflight = null;
      }
    })();

    return this.inflight;
  }

  getCached(): WeatherSnapshot | null {
    return this.cached?.snapshot ?? null;
  }

  invalidate(): void {
    this.cached = null;
  }
}
