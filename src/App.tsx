import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  BatteryCharging,
  CheckCircle2,
  History,
  Home,
  Minimize2,
  Pause,
  Play,
  Radio,
  Sun,
  UtilityPole,
} from 'lucide-react';
import { AlarmsView } from './components/AlarmsView';
import { AnalyticsView } from './components/AnalyticsView';
import { AppShell, type NavTab } from './components/AppShell';
import { ConnectScreen } from './components/ConnectScreen';
import { CostView } from './components/CostView';
import { DiagnosticsView } from './components/DiagnosticsView';
import { OverviewCockpit } from './components/OverviewCockpit';
import { PowerTimelineCard } from './components/PowerTimelineCard';
import { SettingsDialog } from './components/SettingsDialog';
import { useLiveDashboard } from './hooks/useLiveDashboard';
import { useTheme } from './hooks/useTheme';
import { switchDeviceApi } from './lib/api';
import { fmtPower } from './lib/format';
import { SILK } from './motion/seeds';
import type { ScenePerfStats } from './scene/types';

const EnergyDigitalTwin = lazy(() => import('./scene/EnergyDigitalTwin'));

export default function App() {
  const {
    snapshot,
    setSnapshot,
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
  } = useLiveDashboard();

  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('tab');
      if (p === 'analytics' || p === 'cost' || p === 'diagnostics' || p === 'alarms') return p;
    } catch {
      // ignore
    }
    return 'overview';
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<'connection' | 'hardware' | 'alerts'>('connection');
  const [kioskMode, setKioskMode] = useState(false);
  const [perfStats, setPerfStats] = useState<ScenePerfStats | null>(null);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const alertsPrimedRef = useRef(false);

  // Fire native Browser Notifications only for NEW alert events after page mount
  useEffect(() => {
    const alerts = snapshot?.recentAlerts;
    if (!alerts || alerts.length === 0) return;
    if (!alertsPrimedRef.current) {
      alerts.forEach((a) => seenAlertIdsRef.current.add(a.id));
      alertsPrimedRef.current = true;
      return;
    }
    const canNotify =
      Boolean(config?.alerts?.browserNotifications) &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted';
    for (const a of alerts) {
      if (seenAlertIdsRef.current.has(a.id)) continue;
      seenAlertIdsRef.current.add(a.id);
      if (canNotify && a.kind !== 'test') {
        try {
          new Notification(a.title, { body: a.body, icon: '/icon-192.png' });
        } catch {
          // Ignore browser restrictions
        }
      }
    }
  }, [snapshot?.recentAlerts, config?.alerts?.browserNotifications]);

  // Allow Escape to exit ambient wall-display kiosk mode
  useEffect(() => {
    if (!kioskMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setKioskMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [kioskMode]);

  // Historical Energy Replay state (synchronized to 3D twin + lighting + telemetry strip)
  const [replayOpen, setReplayOpen] = useState(false);
  const [replayIdx, setReplayIdx] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<1 | 2 | 4>(1);

  const curveLen = snapshot?.powerCurve.length ?? 0;
  useEffect(() => {
    if (!replayOpen || !replayPlaying || curveLen < 2) return;
    const ms = Math.round(900 / replaySpeed);
    const id = window.setInterval(() => {
      setReplayIdx((prev) => {
        if (prev >= curveLen - 1) {
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => window.clearInterval(id);
  }, [replayOpen, replayPlaying, replaySpeed, curveLen]);

  if (!snapshot) {
    return (
      <div className="app-shell" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        <div style={{ textAlign: 'center', padding: 24, maxWidth: 400 }}>
          <h1 style={{ fontSize: 'var(--text-lg)', marginBottom: 8 }}>Livoltek Open</h1>
          <p className="panel__sub">{loadError ? loadError : 'Connecting to live stream...'}</p>
        </div>
      </div>
    );
  }

  if (!snapshot.configured) {
    return (
      <ConnectScreen
        onConnected={(next) => {
          setSnapshot(next);
          void loadConfig();
          setLoadError(null);
          showToast('Connected to your inverter', 'ok');
        }}
      />
    );
  }

  const { connection } = snapshot;
  const replaySample =
    replayOpen && curveLen > 0
      ? snapshot.powerCurve[Math.min(replayIdx, curveLen - 1)]
      : null;

  const exitReplay = () => {
    setReplayPlaying(false);
    setReplayOpen(false);
  };

  if (kioskMode) {
    const pf = snapshot.powerFlow;
    const soc = snapshot.battery.socPct !== null ? `${Math.round(snapshot.battery.socPct)}%` : '—';
    return (
      <div className="kiosk-shell" aria-label="Ambient wall-display kiosk mode">
        <div className="kiosk-canvas">
          <Suspense fallback={<div className="twin-skeleton skeleton">Loading 3D Digital Twin…</div>}>
            <EnergyDigitalTwin
              snapshot={snapshot}
              theme={theme}
              panelCount={config?.solarArray?.panelCount}
              onPerfStats={setPerfStats}
              onJumpToAlarms={() => {
                setKioskMode(false);
                setActiveTab('alarms');
              }}
            />
          </Suspense>
        </div>
        <div className="kiosk-hud">
          <div className="kiosk-kpi">
            <Sun size={16} color="var(--energy-solar)" />
            <span>PV</span>
            <strong className="tabular">{fmtPower(pf.pvKw)}</strong>
          </div>
          <div className="kiosk-kpi">
            <Home size={16} color="var(--energy-load)" />
            <span>Load</span>
            <strong className="tabular">
              {pf.loadKw < 0.015 && snapshot.eps.apparentPowerVa
                ? `${snapshot.eps.apparentPowerVa} VA`
                : fmtPower(pf.loadKw)}
            </strong>
          </div>
          <div className="kiosk-kpi">
            <BatteryCharging size={16} color="var(--energy-battery)" />
            <span>Bat {soc}</span>
            <strong className="tabular">{fmtPower(pf.batteryKw)}</strong>
          </div>
          <div className="kiosk-kpi">
            <UtilityPole
              size={16}
              color={pf.gridDirection === 'exporting' ? 'var(--energy-export)' : 'var(--energy-import)'}
            />
            <span>{pf.gridStatus}</span>
            <strong className="tabular">{fmtPower(pf.gridKw)}</strong>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => setKioskMode(false)}
            aria-label="Exit kiosk mode"
          >
            <Minimize2 size={14} /> Exit
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <AppShell
        snapshot={snapshot}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        theme={theme}
        onToggleTheme={toggleTheme}
        nowMs={nowMs}
        refreshing={refreshing}
        onRefresh={manualRefresh}
        onOpenSettings={() => setSettingsOpen(true)}
        onEnterKiosk={() => setKioskMode(true)}
        savedDevices={config?.savedDevices}
        onSwitchDevice={async (devId) => {
          const res = await switchDeviceApi(devId);
          if (res.ok && res.snapshot) {
            setSnapshot(res.snapshot);
            if (res.config) setConfig(res.config);
            showToast('Switched inverter', 'ok');
          } else {
            showToast(res.error || 'Could not switch inverter', 'error');
          }
        }}
      />

      <main className="main-wrap">
        {loadError && (
          <div className="notice-banner notice-banner--danger" role="alert">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={15} />
              {loadError}
            </span>
          </div>
        )}

        {connection.status !== 'connected' && connection.error && (
          <div
            className={`notice-banner ${
              connection.status === 'degraded' ? 'notice-banner--warn' : 'notice-banner--danger'
            }`}
            role="status"
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={15} />
              <span>
                {connection.status === 'degraded'
                  ? 'Showing cached data while retrying: '
                  : 'Connection issue: '}
                {connection.error}
              </span>
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => setSettingsOpen(true)}
            >
              Settings
            </button>
          </div>
        )}

        <AnimatePresence mode="wait">
          {activeTab === 'overview' && (
            <motion.div
              key="overview"
              {...SILK.view}
              style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}
            >
              {/* Historical Replay Control Bar */}
              {replayOpen && curveLen > 0 && (
                <div className="replay-bar" role="region" aria-label="Historical energy replay controls">
                  <span className="tag tag--load">
                    <History size={12} />
                    REPLAY · {replaySample?.timeLabel}
                  </span>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => setReplayPlaying((v) => !v)}
                    aria-label={replayPlaying ? 'Pause replay' : 'Play replay'}
                  >
                    {replayPlaying ? <Pause size={13} /> : <Play size={13} />}
                    {replayPlaying ? 'Pause' : 'Play'}
                  </button>
                  <input
                    type="range"
                    className="replay-slider"
                    aria-label="Replay timeline position"
                    min={0}
                    max={Math.max(0, curveLen - 1)}
                    value={Math.min(replayIdx, Math.max(0, curveLen - 1))}
                    onChange={(e) => {
                      setReplayPlaying(false);
                      setReplayIdx(Number(e.target.value));
                    }}
                  />
                  <select
                    className="twin-select"
                    aria-label="Replay speed"
                    value={replaySpeed}
                    onChange={(e) => setReplaySpeed(Number(e.target.value) as 1 | 2 | 4)}
                  >
                    <option value={1}>1×</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                  </select>
                  <button type="button" className="btn btn--primary btn--sm" onClick={exitReplay}>
                    <Radio size={13} />
                    Return to Live
                  </button>
                </div>
              )}

              <OverviewCockpit
                snapshot={snapshot}
                config={config}
                theme={theme}
                nowMs={nowMs}
                replaySample={replaySample}
                onPerfStats={setPerfStats}
                onJumpToAlarms={() => setActiveTab('alarms')}
                onJumpToDiagnostics={() => setActiveTab('diagnostics')}
              />

              <PowerTimelineCard
                snapshot={snapshot}
                replayActive={replayOpen}
                onStartReplay={() => {
                  setReplayIdx(0);
                  setReplayOpen(true);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            </motion.div>
          )}

          {activeTab === 'analytics' && (
            <motion.div key="analytics" {...SILK.view}>
              <AnalyticsView
                snapshot={snapshot}
                config={config}
                onOpenCost={() => setActiveTab('cost')}
                onOpenSettingsTab={(tab) => {
                  setSettingsInitialTab(tab);
                  setSettingsOpen(true);
                }}
              />
            </motion.div>
          )}

          {activeTab === 'cost' && (
            <motion.div key="cost" {...SILK.view}>
              <CostView
                snapshot={snapshot}
                config={config}
                onConfigUpdated={(cfg, snap) => {
                  setConfig(cfg);
                  setSnapshot(snap);
                }}
              />
            </motion.div>
          )}

          {activeTab === 'diagnostics' && (
            <motion.div key="diagnostics" {...SILK.view}>
              <DiagnosticsView snapshot={snapshot} config={config} perfStats={perfStats} />
            </motion.div>
          )}

          {activeTab === 'alarms' && (
            <motion.div key="alarms" {...SILK.view}>
              <AlarmsView
                snapshot={snapshot}
                onAlertsCleared={(next) => {
                  setSnapshot(next);
                  showToast('Notification log cleared', 'ok');
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>

        <footer className="app-footer">
          Livoltek Open · {snapshot.mode === 'portal' ? 'My Livoltek Portal' : 'Open API'} · {snapshot.storage?.backend === 'sqlite' ? 'Real-time SSE + SQLite' : 'Live auto-sync'} · Architectural 3D Twin
        </footer>
      </main>

      <SettingsDialog
        open={settingsOpen}
        initialTab={settingsInitialTab}
        onClose={() => setSettingsOpen(false)}
        onSaved={(next, nextCfg) => {
          setSnapshot(next);
          if (nextCfg) setConfig(nextCfg);
          else void loadConfig();
          setLoadError(null);
          showToast(next.configured ? 'Settings saved' : 'Disconnected', 'ok');
        }}
      />

      <AnimatePresence>
        {toast && (
          <motion.div key={toast.id} className="toast" role="status" {...SILK.toast}>
            {toast.tone === 'ok' && <CheckCircle2 size={15} color="var(--state-ok)" />}
            {toast.tone === 'error' && <AlertCircle size={15} color="var(--state-danger)" />}
            <span>{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
