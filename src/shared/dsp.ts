import { SPEAKER_IDS, type SpeakerId } from './speakers';
import { type ChannelMap } from './routing';
import { type SpatialSceneId, evaluateSceneFrame } from './scenes';
import { vbapPanner, type SpeakerGainMap } from './vbap';

export type TestSignalType =
  | 'pink'
  | 'white'
  | 'sweep'
  | 'sub-crossover'
  | 'voice-chime'
  | 'tone-440'
  | 'scene';

export interface DspEngineConfig {
  sampleRate: number;
  outputChannels: number;
  channelMap: ChannelMap;
}

export interface SpeakerTrimState {
  gainDb: number; // -12 to +6 dB
  invertPolarity: boolean; // true => 180° phase flip
  muted: boolean;
}

export interface ChannelMeterData {
  rmsDb: number; // -96 to 0 dBFS
  peakDb: number; // -96 to 0 dBFS
}

export type MeterSnapshot = Record<SpeakerId, ChannelMeterData>;

/** 2nd-order Biquad Low-Pass Filter for LFE band-limiting (<120 Hz) and sound design */
class BiquadLowPass {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;

  constructor(sampleRate: number, cutoffHz: number, q = 0.70710678) {
    this.configure(sampleRate, cutoffHz, q);
  }

  public configure(sampleRate: number, cutoffHz: number, q = 0.70710678): void {
    const fc = Math.max(10, Math.min(cutoffHz, sampleRate * 0.45));
    const w0 = (2 * Math.PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cosW0) / 2) / a0;
    this.b1 = (1 - cosW0) / a0;
    this.b2 = ((1 - cosW0) / 2) / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  public process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  public reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }
}

/** 2nd-order Biquad Band-Pass Filter for cinema rain/jet/helicopter texture */
class BiquadBandPass {
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private z1 = 0;
  private z2 = 0;

  constructor(sampleRate: number, centerHz: number, q = 1.0) {
    this.configure(sampleRate, centerHz, q);
  }

  public configure(sampleRate: number, centerHz: number, q = 1.0): void {
    const fc = Math.max(20, Math.min(centerHz, sampleRate * 0.45));
    const w0 = (2 * Math.PI * fc) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  public process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  public reset(): void {
    this.z1 = 0;
    this.z2 = 0;
  }
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

function linearToDb(val: number): number {
  if (val <= 1e-5) return -96;
  return Math.max(-96, 20 * Math.log10(val));
}

/**
 * Shared real-time multichannel DSP engine.
 * - Generates pink noise, white noise, log sweeps, LFE crossover sweeps, and cinema/music scene audio
 * - Applies 4th-order (24 dB/oct) low-pass filter strictly below LFE cutoff (default 120 Hz)
 * - Smooths per-speaker gains & master volume every sample to eliminate clicks
 * - Routes logical 7.1.4 speakers strictly according to ChannelMap (unrouted = digital silence)
 * - Computes live RMS and Peak dBFS meters for every speaker
 */
export class AtmosDspEngine {
  private sampleRate: number;
  private outputChannels: number;
  private channelMap: ChannelMap;

  private isPlaying = false;
  private signalType: TestSignalType = 'pink';
  private activeScene: SpatialSceneId = 'manual';
  private masterGainTarget = 0.7;
  private masterGainCurrent = 0.7;
  private masterMuted = false;
  private lfeCutoffHz = 120;

  private targetGains: SpeakerGainMap;
  private currentGains: SpeakerGainMap;
  private trims: Record<SpeakerId, SpeakerTrimState>;

  // Generator state
  private rngState = 0x12345678;
  private pinkB0 = 0;
  private pinkB1 = 0;
  private pinkB2 = 0;
  private pinkB3 = 0;
  private pinkB4 = 0;
  private pinkB5 = 0;
  private pinkB6 = 0;

  private phase = 0;
  private phase2 = 0;
  private phase3 = 0;
  private sweepTime = 0;
  private sceneElapsedSec = 0;

  // LFE 4th-order (2 cascaded 2nd-order) Butterworth low-pass filter
  private lfeLp1: BiquadLowPass;
  private lfeLp2: BiquadLowPass;

  // Cinema scene filters
  private sceneBp1: BiquadBandPass;
  private sceneLp1: BiquadLowPass;

  // Metering state
  private meterSnapshot: MeterSnapshot;

  constructor(config: DspEngineConfig) {
    this.sampleRate = config.sampleRate;
    this.outputChannels = Math.max(1, config.outputChannels);
    this.channelMap = { ...config.channelMap };

    this.targetGains = vbapPanner.createZeroGains();
    this.currentGains = vbapPanner.createZeroGains();
    this.trims = Object.fromEntries(
      SPEAKER_IDS.map((id) => [
        id,
        { gainDb: 0, invertPolarity: false, muted: false }
      ])
    ) as Record<SpeakerId, SpeakerTrimState>;

    this.meterSnapshot = Object.fromEntries(
      SPEAKER_IDS.map((id) => [id, { rmsDb: -96, peakDb: -96 }])
    ) as MeterSnapshot;

    this.lfeLp1 = new BiquadLowPass(this.sampleRate, this.lfeCutoffHz, 0.7071);
    this.lfeLp2 = new BiquadLowPass(this.sampleRate, this.lfeCutoffHz, 0.7071);
    this.sceneBp1 = new BiquadBandPass(this.sampleRate, 900, 1.2);
    this.sceneLp1 = new BiquadLowPass(this.sampleRate, 160, 0.8);
  }

  public reconfigure(sampleRate: number, outputChannels: number, channelMap: ChannelMap): void {
    this.sampleRate = sampleRate;
    this.outputChannels = Math.max(1, outputChannels);
    this.channelMap = { ...channelMap };
    this.lfeLp1.configure(this.sampleRate, this.lfeCutoffHz, 0.7071);
    this.lfeLp2.configure(this.sampleRate, this.lfeCutoffHz, 0.7071);
    this.sceneBp1.configure(this.sampleRate, 900, 1.2);
    this.sceneLp1.configure(this.sampleRate, 160, 0.8);
  }

  public setChannelMap(channelMap: ChannelMap): void {
    this.channelMap = { ...channelMap };
  }

  public setMasterVolume(linear01: number, muted: boolean): void {
    this.masterGainTarget = Math.max(0, Math.min(1, linear01));
    this.masterMuted = muted;
  }

  public setLfeCutoff(hz: number): void {
    this.lfeCutoffHz = Math.max(60, Math.min(120, hz));
    this.lfeLp1.configure(this.sampleRate, this.lfeCutoffHz, 0.7071);
    this.lfeLp2.configure(this.sampleRate, this.lfeCutoffHz, 0.7071);
  }

  public setSpeakerTrim(speaker: SpeakerId, trim: Partial<SpeakerTrimState>): void {
    this.trims[speaker] = { ...this.trims[speaker], ...trim };
  }

  public setTargetGains(gains: SpeakerGainMap): void {
    for (const id of SPEAKER_IDS) {
      this.targetGains[id] = Math.max(0, Math.min(1, gains[id] ?? 0));
    }
  }

  /**
   * Identification mode: strictly isolates a single speaker (all other 11 target gains = 0).
   */
  public setSingleSpeaker(speaker: SpeakerId, signalType: TestSignalType): void {
    const gains = vbapPanner.createZeroGains();
    gains[speaker] = 1.0;
    this.setTargetGains(gains);
    this.signalType = signalType;
    this.activeScene = 'manual';
    this.sweepTime = 0;
    this.isPlaying = true;
  }

  public setPlayback(
    playing: boolean,
    signalType?: TestSignalType,
    sceneId?: SpatialSceneId
  ): void {
    if (signalType !== undefined) {
      if (signalType !== this.signalType) {
        this.sweepTime = 0;
      }
      this.signalType = signalType;
    }
    if (sceneId !== undefined) {
      if (sceneId !== this.activeScene) {
        this.sceneElapsedSec = 0;
      }
      this.activeScene = sceneId;
    }
    this.isPlaying = playing;
    if (!playing) {
      this.targetGains = vbapPanner.createZeroGains();
    }
  }

  public stopImmediate(): void {
    this.isPlaying = false;
    this.targetGains = vbapPanner.createZeroGains();
  }

  public getMeterSnapshot(): MeterSnapshot {
    return this.meterSnapshot;
  }

  private nextWhite(): number {
    // Fast xorshift32 PRNG in [-1, 1]
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState / 0xffffffff) * 2 - 1;
  }

  private nextPink(): number {
    const white = this.nextWhite();
    this.pinkB0 = 0.99886 * this.pinkB0 + white * 0.0555179;
    this.pinkB1 = 0.99332 * this.pinkB1 + white * 0.0750759;
    this.pinkB2 = 0.96900 * this.pinkB2 + white * 0.1538520;
    this.pinkB3 = 0.86650 * this.pinkB3 + white * 0.3104856;
    this.pinkB4 = 0.55000 * this.pinkB4 + white * 0.5329522;
    this.pinkB5 = -0.7616 * this.pinkB5 - white * 0.0168980;
    const pink =
      this.pinkB0 +
      this.pinkB1 +
      this.pinkB2 +
      this.pinkB3 +
      this.pinkB4 +
      this.pinkB5 +
      this.pinkB6 +
      white * 0.5362;
    this.pinkB6 = white * 0.115926;
    return pink * 0.11;
  }

  private nextSourceSample(dt: number, isLfeOnly: boolean): { full: number; lfeRaw: number } {
    if (this.signalType === 'scene' && this.activeScene !== 'manual') {
      return this.nextSceneSample(dt);
    }

    switch (this.signalType) {
      case 'pink': {
        const s = this.nextPink();
        return { full: s, lfeRaw: s * 1.4 };
      }
      case 'white': {
        const s = this.nextWhite() * 0.32;
        return { full: s, lfeRaw: s * 1.5 };
      }
      case 'sweep': {
        const duration = 5.0;
        const fStart = isLfeOnly ? 20 : 25;
        const fEnd = isLfeOnly ? Math.min(115, this.lfeCutoffHz - 5) : 16000;
        const t = this.sweepTime % duration;
        const freq = fStart * Math.pow(fEnd / fStart, t / duration);
        this.phase += 2 * Math.PI * freq * dt;
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
        this.sweepTime += dt;
        const s = Math.sin(this.phase) * 0.38;
        return { full: s, lfeRaw: s };
      }
      case 'sub-crossover': {
        const duration = 8.0;
        const t = this.sweepTime % duration;
        const freq = 20 * Math.pow(200 / 20, t / duration);
        this.phase += 2 * Math.PI * freq * dt;
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
        this.sweepTime += dt;
        const s = Math.sin(this.phase) * 0.42;
        return { full: s, lfeRaw: s };
      }
      case 'tone-440': {
        const freq = isLfeOnly ? 55 : 440;
        this.phase += 2 * Math.PI * freq * dt;
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
        const s = Math.sin(this.phase) * 0.35;
        return { full: s, lfeRaw: Math.sin(this.phase * (isLfeOnly ? 1 : 0.125)) * 0.4 };
      }
      case 'voice-chime': {
        // Soft calibration marker pulse behind Web Speech spoken announcement
        const t = this.sweepTime % 2.4;
        const env = t < 0.35 ? Math.sin((t / 0.35) * Math.PI) : 0;
        const f = isLfeOnly ? 60 : 523.25;
        this.phase += 2 * Math.PI * f * dt;
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
        this.sweepTime += dt;
        const s = Math.sin(this.phase) * 0.22 * env;
        return { full: s, lfeRaw: s * 1.4 };
      }
      default: {
        const s = this.nextPink();
        return { full: s, lfeRaw: s };
      }
    }
  }

  private nextSceneSample(dt: number): { full: number; lfeRaw: number } {
    const frame = evaluateSceneFrame(this.activeScene, this.sceneElapsedSec);
    this.sceneElapsedSec += dt;

    switch (this.activeScene) {
      case 'helicopter': {
        // Main rotor 15.5 Hz amplitude-modulated low-mid noise + turbine whine
        this.phase += 2 * Math.PI * (15.5 * frame.dopplerFactor) * dt;
        this.phase2 += 2 * Math.PI * (240 * frame.dopplerFactor) * dt;
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
        if (this.phase2 > 2 * Math.PI) this.phase2 -= 2 * Math.PI;
        const bladeEnv = Math.pow(0.5 + 0.5 * Math.sin(this.phase), 3.0);
        const air = this.nextPink();
        const thump = this.sceneLp1.process(air) * 2.4 * bladeEnv;
        const turbine = Math.sin(this.phase2) * 0.08 + this.sceneBp1.process(this.nextWhite()) * 0.16;
        const full = (thump + turbine) * frame.intensity;
        const lfeRaw = (thump * 1.4 + Math.sin(this.phase * 2) * 0.35 * bladeEnv) * frame.intensity;
        return { full, lfeRaw };
      }

      case 'thunderstorm': {
        // High-frequency rain shimmer + deep low-frequency rolling thunder rumble
        const w = this.nextWhite();
        const rain = this.sceneBp1.process(w) * 0.25 + this.nextPink() * 0.18;
        const thunderNoise = this.sceneLp1.process(this.nextPink()) * 2.8 * frame.thunderPulse;
        const full = rain + thunderNoise * 0.75;
        const lfeRaw = thunderNoise * 1.65;
        return { full, lfeRaw };
      }

      case 'jet-flyby': {
        // Broadband jet roar with Doppler-modulated resonant sweep + sub afterburner
        const pink = this.nextPink();
        const white = this.nextWhite();
        this.phase += 2 * Math.PI * (110 * frame.dopplerFactor) * dt;
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
        const roar = (pink * 0.9 + white * 0.16) * frame.intensity;
        const whine = Math.sin(this.phase * 4.2) * 0.06 * frame.intensity;
        const afterburner = Math.sin(this.phase * 0.5) * 0.35 * frame.intensity + pink * 0.8 * frame.intensity;
        return { full: roar + whine, lfeRaw: afterburner };
      }

      case 'concert-hall': {
        // Warm A-minor9 acoustic harmonic triad with gentle pulse envelope
        const beat = (this.sceneElapsedSec * 1.25) % 1.0;
        const env = 0.45 + 0.55 * Math.exp(-beat * 3.2);
        this.phase += 2 * Math.PI * 220.0 * dt; // A3
        this.phase2 += 2 * Math.PI * 329.63 * dt; // E4
        this.phase3 += 2 * Math.PI * 392.0 * dt; // G4
        if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
        if (this.phase2 > 2 * Math.PI) this.phase2 -= 2 * Math.PI;
        if (this.phase3 > 2 * Math.PI) this.phase3 -= 2 * Math.PI;
        const chord =
          (Math.sin(this.phase) * 0.45 +
            Math.sin(this.phase2) * 0.32 +
            Math.sin(this.phase3) * 0.23) *
          0.32 *
          env;
        const sub = Math.sin(this.phase * 0.25) * 0.28 * env; // A1 = 55 Hz
        return { full: chord, lfeRaw: sub };
      }

      case 'elevation-helix':
      default: {
        const s = this.nextPink() * 0.85;
        return { full: s, lfeRaw: s * 0.6 };
      }
    }
  }

  /**
   * Renders `numFrames` of interleaved float32 audio into `outInterleaved`
   * (length must be `numFrames * outputChannels`).
   * Guarantees click-free ramping, LFE <120Hz band-limiting, and digital silence on unrouted channels.
   */
  public renderInterleaved(outInterleaved: Float32Array, numFrames: number): void {
    const chCount = this.outputChannels;
    outInterleaved.fill(0, 0, numFrames * chCount);

    const dt = 1.0 / this.sampleRate;
    // Exponential gain smoother (~10 ms time constant)
    const smoothCoeff = 1.0 - Math.exp(-1.0 / (0.01 * this.sampleRate));

    // Check if only LFE is targeted (for LFE-specific sweep range)
    const isLfeOnly =
      this.targetGains.LFE > 0 &&
      SPEAKER_IDS.every((id) => id === 'LFE' || this.targetGains[id] === 0);

    const sumSq = new Float64Array(SPEAKER_IDS.length);
    const peak = new Float64Array(SPEAKER_IDS.length);

    const effMasterTarget = this.masterMuted ? 0 : this.masterGainTarget;

    // Precompute trim linear multipliers per speaker
    const trimMult = new Float32Array(SPEAKER_IDS.length);
    const outIndices = new Int32Array(SPEAKER_IDS.length);
    for (let s = 0; s < SPEAKER_IDS.length; s++) {
      const id = SPEAKER_IDS[s];
      const tr = this.trims[id];
      const mapped = this.channelMap[id];
      outIndices[s] = mapped !== null && mapped >= 0 && mapped < chCount ? mapped : -1;
      if (tr.muted || outIndices[s] === -1) {
        trimMult[s] = 0;
      } else {
        trimMult[s] = dbToLinear(tr.gainDb) * (tr.invertPolarity ? -1 : 1);
      }
    }

    for (let f = 0; f < numFrames; f++) {
      this.masterGainCurrent += (effMasterTarget - this.masterGainCurrent) * smoothCoeff;

      const src = this.isPlaying ? this.nextSourceSample(dt, isLfeOnly) : { full: 0, lfeRaw: 0 };
      // Strict 4th-order low-pass filter on LFE (<120 Hz)
      const lfeFiltered = this.lfeLp2.process(this.lfeLp1.process(src.lfeRaw));

      const frameBase = f * chCount;

      for (let s = 0; s < SPEAKER_IDS.length; s++) {
        const id = SPEAKER_IDS[s];
        const target = this.isPlaying ? this.targetGains[id] : 0;
        const curr = this.currentGains[id] + (target - this.currentGains[id]) * smoothCoeff;
        this.currentGains[id] = curr < 1e-6 && target === 0 ? 0 : curr;

        const outIdx = outIndices[s];
        if (outIdx === -1) continue;

        const rawSample = id === 'LFE' ? lfeFiltered : src.full;
        const sample = rawSample * this.currentGains[id] * this.masterGainCurrent * trimMult[s];
        // Soft clip safety limiter at ±0.99 to protect hardware tweeters
        const clamped = sample > 0.99 ? 0.99 : sample < -0.99 ? -0.99 : sample;

        outInterleaved[frameBase + outIdx] += clamped;

        const absVal = Math.abs(clamped);
        sumSq[s] += clamped * clamped;
        if (absVal > peak[s]) peak[s] = absVal;
      }
    }

    for (let s = 0; s < SPEAKER_IDS.length; s++) {
      const id = SPEAKER_IDS[s];
      const rms = Math.sqrt(sumSq[s] / Math.max(1, numFrames));
      this.meterSnapshot[id] = {
        rmsDb: linearToDb(rms),
        peakDb: linearToDb(peak[s])
      };
    }
  }
}
