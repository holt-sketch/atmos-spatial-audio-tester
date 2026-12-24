import React, { useState } from 'react';
import { SPEAKERS_714, type SpeakerId } from '@shared/speakers';
import {
  CHANNEL_MAP_PRESETS,
  validateChannelMap,
  type AudioBackendId,
  type AudioDeviceInfo,
  type BackendCapabilityReport,
  type ChannelMap,
  type ChannelMapPresetId
} from '@shared/routing';

interface OutputRoutingViewProps {
  report: BackendCapabilityReport;
  devices: AudioDeviceInfo[];
  channelMap: ChannelMap;
  masterVolume: number;
  masterMuted: boolean;
  errorMessage: string | null;
  activeSpeakers: SpeakerId[];
  isPlaying: boolean;
  onSelectBackendDevice: (backend: AudioBackendId, deviceId: string) => void;
  onRescanDevices: () => void;
  onAssignSpeaker: (speaker: SpeakerId, outputIdx: number | null) => void;
  onApplyPreset: (preset: ChannelMapPresetId) => void;
  onTestSpeaker: (speaker: SpeakerId) => void;
  onChangeMasterVolume: (vol: number) => void;
  onToggleMasterMute: () => void;
  onCopyDiagnostics: () => Promise<void>;
}

const BACKENDS: { id: AudioBackendId; label: string; desc: string }[] = [
  {
    id: 'windows-spatial-sound',
    label: 'Windows Spatial Sound (ISpatialAudioClient — 12 Static Objects)',
    desc: 'Required for 7.1.4 height speakers over HDMI to an AV receiver. Windows & Dolby Access encode Atmos.'
  },
  {
    id: 'wasapi-shared',
    label: 'Native WASAPI Shared (Endpoint Mix Format)',
    desc: 'Exact Windows channel mask and sample rate (up to 7.1 / 8 ch over HDMI).'
  },
  {
    id: 'wasapi-exclusive',
    label: 'Native WASAPI Exclusive (12ch / 8ch Direct PCM)',
    desc: 'Bit-exact direct output for multichannel USB / PCIe audio interfaces with 12+ physical outputs.'
  },
  {
    id: 'web-audio',
    label: 'Web Audio (Chromium WASAPI Shared Fallback)',
    desc: 'Discrete multichannel up to Windows speaker config (max 7.1 / 8 ch in Windows channel-mask order).'
  }
];

export const OutputRoutingView: React.FC<OutputRoutingViewProps> = ({
  report,
  devices,
  channelMap,
  masterVolume,
  masterMuted,
  errorMessage,
  activeSpeakers,
  isPlaying,
  onSelectBackendDevice,
  onRescanDevices,
  onAssignSpeaker,
  onApplyPreset,
  onTestSpeaker,
  onChangeMasterVolume,
  onToggleMasterMute,
  onCopyDiagnostics
}) => {
  const [copied, setCopied] = useState(false);
  const validation = validateChannelMap(channelMap, report.channels);

  const handleCopy = async () => {
    await onCopyDiagnostics();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const outputOptions = Array.from({ length: report.channels }, (_, i) => i);

  return (
    <div className="routing-page">
      {/* Left Column: Backend, Device, Capability Report, Master & Honest Architecture Note */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Backend & Device Selection */}
        <div className="hw-panel">
          <div className="hw-panel-header">
            <span className="section-title">Audio Output Backend &amp; Device</span>
            <button className="btn btn-sm" onClick={onRescanDevices}>
              ↻ Rescan
            </button>
          </div>
          <div className="hw-panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div className="kv-label" style={{ marginBottom: 5 }}>Output Backend</div>
              <select
                className="hw-select"
                value={report.backend}
                onChange={(e) =>
                  onSelectBackendDevice(e.target.value as AudioBackendId, report.deviceId)
                }
              >
                {BACKENDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
                {BACKENDS.find((b) => b.id === report.backend)?.desc}
              </div>
            </div>

            <div>
              <div className="kv-label" style={{ marginBottom: 5 }}>Windows Playback Device</div>
              <select
                className="hw-select"
                value={report.deviceId}
                onChange={(e) => onSelectBackendDevice(report.backend, e.target.value)}
              >
                {devices.length === 0 ? (
                  <option value="default">{report.deviceName}</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.isDefault ? '★ ' : ''}
                      {d.name} ({d.channels}ch • {(d.sampleRate / 1000).toFixed(1)}kHz
                      {d.spatialAudioSupported ? ' • Spatial OK' : ''})
                    </option>
                  ))
                )}
              </select>
            </div>

            {errorMessage && (
              <div
                style={{
                  padding: '8px 10px',
                  background: 'var(--danger-red-dim)',
                  border: '1px solid rgba(229,72,77,0.5)',
                  color: '#ffb4b7',
                  fontSize: 11.5
                }}
              >
                <strong>OUTPUT ERROR:</strong> {errorMessage}
              </div>
            )}

            {/* Master Volume & Mute */}
            <div style={{ borderTop: '1px solid var(--border-hairline)', paddingTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="kv-label">Master Output Level</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--accent-amber)' }}>
                    {masterMuted ? 'MUTED' : `${Math.round(masterVolume * 100)}%`}
                  </span>
                  <button
                    className={`btn btn-sm ${masterMuted ? 'btn-amber' : ''}`}
                    onClick={onToggleMasterMute}
                  >
                    {masterMuted ? 'Unmute' : 'Mute'}
                  </button>
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={masterVolume}
                onChange={(e) => onChangeMasterVolume(parseFloat(e.target.value))}
              />
            </div>
          </div>
        </div>

        {/* Live Capability Report */}
        <div className="hw-panel">
          <div className="hw-panel-header">
            <span className="section-title">Endpoint Capability Report</span>
            <button className="btn btn-sm btn-amber" onClick={handleCopy}>
              {copied ? '✓ Copied JSON' : 'Copy Diagnostics'}
            </button>
          </div>
          <div className="hw-panel-body">
            <div className="kv-grid">
              <div className="kv-cell">
                <div className="kv-label">Exposed Channels</div>
                <div className={`kv-value ${report.channels >= 12 ? 'amber' : ''}`}>
                  {report.channels} Channels
                </div>
              </div>
              <div className="kv-cell">
                <div className="kv-label">Sample Rate</div>
                <div className="kv-value">{report.sampleRate} Hz</div>
              </div>
              <div className="kv-cell" style={{ gridColumn: 'span 2' }}>
                <div className="kv-label">Device Channel Layout</div>
                <div className="kv-value">{report.channelLayoutLabel}</div>
              </div>
              <div className="kv-cell">
                <div className="kv-label">Windows Spatial Sound</div>
                <div className={`kv-value ${report.spatialAudioAvailable ? 'amber' : 'danger'}`}>
                  {report.spatialAudioAvailable ? 'AVAILABLE' : 'OFF / UNAVAILABLE'}
                </div>
              </div>
              <div className="kv-cell">
                <div className="kv-label">Native Height Bed</div>
                <div className={`kv-value ${report.spatialIncludesHeights ? 'ice' : 'danger'}`}>
                  {report.spatialIncludesHeights ? '4 HEIGHTS ACTIVE' : 'NOT EXPOSED'}
                </div>
              </div>
            </div>

            <div
              style={{
                marginTop: 10,
                padding: '9px 10px',
                background: 'var(--bg-input)',
                border: '1px solid var(--border-hairline)',
                fontSize: 11,
                color: 'var(--text-secondary)',
                lineHeight: 1.5
              }}
            >
              <strong style={{ color: 'var(--text-primary)' }}>Signal Path Transparency:</strong>{' '}
              This app generates discrete 12-channel PCM audio and feeds either WASAPI or 12 static
              Windows Spatial Sound bed objects (FL..TBR). It does not synthesize a proprietary
              Dolby Atmos bitstream directly — when Windows Spatial Sound is active,{' '}
              <strong>Windows and the Dolby Access app perform the Atmos encoding</strong> for your
              HDMI AV receiver.
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Strict 1-to-1 Channel Map Matrix */}
      <div className="hw-panel">
        <div className="hw-panel-header">
          <div>
            <span className="section-title">7.1.4 Discrete Channel Map Matrix</span>
            <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)', marginLeft: 10 }}>
              1-TO-1 STRICT ROUTING • NO SHARED OUTPUTS
            </span>
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            {(['windows-mask', 'smpte-itu', 'film'] as ChannelMapPresetId[]).map((presetId) => (
              <button
                key={presetId}
                className="btn btn-sm"
                title={CHANNEL_MAP_PRESETS[presetId].description}
                onClick={() => onApplyPreset(presetId)}
              >
                {presetId === 'windows-mask'
                  ? 'Windows Mask'
                  : presetId === 'smpte-itu'
                    ? 'SMPTE / ITU'
                    : 'Film'}
              </button>
            ))}
          </div>
        </div>

        <div className="hw-panel-body" style={{ padding: 0 }}>
          {!validation.valid && (
            <div
              style={{
                margin: 12,
                padding: '8px 10px',
                background: 'var(--danger-red-dim)',
                border: '1px solid rgba(229,72,77,0.5)',
                color: '#ffb4b7',
                fontSize: 11.5
              }}
            >
              {validation.errors.map((e, i) => (
                <div key={i}>• {e}</div>
              ))}
            </div>
          )}

          <table className="matrix-table">
            <thead>
              <tr>
                <th>Speaker</th>
                <th>Layer</th>
                <th>Windows Channel / Spatial Object</th>
                <th>Assigned Hardware Output</th>
                <th style={{ width: 90, textAlign: 'right' }}>Verify</th>
              </tr>
            </thead>
            <tbody>
              {SPEAKERS_714.map((sp) => {
                const assigned = channelMap[sp.id];
                const isUnrouted = assigned === null;
                const isTesting = isPlaying && activeSpeakers.includes(sp.id);

                return (
                  <tr key={sp.id}>
                    <td>
                      <span
                        style={{
                          fontWeight: 600,
                          color: sp.layer === 'overhead' ? 'var(--overhead-ice)' : 'var(--text-primary)'
                        }}
                      >
                        {sp.shortLabel}
                      </span>{' '}
                      <span style={{ color: 'var(--text-secondary)', fontFamily: 'var(--font-sans)' }}>
                        {sp.name}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`tag ${
                          sp.layer === 'overhead' ? 'overhead' : sp.layer === 'lfe' ? 'lfe' : ''
                        }`}
                      >
                        {sp.layer === 'overhead' ? 'OVERHEAD' : sp.layer === 'lfe' ? 'LFE <120Hz' : 'EAR BED'}
                      </span>
                    </td>
                    <td style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      <div>{sp.windowsChannelName}</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: 9.5 }}>
                        {sp.spatialObjectName}
                      </div>
                    </td>
                    <td>
                      <select
                        className="hw-select"
                        style={{
                          width: 170,
                          borderColor: isUnrouted ? 'rgba(229,72,77,0.45)' : undefined
                        }}
                        value={assigned === null ? 'unrouted' : String(assigned)}
                        onChange={(e) => {
                          const v = e.target.value;
                          onAssignSpeaker(sp.id, v === 'unrouted' ? null : Number(v));
                        }}
                      >
                        <option value="unrouted">— UNROUTED —</option>
                        {outputOptions.map((idx) => (
                          <option key={idx} value={String(idx)}>
                            Output #{idx + 1}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        className={`btn btn-sm ${isTesting ? 'btn-solid-amber' : 'btn-amber'}`}
                        disabled={isUnrouted}
                        onClick={() => onTestSpeaker(sp.id)}
                      >
                        {isTesting ? 'PLAYING' : 'TEST'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {report.backend === 'web-audio' && (
            <div
              style={{
                padding: '10px 14px',
                borderTop: '1px solid var(--border-hairline)',
                fontSize: 11,
                color: 'var(--text-muted)'
              }}
            >
              Note: Chromium discrete 8-channel Web Audio defaults to Windows channel-mask order
              (FL, FR, FC, LFE, SBL, SBR, SL, SR — outputs 5/6 are Rears, 7/8 are Sides). Click{' '}
              <strong style={{ color: 'var(--text-secondary)' }}>TEST</strong> on each row to
              confirm physical speaker routing.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
