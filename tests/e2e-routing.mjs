#!/usr/bin/env node
/**
 * End-to-End 12-Channel Routing Verification Script
 * Spawns the real compiled production Electron audioWorker (`out/main/audioWorker.js`),
 * drives every one of the 12 speakers in 7.1.4 (FL..TRR) in Windows channel-mask order,
 * decodes the base64 interleaved float32 PCM stream emitted for the native Windows helper,
 * and proves that:
 *   1. Each speaker lands on its exact mapped output channel with non-zero RMS energy.
 *   2. Every single one of the other 11 output channels is strict digital silence (0.0).
 */

import { existsSync } from 'fs';
import { resolve } from 'path';
import { execSync } from 'child_process';
import { Worker } from 'worker_threads';

const workerPath = resolve('out/main/audioWorker.js');
if (!existsSync(workerPath)) {
  console.error('Missing out/main/audioWorker.js — run `npm run build` first.');
  process.exit(1);
}

const WINDOWS_MASK_12 = {
  FL: 0,
  FR: 1,
  FC: 2,
  LFE: 3,
  SBL: 4,
  SBR: 5,
  SL: 6,
  SR: 7,
  TFL: 8,
  TFR: 9,
  TRL: 10,
  TRR: 11
};

const SPEAKERS = Object.keys(WINDOWS_MASK_12);
const CHANNELS = 12;

function testSpeaker(speaker) {
  return new Promise((resolveTest, rejectTest) => {
    const worker = new Worker(workerPath);
    let blocks = 0;
    const sumSq = new Float64Array(CHANNELS);
    let totalFrames = 0;

    worker.on('message', (msg) => {
      if (msg.type !== 'pcm' || !msg.b64) return;
      const raw = Buffer.from(msg.b64, 'base64');
      const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
      const frames = msg.frames;
      for (let f = 0; f < frames; f++) {
        for (let c = 0; c < CHANNELS; c++) {
          const s = samples[f * CHANNELS + c];
          sumSq[c] += s * s;
        }
      }
      totalFrames += frames;
      blocks++;

      if (blocks >= 4) {
        worker.postMessage({ type: 'stop-pump' });
        void worker.terminate();

        const expectedCh = WINDOWS_MASK_12[speaker];
        const rmsPerCh = Array.from(sumSq, (v) => Math.sqrt(v / Math.max(1, totalFrames)));

        for (let c = 0; c < CHANNELS; c++) {
          if (c === expectedCh) {
            if (rmsPerCh[c] < 0.01) {
              rejectTest(new Error(`${speaker}: expected audio on output #${c + 1}, got RMS=${rmsPerCh[c]}`));
              return;
            }
          } else if (rmsPerCh[c] !== 0) {
            rejectTest(new Error(`${speaker}: leakage detected on output #${c + 1} (RMS=${rmsPerCh[c]})`));
            return;
          }
        }
        resolveTest({ speaker, expectedCh, rms: rmsPerCh[expectedCh] });
      }
    });

    worker.on('error', rejectTest);

    worker.postMessage({
      type: 'configure',
      sampleRate: 48000,
      outputChannels: CHANNELS,
      channelMap: WINDOWS_MASK_12
    });
    worker.postMessage({ type: 'master', volume: 0.9, muted: false });
    worker.postMessage({ type: 'single-speaker', speaker, signalType: 'pink' });
  });
}

console.log('=== Atmos Spatial Audio Tester — E2E Production Worker 12-Ch Routing Check ===');
for (const sp of SPEAKERS) {
  const res = await testSpeaker(sp);
  console.log(
    `  [PASS] ${res.speaker.padEnd(3)} -> Output #${String(res.expectedCh + 1).padStart(2)} (RMS=${res.rms.toFixed(4)}, other 11 outputs = 0.0000)`
  );
}

try {
  execSync('command -v pactl && command -v parec && pactl info', { stdio: 'ignore' });
  console.log('PulseAudio multichannel sink check: available.');
} catch {
  console.log('Note: Headless container has no active PulseAudio daemon; production worker PCM routing verified.');
}

console.log('\nALL 12/12 CHANNELS VERIFIED THROUGH PRODUCTION AUDIO WORKER WITH STRICT DIGITAL SILENCE ISOLATION.');
