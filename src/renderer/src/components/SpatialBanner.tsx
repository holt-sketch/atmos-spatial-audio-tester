import React from 'react';
import type { BackendCapabilityReport } from '@shared/routing';

interface SpatialBannerProps {
  report: BackendCapabilityReport;
  unroutedHeightCount: number;
  onSwitchToSpatialSound: () => void;
  onOpenRouting: () => void;
  switching: boolean;
}

export const SpatialBanner: React.FC<SpatialBannerProps> = ({
  report,
  unroutedHeightCount,
  onSwitchToSpatialSound,
  onOpenRouting,
  switching
}) => {
  const heightsReachable =
    unroutedHeightCount === 0 &&
    (report.backend === 'windows-spatial-sound' || report.channels >= 12);

  if (heightsReachable) return null;

  return (
    <div className="spatial-banner" role="status">
      <div>
        <strong>HEIGHT CHANNELS ({unroutedHeightCount} UNROUTED):</strong>{' '}
        {report.spatialAudioAvailable ? (
          <>
            Current output ({report.channelLayoutLabel}) cannot reach overhead speakers (TFL, TFR,
            TRL, TRR). HDMI PCM is limited to 7.1 (8 ch) — switch to{' '}
            <strong>Windows Spatial Sound</strong> so Windows &amp; Dolby Access encode the 7.1.4
            bed to your AV receiver.
          </>
        ) : (
          <>
            Current output exposes {report.channels} channels; overhead speakers over HDMI require{' '}
            <strong>Windows Spatial Sound</strong>. Enable it in{' '}
            <span className="mono" style={{ color: '#fff' }}>
              Settings › System › Sound › Device › Spatial audio › Dolby Atmos for home theater
            </span>
            , then rescan.
          </>
        )}
      </div>

      <div className="spatial-banner-actions">
        {report.spatialAudioAvailable && report.backend !== 'windows-spatial-sound' && (
          <button
            className="btn btn-solid-amber btn-sm"
            onClick={onSwitchToSpatialSound}
            disabled={switching}
          >
            {switching ? 'Switching...' : 'Switch to Windows Spatial Sound'}
          </button>
        )}
        <button className="btn btn-sm" onClick={onOpenRouting}>
          Output Settings
        </button>
      </div>
    </div>
  );
};
