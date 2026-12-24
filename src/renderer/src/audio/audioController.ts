import {
  SPEAKER_IDS,
  SPEAKER_MAP,
  type SpeakerId
} from '@shared/speakers';
import {
  buildChannelMapFromPreset,
  type AudioBackendId,
  type AudioDeviceInfo,
  type BackendCapabilityReport,
  type ChannelMap,
  type ChannelMapPresetId
} from '@shared/routing';
import type { MeterSnapshot, SpeakerTrimState, TestSignalType } from '@shared/dsp';
import type { SpatialSceneId } from '@shared/scenes';
import type { SpeakerGainMap } from '@shared/vbap';

export interface AudioControllerListeners {
  onMeters: (snapshot: MeterSnapshot) => void;
  onReportChange: (report: BackendCapabilityReport) => void;
  onDevicesChange: (devices: AudioDeviceInfo[]) => void;
  onError: (message: string | null) => void;
}

function createSilentMeters(): MeterSnapshot {
  return Object.fromEntries(
    SPEAKER_IDS.map((id) => [id, { rmsDb: -96, peakDb: -96 }])
  ) as MeterSnapshot;
}

/**
 * Unified Audio Controller bridging:
 * 1. Native Windows Helper (Windows Spatial Sound ISpatialAudioClient, WASAPI Shared, WASAPI Exclusive)
 * 2. Web Audio AudioWorklet discrete multichannel fallback (up to 8ch / 7.1 in Windows channel-mask order)
 *
 * Usability rule:
 * - On first launch, if Windows Spatial Sound is available on the default device, select it automatically.
 * - Never override an output the user manually picked.
 */
export class AtmosAudioController {
  private listeners: AudioControllerListeners;
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private nativeUnsubMeters: (() => void) | null = null;
  private nativeUnsubError: (() => void) | null = null;

  private activeBackend: AudioBackendId = 'web-audio';
  private activeDeviceId = 'default';
  private userManuallyPickedOutput = false;
  private devices: AudioDeviceInfo[] = [];
  private channelMap: ChannelMap = buildChannelMapFromPreset('windows-mask', 8);
  private masterVolume = 0.72;
  private masterMuted = false;
  private lfeCutoffHz = 120;
  private report: BackendCapabilityReport = {
    backend: 'web-audio',
    deviceId: 'default',
    deviceName: 'System Default Output (Web Audio)',
    channels: 2,
    sampleRate: 48000,
    channelLayoutLabel: 'Detecting...',
    spatialAudioAvailable: false,
    spatialIncludesHeights: false,
    spatialMaxDynamicObjects: 0,
    isNativeHelperConnected: false
  };

  constructor(listeners: AudioControllerListeners) {
    this.listeners = listeners;
  }

  public async initialize(): Promise<void> {
    const bridge = window.atmosBridge;
    if (bridge) {
      this.nativeUnsubMeters = bridge.onMeterUpdate((m) => {
        if (this.activeBackend !== 'web-audio') {
          this.listeners.onMeters(m);
        }
      });
      this.nativeUnsubError = bridge.onNativeError((msg) => {
        this.listeners.onError(msg);
      });

      const status = await bridge.getNativeStatus();
      this.devices = status.devices;
      this.listeners.onDevicesChange(this.devices);

      // Auto-select Windows Spatial Sound on first launch if available on default device
      if (status.available && !this.userManuallyPickedOutput) {
        const defaultDev =
          this.devices.find((d) => d.isDefault) ?? this.devices[0];
        if (defaultDev?.spatialAudioSupported) {
          const map12 = buildChannelMapFromPreset('windows-mask', 12);
          const ok = await this.selectOutput(
            'windows-spatial-sound',
            defaultDev.id,
            map12,
            false
          );
          if (ok) return;
        } else if (defaultDev) {
          const mapShared = buildChannelMapFromPreset(
            'windows-mask',
            Math.min(12, defaultDev.channels)
          );
          const ok = await this.selectOutput(
            'wasapi-shared',
            defaultDev.id,
            mapShared,
            false
          );
          if (ok) return;
        }
      }
    }

    // Fallback to Web Audio discrete multichannel engine
    await this.initWebAudio(false);
  }

  public async rescanDevices(): Promise<AudioDeviceInfo[]> {
    const bridge = window.atmosBridge;
    if (bridge) {
      this.devices = await bridge.rescanDevices();
      this.listeners.onDevicesChange(this.devices);
      return this.devices;
    }
    // Browser / Web Audio fallback enumeration
    if (navigator.mediaDevices?.enumerateDevices) {
      const mediaDevs = await navigator.mediaDevices.enumerateDevices();
      const outputs = mediaDevs.filter((d) => d.kind === 'audiooutput');
      this.devices = outputs.map((d, idx) => ({
        id: d.deviceId || `web-${idx}`,
        name: d.label || (idx === 0 ? 'Default System Audio Output' : `Audio Output ${idx + 1}`),
        isDefault: idx === 0 || d.deviceId === 'default',
        channels: this.ctx?.destination.maxChannelCount ?? 2,
        sampleRate: this.ctx?.sampleRate ?? 48000,
        channelMask: 0,
        channelMaskNames: [],
        spatialAudioSupported: false,
        spatialNativeStaticMask: 0,
        spatialHasHeightObjects: false,
        spatialMaxDynamicObjects: 0,
        spatialError: 'Web Audio runs through Chromium shared output; Windows Spatial Sound requires the Windows desktop build.'
      }));
      this.listeners.onDevicesChange(this.devices);
    }
    return this.devices;
  }

  public async selectOutput(
    backend: AudioBackendId,
    deviceId: string,
    channelMap?: ChannelMap,
    isUserChoice = true
  ): Promise<boolean> {
    if (isUserChoice) {
      this.userManuallyPickedOutput = true;
    }
    this.listeners.onError(null);
    await this.stopImmediate();

    if (backend === 'web-audio') {
      if (window.atmosBridge) {
        await window.atmosBridge.closeNativeStream();
      }
      this.activeBackend = 'web-audio';
      this.activeDeviceId = deviceId;
      await this.initWebAudio(true, channelMap);
      return true;
    }

    const bridge = window.atmosBridge;
    if (!bridge) {
      this.listeners.onError(
        'Native Windows backends (Spatial Sound / WASAPI) require running the Windows Electron desktop app.'
      );
      return false;
    }

    const targetMap =
      channelMap ??
      buildChannelMapFromPreset(
        'windows-mask',
        backend === 'windows-spatial-sound' ? 12 : 8
      );

    const resp = await bridge.openNativeStream({
      backend,
      deviceId,
      channelMap: targetMap
    });

    if (!resp.ok || !resp.report) {
      this.listeners.onError(resp.error || 'Failed to open native audio output.');
      return false;
    }

    this.activeBackend = backend;
    this.activeDeviceId = resp.report.deviceId;
    this.channelMap = buildChannelMapFromPreset('windows-mask', resp.report.channels);
    if (channelMap) {
      // Preserve valid assignments within new channel count
      for (const id of SPEAKER_IDS) {
        const ch = channelMap[id];
        this.channelMap[id] =
          ch !== null && ch >= 0 && ch < resp.report.channels ? ch : null;
      }
    }
    await bridge.setNativeChannelMap(this.channelMap);
    await bridge.setNativeMasterVolume(this.masterVolume, this.masterMuted);
    await bridge.setNativeLfeCutoff(this.lfeCutoffHz);

    this.report = resp.report;
    this.listeners.onReportChange(this.report);
    return true;
  }

  private async initWebAudio(forceReconfigure: boolean, customMap?: ChannelMap): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const maxCh = Math.min(8, Math.max(2, this.ctx.destination.maxChannelCount || 2));
      try {
        this.ctx.destination.channelCount = maxCh;
        this.ctx.destination.channelCountMode = 'explicit';
        this.ctx.destination.channelInterpretation = 'discrete';
      } catch {
        // Fallback if browser disallows discrete channelCount override
      }

      await this.ctx.audioWorklet.addModule('./worklets/atmos-dsp-processor.js');
      this.workletNode = new AudioWorkletNode(this.ctx, 'atmos-dsp-processor', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [maxCh],
        channelCount: maxCh,
        channelCountMode: 'explicit',
        channelInterpretation: 'discrete'
      });
      this.workletNode.connect(this.ctx.destination);
      this.workletNode.port.onmessage = (ev) => {
        if (ev.data?.type === 'meters' && this.activeBackend === 'web-audio') {
          this.listeners.onMeters(ev.data.meters as MeterSnapshot);
        }
      };
    }

    const ch = this.ctx.destination.channelCount || 2;
    this.channelMap = customMap ?? buildChannelMapFromPreset('windows-mask', ch);
    this.workletNode?.port.postMessage({ type: 'channel-map', channelMap: this.channelMap });
    this.workletNode?.port.postMessage({
      type: 'master',
      volume: this.masterVolume,
      muted: this.masterMuted
    });
    this.workletNode?.port.postMessage({ type: 'lfe-cutoff', hz: this.lfeCutoffHz });

    const defaultDev = this.devices.find((d) => d.isDefault);
    this.report = {
      backend: 'web-audio',
      deviceId: this.activeDeviceId,
      deviceName: defaultDev?.name ?? 'System Default (Chromium Web Audio)',
      channels: ch,
      sampleRate: this.ctx.sampleRate,
      channelLayoutLabel:
        ch === 8
          ? '8-ch Discrete (7.1 Windows Channel Mask)'
          : ch === 6
            ? '6-ch Discrete (5.1)'
            : `${ch}-ch Web Audio`,
      spatialAudioAvailable: Boolean(defaultDev?.spatialAudioSupported),
      spatialIncludesHeights: Boolean(defaultDev?.spatialHasHeightObjects),
      spatialMaxDynamicObjects: defaultDev?.spatialMaxDynamicObjects ?? 0,
      isNativeHelperConnected: Boolean(window.atmosBridge && this.devices.length > 0)
    };
    if (forceReconfigure || this.activeBackend === 'web-audio') {
      this.listeners.onReportChange(this.report);
    }
  }

  private async ensureWebAudioResumed(): Promise<void> {
    if (this.activeBackend === 'web-audio') {
      if (!this.ctx) await this.initWebAudio(false);
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
    }
  }

  public getChannelMap(): ChannelMap {
    return { ...this.channelMap };
  }

  public getReport(): BackendCapabilityReport {
    return this.report;
  }

  public async setChannelMap(map: ChannelMap): Promise<void> {
    this.channelMap = { ...map };
    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({ type: 'channel-map', channelMap: this.channelMap });
    } else if (window.atmosBridge) {
      await window.atmosBridge.setNativeChannelMap(this.channelMap);
    }
  }

  public async applyPreset(presetId: ChannelMapPresetId): Promise<ChannelMap> {
    const next = buildChannelMapFromPreset(presetId, this.report.channels);
    await this.setChannelMap(next);
    return next;
  }

  public async setMasterVolume(volume: number, muted: boolean): Promise<void> {
    this.masterVolume = volume;
    this.masterMuted = muted;
    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({ type: 'master', volume, muted });
    } else if (window.atmosBridge) {
      await window.atmosBridge.setNativeMasterVolume(volume, muted);
    }
  }

  public async setLfeCutoff(hz: number): Promise<void> {
    this.lfeCutoffHz = hz;
    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({ type: 'lfe-cutoff', hz });
    } else if (window.atmosBridge) {
      await window.atmosBridge.setNativeLfeCutoff(hz);
    }
  }

  public async setSpeakerTrim(
    speaker: SpeakerId,
    trim: Partial<SpeakerTrimState>
  ): Promise<void> {
    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({ type: 'trim', speaker, trim });
    } else if (window.atmosBridge) {
      await window.atmosBridge.setNativeSpeakerTrim(speaker, trim);
    }
  }

  public async playSingleSpeaker(
    speaker: SpeakerId,
    signalType: TestSignalType
  ): Promise<void> {
    await this.ensureWebAudioResumed();
    this.cancelSpeech();

    if (signalType === 'voice-chime') {
      this.speakChannelName(speaker);
    }

    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({
        type: 'single-speaker',
        speaker,
        signalType
      });
    } else if (window.atmosBridge) {
      await window.atmosBridge.setNativeSingleSpeaker(speaker, signalType);
    }
  }

  public async playPairSpeakers(
    speakers: [SpeakerId, SpeakerId],
    signalType: TestSignalType
  ): Promise<void> {
    await this.ensureWebAudioResumed();
    this.cancelSpeech();
    const gains = Object.fromEntries(SPEAKER_IDS.map((id) => [id, 0])) as SpeakerGainMap;
    // Constant-power pair: 0.7071 each
    gains[speakers[0]] = 0.7071;
    gains[speakers[1]] = 0.7071;
    await this.setSpatialPlayback(true, gains, signalType, 'manual');
  }

  public async setSpatialPlayback(
    playing: boolean,
    gains: SpeakerGainMap,
    signalType: TestSignalType,
    sceneId: SpatialSceneId
  ): Promise<void> {
    if (playing) {
      await this.ensureWebAudioResumed();
    }
    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({
        type: 'playback',
        playing,
        signalType,
        sceneId
      });
      if (playing) {
        this.workletNode?.port.postMessage({ type: 'gains', gains });
      }
    } else if (window.atmosBridge) {
      await window.atmosBridge.setNativePlayback(playing, signalType, sceneId);
      if (playing) {
        await window.atmosBridge.setNativeGains(gains);
      }
    }
  }

  public updateSpatialGains(gains: SpeakerGainMap): void {
    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({ type: 'gains', gains });
    } else if (window.atmosBridge) {
      void window.atmosBridge.setNativeGains(gains);
    }
  }

  public async stopImmediate(): Promise<void> {
    this.cancelSpeech();
    if (this.activeBackend === 'web-audio') {
      this.workletNode?.port.postMessage({ type: 'stop' });
    } else if (window.atmosBridge) {
      await window.atmosBridge.stopNativeImmediate();
    }
    this.listeners.onMeters(createSilentMeters());
  }

  private speakChannelName(speaker: SpeakerId): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const sp = SPEAKER_MAP[speaker];
      const utter = new SpeechSynthesisUtterance(sp.spokenName);
      utter.rate = 0.96;
      utter.pitch = 1.0;
      utter.volume = this.masterMuted ? 0 : Math.min(1, this.masterVolume);
      window.speechSynthesis.speak(utter);
    } catch {
      // SpeechSynthesis optional if OS voices unavailable
    }
  }

  private cancelSpeech(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  public dispose(): void {
    this.cancelSpeech();
    this.nativeUnsubMeters?.();
    this.nativeUnsubError?.();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
