import { useCallback, useEffect, useRef, useState } from 'react';
import type { DashboardSnapshot } from '../../server/types';
import { fetchDashboard, triggerRefresh } from '../lib/api';

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'ok' | 'error' | 'info';
}

export function useLiveDashboard() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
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

  const loadSnapshot = useCallback(async () => {
    try {
      const data = await fetchDashboard();
      setSnapshot(data);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach local server');
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();

    let streamActive = false;
    const es = new EventSource('/api/stream');
    es.onopen = () => {
      streamActive = true;
    };
    es.onmessage = (evt) => {
      streamActive = true;
      try {
        const data = JSON.parse(evt.data) as DashboardSnapshot;
        setSnapshot(data);
        setLoadError(null);
      } catch {
        // Ignore malformed frame
      }
    };
    es.onerror = () => {
      streamActive = false;
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadSnapshot();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const pollId = window.setInterval(() => {
      if (!streamActive) void loadSnapshot();
    }, 10_000);
    const clockId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);

    return () => {
      es.close();
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(pollId);
      window.clearInterval(clockId);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [loadSnapshot]);

  const manualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const data = await triggerRefresh();
      setSnapshot(data);
      setLoadError(null);
      showToast('Synced latest telemetry', 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Manual sync failed';
      setLoadError(msg);
      showToast(msg, 'error');
    } finally {
      setRefreshing(false);
    }
  }, [showToast]);

  return {
    snapshot,
    setSnapshot,
    loadError,
    setLoadError,
    refreshing,
    manualRefresh,
    nowMs,
    toast,
    showToast,
  };
}
