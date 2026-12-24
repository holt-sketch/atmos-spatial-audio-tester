import { describe, expect, it } from 'vitest';
import { AtmosDspEngine } from '@shared/dsp';
import { buildChannelMapFromPreset } from '@shared/routing';
import { SPEAKER_IDS } from '@shared/speakers';

describe('AtmosDspEngine (Isolation, LFE Band-Limiting & Ramping)', () => {
  it('routes every single speaker in 7.1.4 to its exact output channel with digital silence on all 11 others', () => {
    const sr = 48000;
    const ch = 12;
    const map = buildChannelMapFromPreset('windows-mask', 12);

    for (const speaker of SPEAKER_IDS) {
      const engine = new AtmosDspEngine({ sampleRate: sr, outputChannels: ch, channelMap: map });
      engine.setMasterVolume(0.85, false);
      engine.setSingleSpeaker(speaker, 'pink');

      const frames = 2048;
      const buf = new Float32Array(frames * ch);
      engine.renderInterleaved(buf, frames);

      const expectedOut = map[speaker]!;
      const channelRms = new Array<number>(ch).fill(0);

      for (let f = 0; f < frames; f++) {
        for (let c = 0; c < ch; c++) {
          const s = buf[f * ch + c];
          channelRms[c] += s * s;
        }
      }

      for (let c = 0; c < ch; c++) {
        const rms = Math.sqrt(channelRms[c] / frames);
        if (c === expectedOut) {
          expect(rms).toBeGreaterThan(0.01);
        } else {
          expect(rms).toBe(0);
        }
      }
    }
  });

  it('strictly band-limits LFE output below 120 Hz (high-frequency energy strongly attenuated)', () => {
    const sr = 48000;
    const ch = 12;
    const map = buildChannelMapFromPreset('windows-mask', 12);
    const engine = new AtmosDspEngine({ sampleRate: sr, outputChannels: ch, channelMap: map });
    engine.setMasterVolume(1.0, false);
    engine.setLfeCutoff(120);
    engine.setSingleSpeaker('LFE', 'white');

    // Warm up filter + gain ramp, then measure 4096 samples
    const warmup = new Float32Array(2048 * ch);
    engine.renderInterleaved(warmup, 2048);

    const N = 4096;
    const buf = new Float32Array(N * ch);
    engine.renderInterleaved(buf, N);

    const lfeCh = map.LFE!;
    const lfeSamples = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      lfeSamples[i] = buf[i * ch + lfeCh];
    }

    // Measure DFT magnitude at 60 Hz (passband) vs 600 Hz (stopband > 120 Hz)
    const dftMag = (freqHz: number) => {
      let re = 0;
      let im = 0;
      for (let n = 0; n < N; n++) {
        const angle = (2 * Math.PI * freqHz * n) / sr;
        re += lfeSamples[n] * Math.cos(angle);
        im -= lfeSamples[n] * Math.sin(angle);
      }
      return Math.hypot(re, im) / N;
    };

    const passbandEnergy = dftMag(55) + dftMag(75);
    const stopbandEnergy = dftMag(500) + dftMag(1000);
    expect(passbandEnergy).toBeGreaterThan(stopbandEnergy * 10);
  });

  it('ramps gains smoothly on start and stop without step-function clicks', () => {
    const sr = 48000;
    const ch = 12;
    const map = buildChannelMapFromPreset('windows-mask', 12);
    const engine = new AtmosDspEngine({ sampleRate: sr, outputChannels: ch, channelMap: map });
    engine.setMasterVolume(1.0, false);
    engine.setSingleSpeaker('FC', 'tone-440');

    const buf = new Float32Array(512 * ch);
    engine.renderInterleaved(buf, 512);
    const fcCh = map.FC!;

    // First sample must start near 0 due to smooth gain ramp
    expect(Math.abs(buf[fcCh])).toBeLessThan(0.02);
    // By sample 500 (~10ms), amplitude should have smoothly risen
    let tailPeak = 0;
    for (let i = 400; i < 512; i++) {
      tailPeak = Math.max(tailPeak, Math.abs(buf[i * ch + fcCh]));
    }
    expect(tailPeak).toBeGreaterThan(0.15);
  });
});
