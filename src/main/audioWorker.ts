import { parentPort } from 'worker_threads';
import { AtmosDspEngine, type SpeakerTrimState, type TestSignalType } from '../shared/dsp';
import { buildChannelMapFromPreset, type ChannelMap } from '../shared/routing';
import type { SpatialSceneId } from '../shared/scenes';
import type { SpeakerId } from '../shared/speakers';
import type { SpeakerGainMap } from '../shared/vbap';

if (!parentPort) {
  throw new Error('audioWorker must be launched as a Node worker_thread.');
}

const port = parentPort;

let sampleRate = 48000;
let outputChannels = 12;
const engine = new AtmosDspEngine({
  sampleRate,
  outputChannels,
  channelMap: buildChannelMapFromPreset('windows-mask', 12)
});

let timer: NodeJS.Timeout | null = null;
let meterCounter = 0;

function startPumping(): void {
  stopPumping();
  // Render 10 ms blocks (e.g. 480 frames @ 48 kHz) at the helper's exact sample rate
  const blockFrames = Math.max(256, Math.round(sampleRate * 0.01));
  const pcmBuf = new Float32Array(blockFrames * outputChannels);

  timer = setInterval(() => {
    engine.renderInterleaved(pcmBuf, blockFrames);
    const rawBytes = Buffer.from(pcmBuf.buffer, pcmBuf.byteOffset, pcmBuf.byteLength);
    port.postMessage({
      type: 'pcm',
      frames: blockFrames,
      channels: outputChannels,
      b64: rawBytes.toString('base64')
    });

    meterCounter++;
    if (meterCounter >= 4) {
      meterCounter = 0;
      port.postMessage({
        type: 'meters',
        meters: engine.getMeterSnapshot()
      });
    }
  }, 10);
}

function stopPumping(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

port.on('message', (msg: { type: string; [key: string]: unknown }) => {
  switch (msg.type) {
    case 'configure': {
      sampleRate = Number(msg.sampleRate) || 48000;
      outputChannels = Number(msg.outputChannels) || 12;
      const channelMap = msg.channelMap as ChannelMap;
      engine.reconfigure(sampleRate, outputChannels, channelMap);
      startPumping();
      break;
    }
    case 'stop-pump': {
      engine.stopImmediate();
      stopPumping();
      break;
    }
    case 'single-speaker': {
      engine.setSingleSpeaker(msg.speaker as SpeakerId, msg.signalType as TestSignalType);
      break;
    }
    case 'gains': {
      engine.setTargetGains(msg.gains as SpeakerGainMap);
      break;
    }
    case 'playback': {
      engine.setPlayback(
        Boolean(msg.playing),
        msg.signalType as TestSignalType | undefined,
        msg.sceneId as SpatialSceneId | undefined
      );
      break;
    }
    case 'stop': {
      engine.stopImmediate();
      break;
    }
    case 'channel-map': {
      engine.setChannelMap(msg.channelMap as ChannelMap);
      break;
    }
    case 'master': {
      engine.setMasterVolume(Number(msg.volume ?? 0.7), Boolean(msg.muted));
      break;
    }
    case 'lfe-cutoff': {
      engine.setLfeCutoff(Number(msg.hz ?? 120));
      break;
    }
    case 'trim': {
      engine.setSpeakerTrim(msg.speaker as SpeakerId, msg.trim as Partial<SpeakerTrimState>);
      break;
    }
  }
});
