import { useCallback, useEffect, useRef, useState } from 'react';
import type { DashboardSnapshot, PublicConfig } from '../../server/types';
import { fetchConfig, fetchDashboard, triggerRefresh } from '../lib/api';

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'ok' | 'error' | 'info';
}

const SNAPSHOT_CACHE_KEY = 'livoltek-last-snapshot';

function readCachedSnapshot(): DashboardSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DashboardSnapshot;
    if (!parsed || typeof parsed !== 'object') return null;
    // Never present a localStorage-restored snapshot as live until SSE/HTTP confirms
    return {
      ...parsed,
      connection: {
        ...parsed.connection,
        status: parsed.configured ? 'degraded' : 'unconfigured',
        error: parsed.configured ? 'Showing cached snapshot while connecting...' : null,
      },
    };
  } catch {
    return null;
  }
}

function writeCachedSnapshot(snap: DashboardSnapshot): void {
  try {
    if (!snap.configured) return;
    // Only non-sensitive telemetry is cached (never secrets/passwords/tokens)
    localStorage.setItem(SNAPSHOT_CACHE_KEY, JSON.stringify(snap));
  } catch {
    // ignore quota errors
  }
}

export function useLiveDashboard() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(() => readCachedSnapshot());
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const applySnapshot = useCallback((data: DashboardSnapshot) => {
    setSnapshot(data);
    writeCachedSnapshot(data);
  }, []);

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await fetchDashboard();
      applySnapshot(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach local server');
    }
  }, [applySnapshot]);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await fetchConfig();
      setConfig(cfg);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    void loadConfig();

    let cancelled = false;
    let streamActive = false;
    let es: EventSource | null = null;

    const startStreamIfSupported = async () => {
      try {
        const res = await fetch('/api/health');
        if (res.ok) {
          const health = (await res.json()) as { stateless?: boolean };
          // On stateless Cloudflare Workers, use clean HTTP polling without opening EventSource
          if (health.stateless) return;
        }
      } catch {
        // Fall through to SSE attempt
      }
      if (cancelled) return;
      es = new EventSource('/api/stream');
      es.onopen = () => {
        streamActive = true;
      };
      es.onmessage = (evt) => {
        streamActive = true;
        try {
          const data = JSON.parse(evt.data) as DashboardSnapshot;
          applySnapshot(data);
          setLoadError(null);
        } catch {
          // Ignore malformed frame
        }
      };
      es.onerror = () => {
        streamActive = false;
      };
    };
    void startStreamIfSupported();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadSnapshot();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const pollId = window.setInterval(() => {
      if (!streamActive) void loadSnapshot();
    }, 15_000);
    const clockId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      cancelled = true;
      es?.close();
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(pollId);
      window.clearInterval(clockId);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [applySnapshot, loadConfig, loadSnapshot]);

  const manualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await triggerRefresh();
      applySnapshot(data);
      setLoadError(null);
      showToast('Synced latest telemetry', 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Manual sync failed';
      setLoadError(msg);
      showToast(msg, 'error');
    } finally {
      setRefreshing(false);
    }
  }, [applySnapshot, showToast]);

  return {
    snapshot,
    setSnapshot: applySnapshot,
    config,
    setConfig,
    loadConfig,
    loadError,
    setLoadError,
    refreshing,
    manualRefresh,
    nowMs,
    toast,
    showToast,
  };
}
