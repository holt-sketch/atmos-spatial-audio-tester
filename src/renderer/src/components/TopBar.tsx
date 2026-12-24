import React from 'react';
import type { BackendCapabilityReport } from '@shared/routing';

export type AppTab = 'speaker-id' | 'visualizer-3d' | 'routing';

interface TopBarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  isPlaying: boolean;
  playingLabel: string;
  onStop: () => void;
  report: BackendCapabilityReport;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  isPlaying,
  playingLabel,
  onStop,
  report
}) => {
  const heightsReady =
    (report.backend === 'windows-spatial-sound' && report.spatialIncludesHeights) ||
    report.channels >= 12;

  const backendShort =
    report.backend === 'windows-spatial-sound'
      ? 'SPATIAL SOUND'
      : report.backend === 'wasapi-exclusive'
        ? 'WASAPI EXCL'
        : report.backend === 'wasapi-shared'
          ? 'WASAPI SHARED'
          : 'WEB AUDIO';

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <img
          src="./assets/photos/app-icon.jpg"
          alt="Atmos Spatial Audio Tester"
          className="brand-mark"
        />
        <div>
          <div className="brand-title">Atmos Spatial Audio Tester</div>
          <div className="brand-sub">7.1.4 REFERENCE CALIBRATION • 6.0×6.0×2.8m</div>
        </div>
      </div>

      <nav className="nav-tabs" aria-label="Primary sections">
        <button
          className={`nav-tab ${activeTab === 'speaker-id' ? 'active' : ''}`}
          onClick={() => onSelectTab('speaker-id')}
        >
          <span className="mono" style={{ opacity: 0.6 }}>01</span>
          Speaker Identification
        </button>
        <button
          className={`nav-tab ${activeTab === 'visualizer-3d' ? 'active' : ''}`}
          onClick={() => onSelectTab('visualizer-3d')}
        >
          <span className="mono" style={{ opacity: 0.6 }}>02</span>
          3D Spatial Visualizer
        </button>
        <button
          className={`nav-tab ${activeTab === 'routing' ? 'active' : ''}`}
          onClick={() => onSelectTab('routing')}
        >
          <span className="mono" style={{ opacity: 0.6 }}>03</span>
          Output &amp; Routing
        </button>
      </nav>

      <div className="topbar-right">
        {isPlaying && (
          <div className="playing-badge" title="Active audio output">
            <span className="playing-pulse" />
            <span>PLAYING • {playingLabel}</span>
          </div>
        )}

        <button
          className="status-pill"
          onClick={() => onSelectTab('routing')}
          title="Click to configure audio backend and channel routing"
        >
          <span className={`status-dot ${heightsReady ? 'ok' : 'warn'}`} />
          <span>{backendShort}</span>
          <span style={{ color: 'var(--text-muted)' }}>|</span>
          <span style={{ color: heightsReady ? 'var(--ok-green)' : 'var(--accent-amber)' }}>
            {report.channels}ch @ {(report.sampleRate / 1000).toFixed(1)}kHz
          </span>
        </button>

        <button
          className={`stop-btn ${isPlaying ? 'armed' : ''}`}
          onClick={onStop}
          title="Stop all audio immediately (Space or Esc)"
        >
          ■ STOP
        </button>
      </div>
    </header>
  );
};
