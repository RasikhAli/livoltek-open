import { motion } from 'framer-motion';
import {
  Activity,
  Banknote,
  BarChart3,
  Bell,
  LayoutDashboard,
  Maximize2,
  Moon,
  RefreshCw,
  Settings,
  Sun,
} from 'lucide-react';
import type { DashboardSnapshot, SavedDeviceEntry } from '../../server/types';
import type { Theme } from '../hooks/useTheme';
import { fmtCountdown, fmtRelativeTime } from '../lib/format';
import { SNAP } from '../motion/seeds';
import { BrandMark } from './BrandMark';

export type NavTab = 'overview' | 'analytics' | 'cost' | 'diagnostics' | 'alarms';

interface AppShellProps {
  snapshot: DashboardSnapshot;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  theme: Theme;
  onToggleTheme: () => void;
  nowMs: number;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenSettings: () => void;
  onEnterKiosk?: () => void;
  savedDevices?: SavedDeviceEntry[];
  onSwitchDevice?: (deviceId: string) => void;
}

export function AppShell({
  snapshot,
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  nowMs,
  refreshing,
  onRefresh,
  onOpenSettings,
  onEnterKiosk,
  savedDevices = [],
  onSwitchDevice,
}: AppShellProps) {
  const { connection, site, device, alarms } = snapshot;

  const activeAlarmCount = alarms.records.filter(
    (r) => r.status.toLowerCase() === 'active'
  ).length;

  const statusMeta = (() => {
    if (connection.status === 'connected') {
      return { cls: 'tag--ok', label: 'Live', live: true };
    }
    if (connection.status === 'degraded') {
      const retry = fmtCountdown(connection.nextRetryAt, nowMs);
      return { cls: 'tag--warn', label: retry ? `Cached · ${retry}` : 'Cached', live: false };
    }
    const retry = fmtCountdown(connection.nextRetryAt, nowMs);
    return { cls: 'tag--danger', label: retry ? `Offline · ${retry}` : 'Offline', live: false };
  })();

  const navItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'cost', label: 'Cost', icon: Banknote },
    { id: 'diagnostics', label: 'Diagnostics', icon: Activity },
    {
      id: 'alarms',
      label: 'Alarms',
      icon: Bell,
      badge: activeAlarmCount > 0 ? activeAlarmCount : undefined,
    },
  ];

  return (
    <>
      <header className="app-header">
        <div className="app-header__inner">
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true">
              <BrandMark size={22} />
            </div>
            <div className="brand-copy">
              {savedDevices.length >= 2 && onSwitchDevice ? (
                <select
                  className="brand-switcher"
                  aria-label="Switch inverter or site"
                  value={snapshot.device.id}
                  onChange={(e) => onSwitchDevice(e.target.value)}
                >
                  {savedDevices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.siteName} · {d.model}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="brand-title">{site.name || 'Livoltek Open'}</div>
              )}
              <div className="brand-meta">
                {device.model}
                {device.ratedPowerKw !== null
                  ? ` · ${device.ratedPowerKw} kW Inverter`
                  : site.pvCapacityKwp !== null
                    ? ` · ${site.pvCapacityKwp} kWp PV`
                    : ''}
                {` · ${device.runningStatus}`}
                {activeAlarmCount > 0 ? ` · ${activeAlarmCount} Alarm${activeAlarmCount > 1 ? 's' : ''}` : ''}
              </div>
            </div>
          </div>

          <nav className="nav-rail" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-tab ${isActive ? 'is-active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onSelectTab(item.id)}
                >
                  {isActive && (
                    <motion.span
                      layoutId="nav-pill"
                      className="nav-tab__pill"
                      transition={SNAP.tabTransition}
                    />
                  )}
                  <Icon size={14} />
                  <span>{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="tag tag--warn tag--compact">{item.badge}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="header-actions">
            <span className={`tag ${statusMeta.cls}`}>
              {statusMeta.live && <span className="live-dot" aria-hidden="true" />}
              <span>{statusMeta.label}</span>
            </span>

            {connection.lastSuccessAt && (
              <span className="header-time tabular" title="Last successful sync">
                {fmtRelativeTime(connection.lastSuccessAt, nowMs)}
              </span>
            )}

            <button
              type="button"
              className="btn btn--quiet"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Sync now"
              title="Force sync now"
            >
              <RefreshCw size={16} className={refreshing ? 'spin' : undefined} />
            </button>

            {onEnterKiosk && (
              <button
                type="button"
                className="btn btn--quiet header-kiosk-btn"
                onClick={onEnterKiosk}
                aria-label="Enter ambient wall-display kiosk mode"
                title="Wall-display kiosk mode"
              >
                <Maximize2 size={15} />
              </button>
            )}

            <button
              type="button"
              className="btn btn--quiet"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>

            <button
              type="button"
              className="btn btn--quiet"
              onClick={onOpenSettings}
              aria-label="Open settings"
              title="Connection settings"
            >
              <Settings size={16} />
            </button>
          </div>
        </div>
      </header>

      <nav className="bottom-nav" aria-label="Mobile navigation">
        {navItems
          .filter((n) => n.id !== 'cost')
          .map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`bottom-nav__btn ${isActive ? 'is-active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectTab(item.id)}
              >
                <Icon size={18} />
                <span>
                  {item.label}
                  {item.badge !== undefined ? ` (${item.badge})` : ''}
                </span>
              </button>
            );
          })}
        <button
          type="button"
          className="bottom-nav__btn"
          onClick={onOpenSettings}
          aria-label="Open settings"
        >
          <Settings size={18} />
          <span>Settings</span>
        </button>
      </nav>
    </>
  );
}
