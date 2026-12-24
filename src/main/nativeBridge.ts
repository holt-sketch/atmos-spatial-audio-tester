import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import { createInterface } from 'readline';
import { Worker } from 'worker_threads';
import { app } from 'electron';
import type {
  AudioDeviceInfo,
  BackendCapabilityReport,
  ChannelMap
} from '../shared/routing';
import type { MeterSnapshot, SpeakerTrimState, TestSignalType } from '../shared/dsp';
import type { NativeAudioStatus, OpenStreamRequest, OpenStreamResponse } from '../shared/ipc';
import type { SpatialSceneId } from '../shared/scenes';
import type { SpeakerId } from '../shared/speakers';
import type { SpeakerGainMap } from '../shared/vbap';

interface PendingRequest {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class NativeAudioBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private worker: Worker | null = null;
  private helperPath: string | null = null;
  private pending = new Map<string, PendingRequest>();
  private reqSeq = 1;
  private devices: AudioDeviceInfo[] = [];
  private activeReport: BackendCapabilityReport | null = null;
  private lastError: string | null = null;

  private onMeterCb: ((snapshot: MeterSnapshot) => void) | null = null;
  private onErrorCb: ((message: string) => void) | null = null;

  constructor() {
    this.helperPath = this.resolveHelperPath();
  }

  public setCallbacks(
    onMeter: (snapshot: MeterSnapshot) => void,
    onError: (message: string) => void
  ): void {
    this.onMeterCb = onMeter;
    this.onErrorCb = onError;
  }

  private resolveHelperPath(): string | null {
    const exeName = process.platform === 'win32' ? 'win-audio-helper.exe' : 'win-audio-helper';
    const candidates = [
      join(process.resourcesPath || '', 'bin', exeName),
      join(app.getAppPath(), 'native', 'win-audio-helper', 'build', 'Release', exeName),
      join(app.getAppPath(), 'native', 'win-audio-helper', 'build', exeName),
      join(process.cwd(), 'native', 'win-audio-helper', 'build', 'Release', exeName),
      join(process.cwd(), 'native', 'win-audio-helper', 'build', exeName)
    ];
    for (const p of candidates) {
      if (p && existsSync(p)) return p;
    }
    return null;
  }

  private ensureProcess(): boolean {
    if (this.proc && !this.proc.killed) return true;
    this.helperPath = this.resolveHelperPath();
    if (!this.helperPath) {
      this.lastError =
        process.platform === 'win32'
          ? 'Native Windows audio helper (win-audio-helper.exe) was not found. Falling back to Web Audio.'
          : 'Native Windows WASAPI / Spatial Sound helper is only available on Windows 10/11. Using Web Audio fallback.';
      return false;
    }

    try {
      this.proc = spawn(this.helperPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
      const rl = createInterface({ input: this.proc.stdout });

      rl.on('line', (line) => {
        if (!line.trim()) return;
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          const reqId = typeof parsed.reqId === 'string' ? parsed.reqId : null;
          if (reqId && this.pending.has(reqId)) {
            const p = this.pending.get(reqId)!;
            clearTimeout(p.timer);
            this.pending.delete(reqId);
            p.resolve(parsed);
          }
        } catch {
          // Ignore malformed stdout lines
        }
      });

      this.proc.stderr.on('data', (chunk) => {
        const msg = chunk.toString().trim();
        if (msg) {
          this.lastError = msg;
          this.onErrorCb?.(msg);
        }
      });

      this.proc.on('exit', (code) => {
        this.proc = null;
        this.stopWorker();
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error(`Native audio helper exited (code ${code ?? 'unknown'}).`));
        }
        this.pending.clear();
      });

      return true;
    } catch (err) {
      this.lastError = `Failed to launch native helper: ${(err as Error).message}`;
      this.proc = null;
      return false;
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const workerPath = join(__dirname, 'audioWorker.js');
    this.worker = new Worker(workerPath);
    this.worker.on('message', (msg: { type: string; b64?: string; meters?: MeterSnapshot }) => {
      if (msg.type === 'pcm' && msg.b64 && this.proc && !this.proc.killed) {
        this.proc.stdin.write(`{"cmd":"pcm","b64":"${msg.b64}"}\n`);
      } else if (msg.type === 'meters' && msg.meters) {
        this.onMeterCb?.(msg.meters);
      }
    });
    return this.worker;
  }

  private stopWorker(): void {
    if (this.worker) {
      this.worker.postMessage({ type: 'stop-pump' });
    }
  }

  private sendRequest(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.ensureProcess() || !this.proc) {
      return Promise.reject(new Error(this.lastError || 'Native helper unavailable.'));
    }
    const reqId = `r${this.reqSeq++}`;
    const full = { ...payload, reqId };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`Native audio helper timed out on command: ${String(payload.cmd)}`));
      }, 4000);
      this.pending.set(reqId, { resolve, reject, timer });
      this.proc!.stdin.write(`${JSON.stringify(full)}\n`);
    });
  }

  public async getStatus(): Promise<NativeAudioStatus> {
    const running = this.ensureProcess();
    if (running && this.devices.length === 0) {
      await this.rescanDevices().catch(() => {});
    }
    return {
      available: running,
      platform: process.platform,
      helperPath: this.helperPath,
      running,
      devices: this.devices,
      activeReport: this.activeReport,
      lastError: this.lastError
    };
  }

  public async rescanDevices(): Promise<AudioDeviceInfo[]> {
    if (!this.ensureProcess()) {
      return [];
    }
    const resp = await this.sendRequest({ cmd: 'list_devices' });
    if (resp.ok && Array.isArray(resp.devices)) {
      this.devices = resp.devices as AudioDeviceInfo[];
      this.lastError = null;
      return this.devices;
    }
    return [];
  }

  public async openStream(req: OpenStreamRequest): Promise<OpenStreamResponse> {
    if (!this.ensureProcess()) {
      return { ok: false, error: this.lastError || 'Native audio helper unavailable.' };
    }
    try {
      const resp = await this.sendRequest({
        cmd: 'open',
        backend: req.backend,
        deviceId: req.deviceId
      });
      if (!resp.ok) {
        const error = String(resp.error || 'Failed to open native audio stream.');
        this.lastError = error;
        return { ok: false, error };
      }

      const channels = Number(resp.channels) || 8;
      const sampleRate = Number(resp.sampleRate) || 48000;
      const spatialAvailable = Boolean(resp.spatialAvailable);
      const spatialIncludesHeights = Boolean(resp.spatialIncludesHeights);
      const spatialMaxDynamicObjects = Number(resp.spatialMaxDynamicObjects) || 0;

      const layoutLabel =
        req.backend === 'windows-spatial-sound'
          ? '7.1.4 Static Spatial Bed (12 Objects)'
          : channels >= 12
            ? `${channels}-ch Discrete PCM (7.1.4)`
            : channels === 8
              ? '8-ch Discrete PCM (7.1)'
              : `${channels}-ch PCM`;

      const report: BackendCapabilityReport = {
        backend: req.backend,
        deviceId: String(resp.deviceId || req.deviceId),
        deviceName: String(resp.deviceName || 'Windows Audio Endpoint'),
        channels,
        sampleRate,
        channelLayoutLabel: layoutLabel,
        spatialAudioAvailable: spatialAvailable,
        spatialIncludesHeights,
        spatialMaxDynamicObjects,
        isNativeHelperConnected: true
      };
      this.activeReport = report;
      this.lastError = null;

      const worker = this.ensureWorker();
      worker.postMessage({
        type: 'configure',
        sampleRate,
        outputChannels: channels,
        channelMap: req.channelMap
      });

      return { ok: true, report };
    } catch (err) {
      const error = (err as Error).message;
      this.lastError = error;
      return { ok: false, error };
    }
  }

  public async closeStream(): Promise<void> {
    this.stopWorker();
    this.activeReport = null;
    if (this.proc && !this.proc.killed) {
      await this.sendRequest({ cmd: 'close' }).catch(() => {});
    }
  }

  public setSingleSpeaker(speaker: SpeakerId, signalType: TestSignalType): void {
    this.worker?.postMessage({ type: 'single-speaker', speaker, signalType });
  }

  public setGains(gains: SpeakerGainMap): void {
    this.worker?.postMessage({ type: 'gains', gains });
  }

  public setPlayback(
    playing: boolean,
    signalType?: TestSignalType,
    sceneId?: SpatialSceneId
  ): void {
    this.worker?.postMessage({ type: 'playback', playing, signalType, sceneId });
  }

  public stopImmediate(): void {
    this.worker?.postMessage({ type: 'stop' });
    if (this.proc && !this.proc.killed) {
      this.proc.stdin.write('{"cmd":"clear"}\n');
    }
  }

  public setChannelMap(channelMap: ChannelMap): void {
    this.worker?.postMessage({ type: 'channel-map', channelMap });
  }

  public setMasterVolume(volume: number, muted: boolean): void {
    this.worker?.postMessage({ type: 'master', volume, muted });
  }

  public setLfeCutoff(hz: number): void {
    this.worker?.postMessage({ type: 'lfe-cutoff', hz });
  }

  public setSpeakerTrim(speaker: SpeakerId, trim: Partial<SpeakerTrimState>): void {
    this.worker?.postMessage({ type: 'trim', speaker, trim });
  }

  public dispose(): void {
    this.stopWorker();
    if (this.worker) {
      void this.worker.terminate();
      this.worker = null;
    }
    if (this.proc && !this.proc.killed) {
      this.proc.stdin.write('{"cmd":"quit"}\n');
      this.proc.kill();
      this.proc = null;
    }
  }
}
