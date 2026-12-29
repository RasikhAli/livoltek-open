import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { DashboardSnapshot } from '../../server/types';

interface AlarmsViewProps {
  snapshot: DashboardSnapshot;
}

type Filter = 'all' | 'active' | 'cleared';

export function AlarmsView({ snapshot }: AlarmsViewProps) {
  const [filter, setFilter] = useState<Filter>('all');

  const records = snapshot.alarms.records;
  const activeCount = records.filter((r) => r.status.toLowerCase() === 'active').length;
  const clearedCount = records.length - activeCount;

  const filtered = records.filter((r) => {
    const isActive = r.status.toLowerCase() === 'active';
    if (filter === 'active') return isActive;
    if (filter === 'cleared') return !isActive;
    return true;
  });

  return (
    <section className="panel" aria-label="Alarms and Events">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">
            {activeCount > 0 ? (
              <AlertTriangle size={16} color="var(--state-warn)" />
            ) : (
              <CheckCircle2 size={16} color="var(--state-ok)" />
            )}
            Alarms &amp; Events (Last 7 Days)
          </h2>
          <p className="panel__sub">
            {activeCount > 0
              ? `${activeCount} active alert${activeCount === 1 ? '' : 's'} reported by your inverter`
              : 'All systems clear — no active alerts'}
          </p>
        </div>

        <div className="toggle-row">
          <button
            type="button"
            className={`toggle-btn ${filter === 'all' ? 'is-active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All ({records.length})
          </button>
          <button
            type="button"
            className={`toggle-btn ${filter === 'active' ? 'is-active' : ''}`}
            onClick={() => setFilter('active')}
          >
            Active ({activeCount})
          </button>
          <button
            type="button"
            className={`toggle-btn ${filter === 'cleared' ? 'is-active' : ''}`}
            onClick={() => setFilter('cleared')}
          >
            Cleared ({clearedCount})
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <CheckCircle2 size={28} color="var(--state-ok)" />
          <div style={{ fontSize: 'var(--text-base)', fontWeight: 600, color: 'var(--ink-primary)' }}>
            {filter === 'active' ? 'No active alarms' : 'No alarms recorded'}
          </div>
          <p style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
            Your inverter has not reported any matching alerts in the past 7 days.
          </p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filtered.map((rec, idx) => {
            const isActive = rec.status.toLowerCase() === 'active';
            const isFault = rec.type.toLowerCase() === 'fault';
            const modClass = !isActive
              ? 'alarm-item--cleared'
              : isFault
                ? 'alarm-item--fault'
                : '';

            return (
              <div key={`${rec.code}-${rec.time}-${idx}`} className={`alarm-item ${modClass}`}>
                <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {isFault ? (
                      <ShieldAlert size={15} color="var(--state-danger)" />
                    ) : (
                      <AlertTriangle
                        size={15}
                        color={isActive ? 'var(--state-warn)' : 'var(--ink-muted)'}
                      />
                    )}
                    <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--ink-primary)' }}>
                      {rec.name}
                    </span>
                    <span className="tag tag--compact mono">{rec.code}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }} className="tabular">
                    {rec.time || 'Timestamp unavailable'}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    className={`tag ${
                      !isActive ? '' : isFault ? 'tag--danger' : 'tag--warn'
                    }`}
                  >
                    {rec.status}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
