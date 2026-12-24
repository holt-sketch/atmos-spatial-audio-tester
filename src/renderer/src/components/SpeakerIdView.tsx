import React from 'react';
import {
  ADJACENT_PAIR_PRESETS,
  DEFAULT_ROOM,
  SPEAKERS_714,
  SPEAKER_MAP,
  getAcousticDelayMs,
  getSpeakerDistanceMeters,
  type SpeakerDef,
  type SpeakerId
} from '@shared/speakers';
import {
  getUnroutedReason,
  type BackendCapabilityReport,
  type ChannelMap
} from '@shared/routing';
import type { MeterSnapshot, SpeakerTrimState, TestSignalType } from '@shared/dsp';

interface SpeakerIdViewProps {
  selectedSpeaker: SpeakerId;
  activeSpeakers: SpeakerId[];
  isPlaying: boolean;
  signalType: TestSignalType;
  sequenceRunning: boolean;
  channelMap: ChannelMap;
  report: BackendCapabilityReport;
  trims: Record<SpeakerId, SpeakerTrimState>;
  lfeCutoffHz: number;
  meters: MeterSnapshot;
  onClickSpeaker: (id: SpeakerId) => void;
  onSelectSignal: (sig: TestSignalType) => void;
  onToggleSequence: () => void;
  onPlayPair: (pair: [SpeakerId, SpeakerId]) => void;
  onUpdateTrim: (id: SpeakerId, trim: Partial<SpeakerTrimState>) => void;
  onChangeLfeCutoff: (hz: number) => void;
  onStop: () => void;
}

const SIGNAL_OPTIONS: { id: TestSignalType; label: string; note: string }[] = [
  { id: 'pink', label: 'Pink Noise', note: 'Reference -3 dB/oct calibration' },
  { id: 'white', label: 'White Noise', note: 'Flat HF dispersion check' },
  { id: 'voice-chime', label: 'Spoken ID', note: 'Voice announcement + chime' },
  { id: 'sweep', label: 'Log Sweep', note: '25 Hz–16 kHz (LFE <120 Hz)' },
  { id: 'sub-crossover', label: 'Sub X-Over', note: '20–200 Hz bass handoff sweep' },
  { id: 'tone-440', label: 'Ref Tone', note: '440 Hz (55 Hz on LFE)' }
];

// Map room coordinates (-3..+3m) to SVG viewport (600x600 with 60px margin)
function roomToSvg(x: number, z: number): { sx: number; sy: number } {
  const halfW = DEFAULT_ROOM.width / 2;
  const halfD = DEFAULT_ROOM.depth / 2;
  const pad = 64;
  const span = 600 - pad * 2; // 472
  return {
    sx: pad + ((x + halfW) / DEFAULT_ROOM.width) * span,
    sy: pad + ((z + halfD) / DEFAULT_ROOM.depth) * span
  };
}

function describeArc(
  cx: number,
  cy: number,
  radius: number,
  startAzimDeg: number,
  endAzimDeg: number
): string {
  // Azimuth 0° = straight up (-Y in SVG), +90° = right (+X), -90° = left (-X)
  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const a0 = toRad(startAzimDeg);
  const a1 = toRad(endAzimDeg);
  const x0 = cx + radius * Math.cos(a0);
  const y0 = cy + radius * Math.sin(a0);
  const x1 = cx + radius * Math.cos(a1);
  const y1 = cy + radius * Math.sin(a1);
  const largeArc = Math.abs(endAzimDeg - startAzimDeg) > 180 ? 1 : 0;
  const sweep = endAzimDeg >= startAzimDeg ? 1 : 0;
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${radius} ${radius} 0 ${largeArc} ${sweep} ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

export const SpeakerIdView: React.FC<SpeakerIdViewProps> = ({
  selectedSpeaker,
  activeSpeakers,
  isPlaying,
  signalType,
  sequenceRunning,
  channelMap,
  report,
  trims,
  lfeCutoffHz,
  meters,
  onClickSpeaker,
  onSelectSignal,
  onToggleSequence,
  onPlayPair,
  onUpdateTrim,
  onChangeLfeCutoff,
  onStop
}) => {
  const sp: SpeakerDef = SPEAKER_MAP[selectedSpeaker];
  const assignedOutput = channelMap[selectedSpeaker];
  const isUnrouted = assignedOutput === null;
  const distM = getSpeakerDistanceMeters(sp);
  const distFt = distM * 3.28084;
  const delayMs = getAcousticDelayMs(distM);
  const spTrim = trims[selectedSpeaker];

  const center = roomToSvg(0, 0);

  return (
    <div className="main-workspace">
      {/* Left: Square Top-Down Calibration Room Plan */}
      <div className="stage-pane" style={{ alignItems: 'center', justifyContent: 'center', padding: 18 }}>
        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 14,
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            fontFamily: 'var(--font-mono)',
            fontSize: 10.5,
            color: 'var(--text-secondary)'
          }}
        >
          <span style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
            TOP-DOWN ACOUSTIC PLAN • 6.0m × 6.0m × 2.8m
          </span>
          <span>
            <span style={{ color: 'var(--accent-amber)' }}>■</span> EAR LEVEL (7)
          </span>
          <span>
            <span style={{ color: 'var(--overhead-ice)' }}>●</span> OVERHEAD CEILING (4 • 37° ELEV)
          </span>
          <span>
            <span style={{ color: '#c48f45' }}>◆</span> LFE SUBWOOFER
          </span>
        </div>

        <svg
          viewBox="0 0 600 600"
          style={{
            width: 'min(100%, 640px)',
            height: 'min(100%, 640px)',
            maxHeight: 'calc(100vh - 210px)'
          }}
          role="img"
          aria-label="7.1.4 Top-down speaker layout"
        >
          <defs>
            <radialGradient id="amberGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffad3b" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#ffad3b" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="iceGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#6ec8ff" stopOpacity="0.45" />
              <stop offset="100%" stopColor="#6ec8ff" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Outer Room Boundary (6.0m x 6.0m) */}
          <rect
            x="64"
            y="64"
            width="472"
            height="472"
            fill="#0b0d12"
            stroke="#2b313e"
            strokeWidth="1.5"
          />

          {/* 1-meter acoustic grid */}
          {[1, 2, 3, 4, 5].map((m) => {
            const p = 64 + (m / 6) * 472;
            return (
              <g key={m}>
                <line x1={p} y1={64} x2={p} y2={536} stroke="#161a23" strokeWidth="1" />
                <line x1={64} y1={p} x2={536} y2={p} stroke="#161a23" strokeWidth="1" />
              </g>
            );
          })}

          {/* Crosshairs through listener */}
          <line x1={center.sx} y1={64} x2={center.sx} y2={536} stroke="#1f2532" strokeDasharray="4 4" />
          <line x1={64} y1={center.sy} x2={536} y2={center.sy} stroke="#1f2532" strokeDasharray="4 4" />

          {/* Concentric distance reference rings (1.5m, 2.5m) */}
          <circle cx={center.sx} cy={center.sy} r={118} fill="none" stroke="#181c26" strokeWidth="1" />
          <circle cx={center.sx} cy={center.sy} r={196} fill="none" stroke="#1c212d" strokeWidth="1" strokeDasharray="3 4" />

          {/* Recommended Dolby / ITU angle arcs */}
          {SPEAKERS_714.map((s) => {
            if (!s.recommendedArc) return null;
            const r = s.layer === 'overhead' ? 148 : 206;
            const color = s.layer === 'overhead' ? 'rgba(110,200,255,0.22)' : 'rgba(255,173,59,0.22)';
            return (
              <path
                key={`arc-${s.id}`}
                d={describeArc(center.sx, center.sy, r, s.recommendedArc.minDeg, s.recommendedArc.maxDeg)}
                fill="none"
                stroke={color}
                strokeWidth="4"
                strokeLinecap="butt"
              />
            );
          })}

          {/* Front Wall & Reference Cinema Display (TV) */}
          <rect x="218" y="66" width="164" height="10" fill="#181d27" stroke="#3c4558" strokeWidth="1" />
          <line x1="226" y1="71" x2="374" y2="71" stroke="#687691" strokeWidth="1.5" />
          <text
            x="300"
            y="53"
            textAnchor="middle"
            fill="#6c768a"
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
            letterSpacing="2"
          >
            FRONT WALL • REFERENCE DISPLAY (0°)
          </text>

          {/* Listener Seat Marker at Center (0, 1.1m, 0) */}
          <g transform={`translate(${center.sx}, ${center.sy})`}>
            <circle r="24" fill="rgba(255,173,59,0.04)" stroke="#2c3342" strokeWidth="1" />
            {/* Stylized cinema seat outline */}
            <rect x="-14" y="-8" width="28" height="20" rx="2" fill="#151922" stroke="#535f76" strokeWidth="1.2" />
            <rect x="-17" y="-4" width="4" height="14" fill="#1c212d" stroke="#454f63" strokeWidth="1" />
            <rect x="13" y="-4" width="4" height="14" fill="#1c212d" stroke="#454f63" strokeWidth="1" />
            <rect x="-12" y="10" width="24" height="5" fill="#1c212d" stroke="#535f76" strokeWidth="1" />
            {/* Head/ears facing front (-Y) */}
            <circle cx="0" cy="-2" r="5" fill="#232936" stroke="#ffad3b" strokeWidth="1" />
            <path d="M -3 -7 L 0 -11 L 3 -7" fill="none" stroke="#ffad3b" strokeWidth="1.2" />
            <text
              x="0"
              y="36"
              textAnchor="middle"
              fill="#7c879b"
              fontSize="9"
              fontFamily="IBM Plex Mono, monospace"
            >
              MLP 1.1m
            </text>
          </g>

          {/* Rays from listener to active speakers */}
          {SPEAKERS_714.map((s) => {
            const isActive = isPlaying && activeSpeakers.includes(s.id);
            if (!isActive) return null;
            const pos = roomToSvg(s.position.x, s.position.z);
            return (
              <line
                key={`ray-${s.id}`}
                x1={center.sx}
                y1={center.sy}
                x2={pos.sx}
                y2={pos.sy}
                stroke={s.layer === 'overhead' ? '#6ec8ff' : '#ffad3b'}
                strokeWidth="1.5"
                strokeDasharray="4 3"
                opacity="0.7"
              />
            );
          })}

          {/* Interactive Speaker Nodes */}
          {SPEAKERS_714.map((s) => {
            const pos = roomToSvg(s.position.x, s.position.z);
            const isSelected = selectedSpeaker === s.id;
            const isActive = isPlaying && activeSpeakers.includes(s.id);
            const outIdx = channelMap[s.id];
            const unrouted = outIdx === null;
            const isOverhead = s.layer === 'overhead';
            const isLfe = s.layer === 'lfe';

            // Angle facing the listener center
            const angleToCenter =
              (Math.atan2(center.sy - pos.sy, center.sx - pos.sx) * 180) / Math.PI + 90;

            const strokeColor = isActive
              ? isOverhead
                ? '#6ec8ff'
                : '#ffad3b'
              : isSelected
                ? '#ffffff'
                : unrouted
                  ? '#5a3438'
                  : isOverhead
                    ? '#4389b5'
                    : '#4b5569';

            const meterDb = meters[s.id]?.rmsDb ?? -96;
            const liveLevel = Math.max(0, Math.min(1, (meterDb + 60) / 60));

            return (
              <g
                key={s.id}
                transform={`translate(${pos.sx}, ${pos.sy})`}
                onClick={() => onClickSpeaker(s.id)}
                style={{ cursor: 'pointer' }}
              >
                {/* Live acoustic glow halo */}
                {isActive && (
                  <circle
                    r={28 + liveLevel * 18}
                    fill={isOverhead ? 'url(#iceGlow)' : 'url(#amberGlow)'}
                  />
                )}

                {/* Speaker enclosure symbol */}
                {isOverhead ? (
                  <g>
                    <circle
                      r="17"
                      fill={isActive ? 'rgba(110,200,255,0.22)' : '#101620'}
                      stroke={strokeColor}
                      strokeWidth={isActive || isSelected ? 2 : 1.3}
                      strokeDasharray={unrouted ? '3 2' : undefined}
                    />
                    <circle r="9" fill="none" stroke={strokeColor} strokeWidth="1" opacity="0.7" />
                    <circle r="3" fill={isActive ? '#6ec8ff' : '#3a627d'} />
                  </g>
                ) : isLfe ? (
                  <g>
                    <rect
                      x="-17"
                      y="-17"
                      width="34"
                      height="34"
                      fill={isActive ? 'rgba(255,173,59,0.2)' : '#141310'}
                      stroke={strokeColor}
                      strokeWidth={isActive || isSelected ? 2 : 1.3}
                      strokeDasharray={unrouted ? '3 2' : undefined}
                    />
                    <circle r="10" fill="#090a0d" stroke={strokeColor} strokeWidth="1.2" />
                    <circle r="4" fill={isActive ? '#ffad3b' : '#5e4b2c'} />
                  </g>
                ) : (
                  <g transform={`rotate(${angleToCenter})`}>
                    {/* Realistic rectangular cabinet oriented toward listener */}
                    <rect
                      x="-16"
                      y="-11"
                      width="32"
                      height="22"
                      fill={isActive ? 'rgba(255,173,59,0.22)' : '#131720'}
                      stroke={strokeColor}
                      strokeWidth={isActive || isSelected ? 2 : 1.3}
                      strokeDasharray={unrouted ? '3 2' : undefined}
                    />
                    {/* Front baffle & driver */}
                    <line x1="-13" y1="11" x2="13" y2="11" stroke={isActive ? '#ffad3b' : '#8a96ad'} strokeWidth="2.2" />
                    <circle cx="0" cy="0" r="4.5" fill="#090b0f" stroke={strokeColor} strokeWidth="1" />
                  </g>
                )}

                {/* Channel Label + Azimuth + Output # */}
                {(() => {
                  const labelAbove =
                    s.id === 'FL' ||
                    s.id === 'FC' ||
                    s.id === 'FR' ||
                    s.id === 'TRL' ||
                    s.id === 'TRR';
                  const yMain = labelAbove ? -23 : 29;
                  const ySub = labelAbove ? -34 : 40;
                  return (
                    <>
                      <text
                        x="0"
                        y={yMain}
                        textAnchor="middle"
                        fill={isActive ? (isOverhead ? '#8ad6ff' : '#ffad3b') : '#eceef2'}
                        fontSize="11"
                        fontWeight="600"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {s.shortLabel}
                      </text>
                      <text
                        x="0"
                        y={ySub}
                        textAnchor="middle"
                        fill={unrouted ? '#e5484d' : '#7a8599'}
                        fontSize="9"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        {unrouted
                          ? 'NO OUTPUT'
                          : `CH ${outIdx + 1} • ${s.azimuthDeg > 0 ? `+${s.azimuthDeg}` : s.azimuthDeg}°`}
                      </text>
                    </>
                  );
                })()}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Right: Precision Calibration Inspector */}
      <aside className="inspector-pane">
        {/* Selected Speaker Hardware Photographic Plate */}
        <div className="inspector-section">
          <div className="photo-plate">
            <img src={sp.photoPath} alt={sp.name} />
            <div className="photo-plate-overlay">
              <div className="photo-plate-kicker">
                {sp.layer === 'overhead'
                  ? 'OVERHEAD CEILING • 37° ELEV'
                  : sp.layer === 'lfe'
                    ? `SUBWOOFER • LP < ${lfeCutoffHz} Hz`
                    : 'EAR-LEVEL BED • 0° ELEV'}
              </div>
              <div className="photo-plate-title">
                {sp.name} ({sp.shortLabel})
              </div>
            </div>
          </div>

          <div className="kv-grid">
            <div className="kv-cell">
              <div className="kv-label">Hardware Output</div>
              <div className={`kv-value ${isUnrouted ? 'danger' : 'amber'}`}>
                {isUnrouted ? 'NO OUTPUT / UNROUTED' : `OUTPUT #${assignedOutput + 1}`}
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Azimuth / Elev</div>
              <div className="kv-value">
                {sp.azimuthDeg > 0 ? `+${sp.azimuthDeg}°` : `${sp.azimuthDeg}°`} / {sp.elevationDeg}°
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Distance to MLP</div>
              <div className="kv-value">
                {distM.toFixed(2)} m ({distFt.toFixed(1)} ft)
              </div>
            </div>
            <div className="kv-cell">
              <div className="kv-label">Acoustic Delay</div>
              <div className="kv-value">{delayMs.toFixed(2)} ms</div>
            </div>
          </div>

          <div
            style={{
              marginTop: 8,
              padding: '6px 8px',
              background: 'var(--bg-input)',
              border: '1px solid var(--border-hairline)',
              fontFamily: 'var(--font-mono)',
              fontSize: 10,
              color: 'var(--text-secondary)'
            }}
          >
            <div>WIN MASK: <span style={{ color: 'var(--text-primary)' }}>{sp.windowsChannelName}</span></div>
            <div style={{ marginTop: 2 }}>
              SPATIAL: <span style={{ color: 'var(--overhead-ice)' }}>{sp.spatialObjectName}</span>
            </div>
          </div>

          {isUnrouted && (
            <div
              style={{
                marginTop: 8,
                padding: '8px 9px',
                background: 'var(--danger-red-dim)',
                border: '1px solid rgba(229,72,77,0.45)',
                fontSize: 11.5,
                color: '#ffb4b7'
              }}
            >
              <strong>NO OUTPUT / UNROUTED:</strong> {getUnroutedReason(sp.id, report)}
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            <button
              className="btn btn-solid-amber"
              style={{ flex: 1 }}
              disabled={isUnrouted}
              onClick={() => onClickSpeaker(sp.id)}
            >
              ▶ Play {sp.shortLabel}
            </button>
            <button
              className={`btn ${sequenceRunning ? 'btn-amber' : ''}`}
              onClick={onToggleSequence}
              title="Automatically step through every routed channel"
            >
              {sequenceRunning ? '■ Stop Seq' : '↻ Sequence'}
            </button>
            <button className="btn" onClick={onStop} title="Stop (Space / Esc)">
              ■
            </button>
          </div>
        </div>

        {/* Test Signal Generator */}
        <div className="inspector-section">
          <div className="section-header">
            <span className="section-title">Test Signal Generator</span>
            <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
              STRICT ISOLATION
            </span>
          </div>
          <div className="seg-group">
            {SIGNAL_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                className={`seg-btn ${signalType === opt.id ? 'active' : ''}`}
                onClick={() => onSelectSignal(opt.id)}
                title={opt.note}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* LFE Low-Pass Filter Cutoff */}
          <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="kv-label">LFE Band-Limit (24 dB/oct LP)</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {[80, 100, 120].map((hz) => (
                <button
                  key={hz}
                  className={`btn btn-sm ${lfeCutoffHz === hz ? 'btn-amber' : ''}`}
                  onClick={() => onChangeLfeCutoff(hz)}
                >
                  {hz} Hz
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Pro Calibration: Per-Speaker Trim & Polarity Check */}
        <div className="inspector-section">
          <div className="section-header">
            <span className="section-title">{sp.shortLabel} Calibration Trim &amp; Polarity</span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--accent-amber)' }}>
              {spTrim.gainDb > 0 ? `+${spTrim.gainDb.toFixed(1)}` : spTrim.gainDb.toFixed(1)} dB
            </span>
          </div>
          <input
            type="range"
            min={-12}
            max={6}
            step={0.5}
            value={spTrim.gainDb}
            onChange={(e) => onUpdateTrim(sp.id, { gainDb: parseFloat(e.target.value) })}
          />
          <div style={{ display: 'flex', gap: 6, marginTop: 9 }}>
            <button
              className={`btn btn-sm ${spTrim.invertPolarity ? 'btn-amber' : ''}`}
              style={{ flex: 1 }}
              onClick={() => onUpdateTrim(sp.id, { invertPolarity: !spTrim.invertPolarity })}
              title="Invert phase 180° to diagnose reversed speaker wiring"
            >
              Ø Polarity: {spTrim.invertPolarity ? 'INVERTED (180°)' : 'NORMAL (0°)'}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => onUpdateTrim(sp.id, { gainDb: 0, invertPolarity: false, muted: false })}
            >
              Reset
            </button>
          </div>
        </div>

        {/* Adjacent Pair Timbre & Phase Check */}
        <div className="inspector-section">
          <div className="section-header">
            <span className="section-title">Adjacent Pair Phase / Timbre Check</span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {ADJACENT_PAIR_PRESETS.map((pair) => {
              const canPlay =
                channelMap[pair.speakers[0]] !== null && channelMap[pair.speakers[1]] !== null;
              return (
                <button
                  key={pair.id}
                  className="btn btn-sm mono"
                  disabled={!canPlay}
                  title={pair.description}
                  onClick={() => onPlayPair(pair.speakers)}
                >
                  {pair.label}
                </button>
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
};
