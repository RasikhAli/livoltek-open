import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { AlarmsView } from './components/AlarmsView';
import { AnalyticsSection } from './components/AnalyticsSection';
import { AppShell, type NavTab } from './components/AppShell';
import { ConnectScreen } from './components/ConnectScreen';
import { DiagnosticsView } from './components/DiagnosticsView';
import { HeroTopology } from './components/HeroTopology';
import { SettingsDialog } from './components/SettingsDialog';
import { useLiveDashboard } from './hooks/useLiveDashboard';
import { useTheme } from './hooks/useTheme';
import { SILK } from './motion/seeds';

export default function App() {
  const {
    snapshot,
    setSnapshot,
    loadError,
    setLoadError,
    refreshing,
    manualRefresh,
    nowMs,
    toast,
    showToast,
  } = useLiveDashboard();

  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [settingsOpen, setSettingsOpen] = useState(false);

  if (!snapshot) {
    return (
      <div className="app-shell" style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}>
        <div style={{ textAlign: 'center', padding: 24, maxWidth: 400 }}>
          <h1 style={{ fontSize: 'var(--text-lg)', marginBottom: 8 }}>Livoltek Open</h1>
          <p className="panel__sub">
            {loadError ? loadError : 'Connecting to live stream...'}
          </p>
        </div>
      </div>
    );
  }

  if (!snapshot.configured) {
    return (
      <ConnectScreen
        onConnected={(next) => {
          setSnapshot(next);
          setLoadError(null);
          showToast('Connected to your inverter', 'ok');
        }}
      />
    );
  }

  const { connection } = snapshot;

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
              <HeroTopology
                snapshot={snapshot}
                onJumpToAlarms={() => setActiveTab('alarms')}
              />
              <AnalyticsSection snapshot={snapshot} />
            </motion.div>
          )}

          {activeTab === 'diagnostics' && (
            <motion.div key="diagnostics" {...SILK.view}>
              <DiagnosticsView snapshot={snapshot} />
            </motion.div>
          )}

          {activeTab === 'alarms' && (
            <motion.div key="alarms" {...SILK.view}>
              <AlarmsView snapshot={snapshot} />
            </motion.div>
          )}
        </AnimatePresence>

        <footer className="app-footer">
          Livoltek Open · {snapshot.mode === 'portal' ? 'My Livoltek Portal' : 'Open API'} · Real-time SSE auto-sync
        </footer>
      </main>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={(next) => {
          setSnapshot(next);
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
