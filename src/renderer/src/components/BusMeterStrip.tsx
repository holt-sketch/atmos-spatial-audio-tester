import React, { useEffect, useRef } from 'react';
import { SPEAKERS_714, SPEAKER_IDS, type SpeakerId } from '@shared/speakers';
import type { MeterSnapshot } from '@shared/dsp';
import type { ChannelMap } from '@shared/routing';

interface BusMeterStripProps {
  meters: MeterSnapshot;
  channelMap: ChannelMap;
  activeSpeakers: SpeakerId[];
  isPlaying: boolean;
  masterVolume: number;
  masterMuted: boolean;
  onChangeMasterVolume: (vol: number) => void;
  onToggleMasterMute: () => void;
  onClickChannel: (speaker: SpeakerId) => void;
}

function dbToPercent(db: number): number {
  if (db <= -60) return 0;
  if (db >= 0) return 100;
  return ((db + 60) / 60) * 100;
}

export const BusMeterStrip: React.FC<BusMeterStripProps> = ({
  meters,
  channelMap,
  activeSpeakers,
  isPlaying,
  masterVolume,
  masterMuted,
  onChangeMasterVolume,
  onToggleMasterMute,
  onClickChannel
}) => {
  // Maintain decaying peak-hold per channel
  const peakHoldRef = useRef<Record<SpeakerId, number>>(
    Object.fromEntries(SPEAKER_IDS.map((id) => [id, -96])) as Record<SpeakerId, number>
  );

  useEffect(() => {
    for (const id of SPEAKER_IDS) {
      const currPeak = meters[id]?.peakDb ?? -96;
      const held = peakHoldRef.current[id];
      if (currPeak >= held) {
        peakHoldRef.current[id] = currPeak;
      } else {
        peakHoldRef.current[id] = Math.max(-96, held - 1.2);
      }
    }
  }, [meters]);

  return (
    <footer className="bus-strip" aria-label="12-channel live output bus meter">
      <div className="bus-master-col">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="section-title">MASTER BUS</span>
          <span className="mono" style={{ fontSize: 11, color: masterMuted ? 'var(--danger-red)' : 'var(--accent-amber)' }}>
            {masterMuted ? 'MUTE' : `${Math.round(masterVolume * 100)}%`}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={masterVolume}
          onChange={(e) => onChangeMasterVolume(parseFloat(e.target.value))}
          aria-label="Master Volume"
        />
        <div style={{ display: 'flex', gap: 5 }}>
          <button
            className={`btn btn-sm ${masterMuted ? 'btn-amber' : ''}`}
            style={{ flex: 1 }}
            onClick={onToggleMasterMute}
          >
            {masterMuted ? 'UNMUTE' : 'MUTE'}
          </button>
          <span
            className="mono"
            style={{
              fontSize: 9.5,
              color: 'var(--text-muted)',
              display: 'flex',
              alignItems: 'center'
            }}
          >
            dBFS
          </span>
        </div>
      </div>

      <div className="bus-channels">
        {SPEAKERS_714.map((sp) => {
          const m = meters[sp.id] ?? { rmsDb: -96, peakDb: -96 };
          const rmsPct = dbToPercent(m.rmsDb);
          const peakPct = dbToPercent(peakHoldRef.current[sp.id]);
          const unrouted = channelMap[sp.id] === null;
          const isActive = isPlaying && activeSpeakers.includes(sp.id);
          const isOverhead = sp.layer === 'overhead';
          const barColor =
            m.peakDb > -1.5
              ? '#e5484d'
              : isOverhead
                ? '#6ec8ff'
                : '#ffad3b';

          return (
            <div
              key={sp.id}
              className={`meter-col ${isActive ? 'active' : ''} ${unrouted ? 'unrouted' : ''}`}
              onClick={() => onClickChannel(sp.id)}
              title={
                unrouted
                  ? `${sp.name} — UNROUTED`
                  : `${sp.name} (Output #${(channelMap[sp.id] ?? 0) + 1}) — Click to test`
              }
            >
              <div className="meter-bar-track">
                <div
                  className="meter-bar-fill"
                  style={{
                    height: `${rmsPct.toFixed(1)}%`,
                    background: barColor
                  }}
                />
                {peakPct > 2 && (
                  <div
                    className="meter-peak-line"
                    style={{ bottom: `${Math.min(98, peakPct).toFixed(1)}%` }}
                  />
                )}
              </div>
              <div className={`meter-label ${isOverhead ? 'overhead' : ''}`}>{sp.shortLabel}</div>
              <div className="meter-db">
                {unrouted ? 'OFF' : m.rmsDb <= -72 ? '-∞' : `${m.rmsDb.toFixed(0)}`}
              </div>
            </div>
          );
        })}
      </div>
    </footer>
  );
};
