import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Layers, Loader2, Search, ShieldAlert, Trash2 } from 'lucide-react';
import type { AlarmRecord, DashboardSnapshot } from '../../server/types';
import { clearAlertsApi } from '../lib/api';

interface AlarmsViewProps {
  snapshot: DashboardSnapshot;
  onAlertsCleared?: (snapshot: DashboardSnapshot) => void;
}

type Filter = 'all' | 'active' | 'cleared' | 'fault';

interface GroupedAlarm {
  key: string;
  sample: AlarmRecord;
  count: number;
  activeCount: number;
  firstTime: string | null;
  lastTime: string | null;
}

function explainAlarm(name: string): string | null {
  if (/zero crossing|loss of mains/i.test(name)) {
    return 'Utility mains waveform was interrupted or disconnected. Your inverter shifted to backup/EPS mode if supported. Contact your utility or installer if outages persist.';
  }
  if (/pv undervoltage/i.test(name)) {
    return 'DC input voltage from solar panels is below inverter startup threshold. Commonly occurs overnight or during heavy cloud cover; verify recovery in peak sunlight.';
  }
  if (/overtemperature|over temp/i.test(name)) {
    return 'Inverter reported elevated internal temperature. Ensure vents and surrounding airflow remain unobstructed.';
  }
  return null;
}

export function AlarmsView({ snapshot, onAlertsCleared }: AlarmsViewProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const [grouped, setGrouped] = useState(true);
  const [query, setQuery] = useState('');
  const [clearing, setClearing] = useState(false);

  const handleClearLog = async () => {
    setClearing(true);
    try {
      const res = await clearAlertsApi();
      if (res.ok && res.snapshot) {
        onAlertsCleared?.(res.snapshot);
      }
    } finally {
      setClearing(false);
    }
  };

  const records = snapshot.alarms.records;
  const appAlerts = snapshot.recentAlerts ?? [];
  const activeCount = records.filter((r) => r.status.toLowerCase() === 'active').length;
  const faultCount = records.filter((r) => r.type.toLowerCase() === 'fault').length;
  const clearedCount = records.length - activeCount;

  const q = query.trim().toLowerCase();
  const filtered = records.filter((r) => {
    const isActive = r.status.toLowerCase() === 'active';
    const isFault = r.type.toLowerCase() === 'fault';
    if (filter === 'active' && !isActive) return false;
    if (filter === 'cleared' && isActive) return false;
    if (filter === 'fault' && !isFault) return false;
    if (q) {
      return (
        r.name.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        (r.time ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const groups = useMemo<GroupedAlarm[]>(() => {
    const map = new Map<string, GroupedAlarm>();
    for (const r of filtered) {
      const k = `${r.code}::${r.name}`;
      const existing = map.get(k);
      const isAct = r.status.toLowerCase() === 'active';
      if (!existing) {
        map.set(k, {
          key: k,
          sample: r,
          count: 1,
          activeCount: isAct ? 1 : 0,
          firstTime: r.time,
          lastTime: r.time,
        });
      } else {
        existing.count += 1;
        if (isAct) existing.activeCount += 1;
        if (r.time && (!existing.firstTime || r.time < existing.firstTime)) existing.firstTime = r.time;
        if (r.time && (!existing.lastTime || r.time > existing.lastTime)) existing.lastTime = r.time;
      }
    }
    return Array.from(map.values());
  }, [filtered]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
      <section className="panel" aria-label="Alarms and Events">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">
            {activeCount > 0 ? (
              <AlertTriangle size={16} color="var(--state-warn)" />
            ) : (
              <CheckCircle2 size={16} color="var(--state-ok)" />
            )}
            Alarms &amp; Event Investigation Center
          </h2>
          <p className="panel__sub">
            {activeCount > 0
              ? `${activeCount} active manufacturer-reported alert${activeCount === 1 ? '' : 's'} (last 7 days) — alarms are never auto-suppressed`
              : 'All clear — no active manufacturer alarms reported'}
          </p>
        </div>

        <div className="toggle-row">
          <div className="search-wrap">
            <Search size={13} className="search-wrap__icon" />
            <input
              type="search"
              className="search-input"
              placeholder="Search alarm or code..."
              aria-label="Search alarms"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            className={`toggle-btn ${grouped ? 'is-active' : ''}`}
            onClick={() => setGrouped((v) => !v)}
            title="Group repeated alarm codes"
          >
            <Layers size={12} /> Group
          </button>
          <button type="button" className={`toggle-btn ${filter === 'all' ? 'is-active' : ''}`} onClick={() => setFilter('all')}>
            All ({records.length})
          </button>
          <button type="button" className={`toggle-btn ${filter === 'active' ? 'is-active' : ''}`} onClick={() => setFilter('active')}>
            Active ({activeCount})
          </button>
          {faultCount > 0 && (
            <button type="button" className={`toggle-btn ${filter === 'fault' ? 'is-active' : ''}`} onClick={() => setFilter('fault')}>
              Faults ({faultCount})
            </button>
          )}
          <button type="button" className={`toggle-btn ${filter === 'cleared' ? 'is-active' : ''}`} onClick={() => setFilter('cleared')}>
            Cleared ({clearedCount})
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <CheckCircle2 size={32} color="var(--state-ok)" />
          <div style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--ink-primary)' }}>
            {records.length === 0 ? 'System Healthy — No Recorded Alarms' : 'No matching alarms'}
          </div>
          <p style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
            {records.length === 0
              ? 'Continuous monitoring is active. Any inverter event will appear here immediately.'
              : 'Try clearing filters or search terms.'}
          </p>
        </div>
      ) : grouped ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {groups.map((g) => {
            const isActive = g.activeCount > 0;
            const isFault = g.sample.type.toLowerCase() === 'fault';
            const modClass = !isActive ? 'alarm-item--cleared' : isFault ? 'alarm-item--fault' : '';
            const guidance = explainAlarm(g.sample.name);

            return (
              <div key={g.key} className={`alarm-item ${modClass}`}>
                <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {isFault ? (
                      <ShieldAlert size={15} color="var(--state-danger)" />
                    ) : (
                      <AlertTriangle size={15} color={isActive ? 'var(--state-warn)' : 'var(--ink-muted)'} />
                    )}
                    <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--ink-primary)' }}>
                      {g.sample.name}
                    </span>
                    <span className="tag tag--compact mono">{g.sample.code}</span>
                    {g.count > 1 && <span className="tag tag--compact tabular">×{g.count} occurrences</span>}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }} className="tabular">
                    {g.count > 1
                      ? `First: ${g.firstTime || '—'} · Latest: ${g.lastTime || '—'}`
                      : `Occurred: ${g.lastTime || 'Timestamp unavailable'}`}
                  </div>
                  {guidance && (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 7,
                        fontSize: 12,
                        color: 'var(--ink-secondary)',
                        padding: '7px 10px',
                        borderRadius: 'var(--radius-control)',
                        background: 'var(--bg-recessed)',
                        border: '1px solid var(--border-subtle)',
                        lineHeight: 1.45,
                      }}
                    >
                      <Info size={13} style={{ flex: 'none', marginTop: 2 }} />
                      <span>
                        <strong>Context note (separate from alarm state):</strong> {guidance}
                      </span>
                    </div>
                  )}
                </div>

                <span className={`tag ${!isActive ? '' : isFault ? 'tag--danger' : 'tag--warn'}`}>
                  {isActive ? `${g.activeCount} Active` : 'Cleared'}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filtered.map((rec, idx) => {
            const isActive = rec.status.toLowerCase() === 'active';
            const isFault = rec.type.toLowerCase() === 'fault';
            const modClass = !isActive ? 'alarm-item--cleared' : isFault ? 'alarm-item--fault' : '';
            return (
              <div key={`${rec.code}-${rec.time}-${idx}`} className={`alarm-item ${modClass}`}>
                <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {isFault ? (
                      <ShieldAlert size={15} color="var(--state-danger)" />
                    ) : (
                      <AlertTriangle size={15} color={isActive ? 'var(--state-warn)' : 'var(--ink-muted)'} />
                    )}
                    <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--ink-primary)' }}>
                      {rec.name}
                    </span>
                    <span className="tag tag--compact mono">{rec.code}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }} className="tabular">
                    Occurred: {rec.time || 'Timestamp unavailable'}
                  </div>
                </div>
                <span className={`tag ${!isActive ? '' : isFault ? 'tag--danger' : 'tag--warn'}`}>
                  {rec.status}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>

      <section className="panel" aria-label="Local App Alert History">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">
              <Info size={16} color="var(--accent)" />
              App Alert &amp; Notification Log
            </h2>
            <p className="panel__sub">
              Local events triggered by outage, low-battery, alarm, stale-data, or digest rules (stored in SQLite)
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="tag tabular">{appAlerts.length} event{appAlerts.length === 1 ? '' : 's'}</span>
            {appAlerts.length > 0 && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={handleClearLog}
                disabled={clearing}
                title="Clear local notification history (never clears hardware inverter alarms)"
              >
                {clearing ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />}
                Clear Log
              </button>
            )}
          </div>
        </div>

        {appAlerts.length === 0 ? (
          <div className="empty-state" style={{ padding: '20px 12px' }}>
            No local notification events logged yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {appAlerts.slice(0, 20).map((a) => (
              <div
                key={a.id}
                className={`alarm-item ${a.severity === 'critical' ? 'alarm-item--fault' : a.severity === 'ok' ? 'alarm-item--cleared' : ''}`}
                style={{ padding: '10px 14px 10px 18px' }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--ink-primary)' }}>{a.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>{a.body}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 3 }} className="tabular">
                    {new Date(a.ts).toLocaleString()}
                  </div>
                </div>
                <span className={`tag tag--compact ${a.severity === 'critical' ? 'tag--danger' : a.severity === 'warning' ? 'tag--warn' : a.severity === 'ok' ? 'tag--ok' : ''}`}>
                  {a.kind.replace('_', ' ')}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
