import type { SpeakerId } from './speakers';
import type {
  AudioBackendId,
  AudioDeviceInfo,
  BackendCapabilityReport,
  ChannelMap
} from './routing';
import type { MeterSnapshot, SpeakerTrimState, TestSignalType } from './dsp';
import type { SpatialSceneId } from './scenes';
import type { SpeakerGainMap } from './vbap';

export interface NativeAudioStatus {
  available: boolean;
  platform: string;
  helperPath: string | null;
  running: boolean;
  devices: AudioDeviceInfo[];
  activeReport: BackendCapabilityReport | null;
  lastError: string | null;
}

export interface OpenStreamRequest {
  backend: AudioBackendId;
  deviceId: string;
  channelMap: ChannelMap;
}

export interface OpenStreamResponse {
  ok: boolean;
  report?: BackendCapabilityReport;
  error?: string;
}

export interface AtmosBridgeApi {
  getPlatform(): string;
  getNativeStatus(): Promise<NativeAudioStatus>;
  rescanDevices(): Promise<AudioDeviceInfo[]>;
  openNativeStream(req: OpenStreamRequest): Promise<OpenStreamResponse>;
  closeNativeStream(): Promise<void>;
  setNativeSingleSpeaker(speaker: SpeakerId, signalType: TestSignalType): Promise<void>;
  setNativeGains(gains: SpeakerGainMap): Promise<void>;
  setNativePlayback(
    playing: boolean,
    signalType?: TestSignalType,
    sceneId?: SpatialSceneId
  ): Promise<void>;
  stopNativeImmediate(): Promise<void>;
  setNativeChannelMap(map: ChannelMap): Promise<void>;
  setNativeMasterVolume(volume: number, muted: boolean): Promise<void>;
  setNativeLfeCutoff(hz: number): Promise<void>;
  setNativeSpeakerTrim(speaker: SpeakerId, trim: Partial<SpeakerTrimState>): Promise<void>;
  onMeterUpdate(cb: (snapshot: MeterSnapshot) => void): () => void;
  onNativeError(cb: (message: string) => void): () => void;
}
