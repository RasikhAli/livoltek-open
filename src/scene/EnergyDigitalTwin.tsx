import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  Box,
  Cpu,
  Eye,
  EyeOff,
  Home,
  Maximize2,
  Minimize2,
  Moon,
  RotateCcw,
  Sun,
  Sunrise,
  Sunset,
  Tag,
  UtilityPole,
  X,
} from 'lucide-react';
import type { DashboardSnapshot } from '../../server/types';
import { evaluateBatteryState } from '../analytics/batteryState';
import { HeroTopology } from '../components/HeroTopology';
import { fmtDuration, fmtNum, fmtPower } from '../lib/format';
import { EnergySceneEngine } from './EnergySceneEngine';
import {
  detectWebGLSupport,
  type AnchoredLabelPos,
  type CameraPresetId,
  type EnvironmentMode,
  type QualityTier,
  type SceneDeviceId,
  type ScenePerfStats,
} from './types';

interface EnergyDigitalTwinProps {
  snapshot: DashboardSnapshot;
  theme: 'dark' | 'light';
  panelCount?: number;
  replayHourFloat?: number | null;
  isReplay?: boolean;
  onPerfStats?: (stats: ScenePerfStats) => void;
  onJumpToAlarms: () => void;
}

const QUALITY_OPTIONS: Array<{ id: QualityTier; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'battery-saver', label: '2D Saver' },
  { id: 'low', label: 'Low' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

const ENV_OPTIONS: Array<{ id: EnvironmentMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'day', label: 'Day' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'night', label: 'Night' },
];

export default function EnergyDigitalTwin({
  snapshot,
  theme,
  panelCount,
  replayHourFloat = null,
  isReplay = false,
  onPerfStats,
  onJumpToAlarms,
}: EnergyDigitalTwinProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EnergySceneEngine | null>(null);

  const webglOk = useMemo(() => detectWebGLSupport(), []);
  const [quality, setQuality] = useState<QualityTier>('auto');
  const [envMode, setEnvMode] = useState<EnvironmentMode>('auto');
  const [use2D, setUse2D] = useState(() => !webglOk);
  const [cutaway, setCutaway] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  const [selected, setSelected] = useState<SceneDeviceId | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [perf, setPerf] = useState<ScenePerfStats | null>(null);
  const [anchors, setAnchors] = useState<AnchoredLabelPos[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);

  const showFallback2D = use2D || !webglOk || quality === 'battery-saver';

  useEffect(() => {
    if (showFallback2D || !hostRef.current) return;
    setModelsLoaded(false);
    const engine = new EnergySceneEngine({
      onSelectDevice: (id) => setSelected(id),
      onPerfStats: (stats) => {
        setPerf(stats);
        onPerfStats?.(stats);
      },
      onAnchorUpdate: (pos) => setAnchors(pos),
      onLoaded: () => setModelsLoaded(true),
    });
    engine.mount(hostRef.current, { quality, theme, batteryCutaway: cutaway, envMode });
    engine.updateSnapshot(snapshot);
    engine.setPanelCount(panelCount ?? null);
    engine.setOverrideHour(replayHourFloat);
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showFallback2D]);

  useEffect(() => {
    engineRef.current?.updateSnapshot(snapshot);
  }, [snapshot]);

  useEffect(() => {
    engineRef.current?.setPanelCount(panelCount ?? null);
  }, [panelCount]);

  useEffect(() => {
    engineRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    engineRef.current?.setBatteryCutaway(cutaway);
  }, [cutaway]);

  useEffect(() => {
    engineRef.current?.setQuality(quality);
  }, [quality]);

  useEffect(() => {
    engineRef.current?.setEnvironmentMode(envMode);
  }, [envMode]);

  useEffect(() => {
    engineRef.current?.setOverrideHour(replayHourFloat);
  }, [replayHourFloat]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleSelect = (id: SceneDeviceId | null) => {
    setSelected(id);
    engineRef.current?.selectDevice(id, true);
  };

  const handlePreset = (preset: CameraPresetId) => {
    if (preset === 'property' || preset === 'topdown') {
      setSelected(null);
      engineRef.current?.selectDevice(null, false);
    }
    engineRef.current?.setPreset(preset);
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && stageRef.current?.requestFullscreen) {
        await stageRef.current.requestFullscreen();
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Optional
    }
  };

  if (showFallback2D) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="tag">
            {!webglOk ? '2D Schematic (WebGL unavailable)' : '2D Schematic View'}
          </span>
          {webglOk && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => {
                if (quality === 'battery-saver') setQuality('auto');
                setUse2D(false);
              }}
            >
              <Box size={14} />
              Switch to 3D Twin
            </button>
          )}
        </div>
        <HeroTopology snapshot={snapshot} onJumpToAlarms={onJumpToAlarms} embedded />
      </div>
    );
  }

  const { powerFlow, battery, device, energyToday, acGrid, eps, pvStrings } = snapshot;
  const activeStrings = pvStrings.filter((s) => s.active);
  const isOffGrid = device.runningStatus.toLowerCase().includes('off-grid');
  const isOffline = device.runningStatus.toLowerCase() === 'offline';
  const isFault = device.runningStatus.toLowerCase() === 'fault';
  const batEval = evaluateBatteryState(battery.socPct, battery.limits, device.runningStatus);

  const lightingIcon =
    perf?.lighting === 'night' ? (
      <Moon size={12} />
    ) : perf?.lighting === 'morning' ? (
      <Sunrise size={12} />
    ) : perf?.lighting === 'golden' ? (
      <Sunset size={12} />
    ) : (
      <Sun size={12} />
    );

  const anchorMeta: Record<SceneDeviceId, { title: string; val: string; sub: string; dot: string }> = {
    solar: {
      title: 'Solar PV',
      val: fmtPower(powerFlow.pvKw),
      sub: powerFlow.pvStatus,
      dot: 'var(--energy-solar)',
    },
    battery: {
      title: 'Battery',
      val: battery.socPct !== null ? `${Math.round(battery.socPct)}%` : '—',
      sub: powerFlow.batteryDirection !== 'idle' ? `${fmtPower(powerFlow.batteryKw)} · ${powerFlow.batteryStatus}` : 'Idle',
      dot: 'var(--energy-battery)',
    },
    house: {
      title: 'Home',
      val:
        powerFlow.loadKw >= 0.015
          ? fmtPower(powerFlow.loadKw)
          : eps.apparentPowerVa !== null
            ? `${eps.apparentPowerVa} VA`
            : fmtPower(powerFlow.loadKw),
      sub: powerFlow.loadStatus,
      dot: 'var(--energy-load)',
    },
    grid: {
      title: 'Grid',
      val: fmtPower(powerFlow.gridKw),
      sub: isOffGrid ? 'Mains Offline' : powerFlow.gridStatus,
      dot: powerFlow.gridDirection === 'exporting' ? 'var(--energy-export)' : 'var(--energy-import)',
    },
    inverter: {
      title: 'Inverter',
      val: device.inverterTempC !== null ? `${Math.round(device.inverterTempC)}°C` : device.runningStatus,
      sub: device.runningStatus,
      dot: isOffGrid ? 'var(--state-warn)' : 'var(--state-ok)',
    },
  };

  const selectedDetail = (() => {
    if (!selected) return null;
    if (selected === 'solar') {
      return {
        title: 'Roof Solar Array',
        subtitle: `${powerFlow.pvStatus} · ${panelCount ? `${panelCount}-panel configured layout` : 'Illustrative 10-panel layout'}`,
        color: 'var(--energy-solar)',
        rows: [
          ['Live PV Power', fmtPower(powerFlow.pvKw)],
          ['Today Yield', `${fmtNum(energyToday.pvYieldKwh, 2)} kWh`],
          ['Active Strings', `${activeStrings.length} MPPT`],
          [
            'PV1 V / I',
            activeStrings[0]
              ? `${fmtNum(activeStrings[0].voltageV, 1)} V · ${fmtNum(activeStrings[0].currentA, 2)} A`
              : '—',
          ],
        ],
      };
    }
    if (selected === 'battery') {
      const lim = battery.limits;
      const eta =
        powerFlow.batteryDirection === 'charging'
          ? fmtDuration(battery.timeToFullMin)
            ? `Est. full in ${fmtDuration(battery.timeToFullMin)}`
            : null
          : fmtDuration(battery.timeToEmptyMin)
            ? `Est. cutoff in ${fmtDuration(battery.timeToEmptyMin)}`
            : null;
      return {
        title: 'Battery Storage (ESS)',
        subtitle: `${powerFlow.batteryStatus}${eta ? ` · ${eta}` : ''}`,
        color: 'var(--energy-battery)',
        rows: [
          ['State of Charge', battery.socPct !== null ? `${Math.round(battery.socPct)}%` : '—'],
          ['Margin', batEval.diffFromCutoffPct !== null ? `${batEval.diffFromCutoffPct > 0 ? '+' : ''}${batEval.diffFromCutoffPct}% vs cutoff` : 'Mode unconfirmed'],
          ['Voltage / Current', `${fmtNum(battery.voltageV, 1)} V · ${fmtNum(battery.currentA, 1)} A`],
          ...(lim?.source === 'inverter'
            ? [
                ['Off-Grid / OP1', `${lim.offGridMinSocPct ?? '—'}% / ${lim.offGridOp1MinSocPct ?? '—'}%`],
                ['On-Grid / Recov.', `${lim.mainsDischargeMinSocPct ?? '—'}% / ${lim.mainsRecoverySocPct ?? '—'}%`],
              ]
            : []),
          ['Temperature', battery.maxTempC !== null ? `${fmtNum(battery.maxTempC, 1)} °C` : 'Not reported'],
          ['Daily In / Out', `↑${fmtNum(energyToday.batteryChargeKwh, 1)} / ↓${fmtNum(energyToday.batteryDischargeKwh, 1)} kWh`],
        ],
      };
    }
    if (selected === 'inverter') {
      return {
        title: device.model || 'Hybrid Inverter',
        subtitle: `Inverter: ${device.runningStatus}`,
        color: isOffGrid ? 'var(--state-warn)' : 'var(--state-ok)',
        rows: [
          ['Rated Capacity', device.ratedPowerKw !== null ? `${device.ratedPowerKw} kW` : '—'],
          ['Temperature', device.inverterTempC !== null ? `${fmtNum(device.inverterTempC, 1)} °C` : '—'],
          ['DC Bus Voltage', device.busVoltageV !== null ? `${fmtNum(device.busVoltageV, 1)} V` : '—'],
          ['Wi-Fi Signal', device.wifiSignalPct !== null ? `${device.wifiSignalPct}%` : '—'],
          ['Firmware', device.firmware || '—'],
        ],
      };
    }
    if (selected === 'grid') {
      const pA = acGrid.phases[0];
      return {
        title: 'Utility Grid',
        subtitle: isOffGrid ? 'Mains Offline (EPS Active)' : powerFlow.gridStatus,
        color: powerFlow.gridDirection === 'exporting' ? 'var(--energy-export)' : 'var(--energy-import)',
        rows: [
          ['Active Flow', fmtPower(powerFlow.gridKw)],
          ['Voltage / Freq', `${fmtNum(pA?.voltageV, 1)} V · ${fmtNum(acGrid.frequencyHz, 2)} Hz`],
          ['Imported Today', `${fmtNum(energyToday.gridImportKwh, 2)} kWh`],
          ['Exported Today', `${fmtNum(energyToday.gridExportKwh, 2)} kWh`],
        ],
      };
    }
    return {
      title: isOffGrid ? 'House (EPS Backup)' : 'Household Consumption',
      subtitle: powerFlow.loadStatus,
      color: 'var(--energy-load)',
      rows: [
        ['Active Load', fmtPower(powerFlow.loadKw)],
        ['EPS Apparent Load', eps.apparentPowerVa !== null ? `${eps.apparentPowerVa} VA` : '—'],
        ['EPS Voltage / Freq', `${fmtNum(eps.voltageV, 1)} V · ${fmtNum(eps.frequencyHz, 2)} Hz`],
        ['Today Consumed', `${fmtNum(energyToday.loadConsumptionKwh, 2)} kWh`],
      ],
    };
  })();

  const nodeButtons: Array<{ id: SceneDeviceId; label: string; icon: typeof Sun; value: string; dot: string }> = [
    { id: 'solar', label: 'PV', icon: Sun, value: fmtPower(powerFlow.pvKw), dot: 'var(--energy-solar)' },
    { id: 'house', label: 'Home', icon: Home, value: powerFlow.loadKw >= 0.015 ? fmtPower(powerFlow.loadKw) : eps.apparentPowerVa ? `${eps.apparentPowerVa} VA` : fmtPower(0), dot: 'var(--energy-load)' },
    { id: 'battery', label: battery.socPct !== null ? `Bat ${Math.round(battery.socPct)}%` : 'Battery', icon: BatteryCharging, value: fmtPower(powerFlow.batteryKw), dot: 'var(--energy-battery)' },
    { id: 'grid', label: isOffGrid ? 'Grid Off' : 'Grid', icon: UtilityPole, value: fmtPower(powerFlow.gridKw), dot: powerFlow.gridDirection === 'exporting' ? 'var(--energy-export)' : 'var(--energy-import)' },
    { id: 'inverter', label: 'Inverter', icon: Cpu, value: device.inverterTempC !== null ? `${Math.round(device.inverterTempC)}°C` : device.runningStatus, dot: 'var(--state-ok)' },
  ];

  return (
    <div ref={stageRef} className="twin-stage">
      <div ref={hostRef} className="twin-canvas" aria-label="Interactive 3D architectural solar energy ecosystem" />

      {!modelsLoaded && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 5,
            display: 'grid',
            placeItems: 'center',
            pointerEvents: 'none',
            background: 'var(--bg-glass)',
            backdropFilter: 'blur(8px)',
            color: 'var(--ink-secondary)',
            fontSize: 'var(--text-sm)',
          }}
        >
          Loading 3D architectural model…
        </div>
      )}

      {/* ANCHORED 3D TELEMETRY LABELS */}
      {showLabels && (
        <div className="twin-labels" aria-hidden="true">
          {anchors.map((a) => {
            if (!a.visible) return null;
            const meta = anchorMeta[a.id];
            return (
              <button
                key={a.id}
                type="button"
                tabIndex={-1}
                className={`twin-anchor ${selected === a.id ? 'is-active' : ''}`}
                style={{ left: a.x, top: a.y }}
                onClick={() => handleSelect(selected === a.id ? null : a.id)}
              >
                <span className="twin-anchor__head">
                  <span className="kv-dot" style={{ background: meta.dot }} />
                  {meta.title}
                </span>
                <span className="twin-anchor__val">{meta.val}</span>
                <span className="twin-anchor__sub">{meta.sub}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* TOP-LEFT STATUS HUD */}
      <div className="twin-hud twin-hud--tl">
        <span className={`tag ${isReplay ? 'tag--load' : isOffline || isFault ? 'tag--danger' : isOffGrid ? 'tag--warn' : 'tag--ok'}`}>
          {!isOffline && !isFault && <span className="live-dot" aria-hidden="true" />}
          {isReplay ? 'Replay' : device.runningStatus}
        </span>
        {perf && (
          <span className="tag" style={{ textTransform: 'capitalize' }}>
            {lightingIcon}
            {perf.lighting}
            {envMode !== 'auto' ? ' (preview)' : ''}
          </span>
        )}
      </div>

      {/* TOP-RIGHT CONTROLS HUD */}
      <div className="twin-hud twin-hud--tr">
        <select
          className="twin-select"
          aria-label="Environment lighting mode"
          value={envMode}
          onChange={(e) => setEnvMode(e.target.value as EnvironmentMode)}
        >
          {ENV_OPTIONS.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="twin-ctrl"
          onClick={() => setCutaway((v) => !v)}
          aria-pressed={cutaway}
          title={cutaway ? 'Show solid battery enclosure' : 'Show transparent cutaway'}
          aria-label="Toggle battery cutaway"
        >
          {cutaway ? <Eye size={13} /> : <EyeOff size={13} />}
          <span className="twin-ctrl__label">Cutaway</span>
        </button>

        <button
          type="button"
          className="twin-ctrl"
          onClick={() => setShowLabels((v) => !v)}
          aria-pressed={showLabels}
          title="Toggle anchored 3D telemetry labels"
          aria-label="Toggle 3D labels"
        >
          <Tag size={13} />
        </button>

        <button
          type="button"
          className="twin-ctrl"
          onClick={() => handlePreset('topdown')}
          title="Top-down architectural view"
          aria-label="Top-down view"
        >
          Top
        </button>

        <button
          type="button"
          className="twin-ctrl"
          onClick={() => handlePreset('property')}
          title="Reset camera angle"
          aria-label="Reset camera"
        >
          <RotateCcw size={13} />
        </button>

        <select
          className="twin-select twin-select--quality"
          aria-label="3D graphics quality"
          value={quality}
          onChange={(e) => setQuality(e.target.value as QualityTier)}
        >
          {QUALITY_OPTIONS.map((q) => (
            <option key={q.id} value={q.id}>
              {q.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="twin-ctrl"
          onClick={() => setUse2D(true)}
          title="Switch to 2D electrical schematic"
          aria-label="Switch to 2D view"
        >
          2D
        </button>

        <button
          type="button"
          className="twin-ctrl"
          onClick={toggleFullscreen}
          title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen 3D view'}
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
        >
          {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </button>
      </div>

      {/* BOTTOM ACCESSIBLE NODE PICKER */}
      <div className="twin-hud twin-hud--bl" role="group" aria-label="Select 3D device to inspect">
        {nodeButtons.map((nb) => {
          const Icon = nb.icon;
          const active = selected === nb.id;
          return (
            <button
              key={nb.id}
              type="button"
              className={`twin-chip ${active ? 'is-active' : ''}`}
              aria-pressed={active}
              onClick={() => handleSelect(active ? null : nb.id)}
            >
              <span className="kv-dot" style={{ background: nb.dot }} />
              <Icon size={12} />
              <span>{nb.label}</span>
              <strong className="tabular">{nb.value}</strong>
            </button>
          );
        })}
      </div>

      {/* CONTEXTUAL DEVICE INSPECTOR OVERLAY */}
      {selectedDetail && (
        <aside className="twin-inspector" aria-live="polite">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 10 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 700 }}>
                <span className="kv-dot" style={{ background: selectedDetail.color }} />
                {selectedDetail.title}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                {selectedDetail.subtitle}
              </div>
            </div>
            <button
              type="button"
              className="btn btn--quiet"
              style={{ width: 28, height: 28 }}
              onClick={() => handleSelect(null)}
              aria-label="Close device inspector"
            >
              <X size={14} />
            </button>
          </div>
          <div className="kv-list">
            {selectedDetail.rows.map(([label, value]) => (
              <div key={label} className="kv-row" style={{ padding: '6px 0' }}>
                <span className="kv-label" style={{ fontSize: 12 }}>{label}</span>
                <span className="kv-value" style={{ fontSize: 12, whiteSpace: 'normal', textAlign: 'right' }}>{value}</span>
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}
