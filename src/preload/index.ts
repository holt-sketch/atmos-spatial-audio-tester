import { contextBridge, ipcRenderer } from 'electron';
import type { AtmosBridgeApi, OpenStreamRequest } from '../shared/ipc';
import type { SpeakerId } from '../shared/speakers';
import type { MeterSnapshot, SpeakerTrimState, TestSignalType } from '../shared/dsp';
import type { SpatialSceneId } from '../shared/scenes';
import type { SpeakerGainMap } from '../shared/vbap';
import type { ChannelMap } from '../shared/routing';

const api: AtmosBridgeApi = {
  getPlatform: () => process.platform,
  getNativeStatus: () => ipcRenderer.invoke('atmos:get-status'),
  rescanDevices: () => ipcRenderer.invoke('atmos:rescan-devices'),
  openNativeStream: (req: OpenStreamRequest) => ipcRenderer.invoke('atmos:open-stream', req),
  closeNativeStream: () => ipcRenderer.invoke('atmos:close-stream'),
  setNativeSingleSpeaker: (speaker: SpeakerId, signalType: TestSignalType) =>
    ipcRenderer.invoke('atmos:single-speaker', speaker, signalType),
  setNativeGains: (gains: SpeakerGainMap) => ipcRenderer.invoke('atmos:gains', gains),
  setNativePlayback: (playing: boolean, signalType?: TestSignalType, sceneId?: SpatialSceneId) =>
    ipcRenderer.invoke('atmos:playback', playing, signalType, sceneId),
  stopNativeImmediate: () => ipcRenderer.invoke('atmos:stop'),
  setNativeChannelMap: (map: ChannelMap) => ipcRenderer.invoke('atmos:channel-map', map),
  setNativeMasterVolume: (volume: number, muted: boolean) =>
    ipcRenderer.invoke('atmos:master', volume, muted),
  setNativeLfeCutoff: (hz: number) => ipcRenderer.invoke('atmos:lfe-cutoff', hz),
  setNativeSpeakerTrim: (speaker: SpeakerId, trim: Partial<SpeakerTrimState>) =>
    ipcRenderer.invoke('atmos:trim', speaker, trim),
  onMeterUpdate: (cb: (snapshot: MeterSnapshot) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, snapshot: MeterSnapshot) => cb(snapshot);
    ipcRenderer.on('atmos:meters', handler);
    return () => ipcRenderer.removeListener('atmos:meters', handler);
  },
  onNativeError: (cb: (message: string) => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, msg: string) => cb(msg);
    ipcRenderer.on('atmos:native-error', handler);
    return () => ipcRenderer.removeListener('atmos:native-error', handler);
  }
};

contextBridge.exposeInMainWorld('atmosBridge', api);
