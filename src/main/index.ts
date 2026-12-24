import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'path';
import { NativeAudioBridge } from './nativeBridge';
import type { OpenStreamRequest } from '../shared/ipc';
import type { SpeakerId } from '../shared/speakers';
import type { SpeakerTrimState, TestSignalType } from '../shared/dsp';
import type { SpatialSceneId } from '../shared/scenes';
import type { SpeakerGainMap } from '../shared/vbap';
import type { ChannelMap } from '../shared/routing';

let mainWindow: BrowserWindow | null = null;
const bridge = new NativeAudioBridge();

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1180,
    minHeight: 740,
    backgroundColor: '#0A0B0D',
    title: 'Atmos Spatial Audio Tester — 7.1.4 Reference Calibration',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  bridge.setCallbacks(
    (snapshot) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('atmos:meters', snapshot);
      }
    },
    (message) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('atmos:native-error', message);
      }
    }
  );

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('atmos:get-status', () => bridge.getStatus());
  ipcMain.handle('atmos:rescan-devices', () => bridge.rescanDevices());
  ipcMain.handle('atmos:open-stream', (_ev, req: OpenStreamRequest) => bridge.openStream(req));
  ipcMain.handle('atmos:close-stream', () => bridge.closeStream());
  ipcMain.handle(
    'atmos:single-speaker',
    (_ev, speaker: SpeakerId, signalType: TestSignalType) => {
      bridge.setSingleSpeaker(speaker, signalType);
    }
  );
  ipcMain.handle('atmos:gains', (_ev, gains: SpeakerGainMap) => {
    bridge.setGains(gains);
  });
  ipcMain.handle(
    'atmos:playback',
    (_ev, playing: boolean, signalType?: TestSignalType, sceneId?: SpatialSceneId) => {
      bridge.setPlayback(playing, signalType, sceneId);
    }
  );
  ipcMain.handle('atmos:stop', () => {
    bridge.stopImmediate();
  });
  ipcMain.handle('atmos:channel-map', (_ev, map: ChannelMap) => {
    bridge.setChannelMap(map);
  });
  ipcMain.handle('atmos:master', (_ev, volume: number, muted: boolean) => {
    bridge.setMasterVolume(volume, muted);
  });
  ipcMain.handle('atmos:lfe-cutoff', (_ev, hz: number) => {
    bridge.setLfeCutoff(hz);
  });
  ipcMain.handle('atmos:trim', (_ev, speaker: SpeakerId, trim: Partial<SpeakerTrimState>) => {
    bridge.setSpeakerTrim(speaker, trim);
  });
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  bridge.dispose();
});

app.on('window-all-closed', () => {
  bridge.dispose();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
