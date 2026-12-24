/**
 * Atmos Spatial Audio Tester — Web Audio AudioWorklet Processor
 * Runs off the main UI thread for discrete multichannel Web Audio output (up to 8ch / 7.1).
 * Mirrors the shared DSP engine: pink/white/sweep/sub-crossover/cinema synths,
 * 4th-order LFE low-pass (<120Hz), click-free gain ramping, trims, polarity, and dBFS metering.
 */

const SPEAKER_IDS = [
  'FL', 'FC', 'FR', 'LFE', 'SL', 'SR', 'SBL', 'SBR', 'TFL', 'TFR', 'TRL', 'TRR'
];

class BiquadLowPass {
  constructor(sr, fc, q = 0.70710678) {
    this.z1 = 0;
    this.z2 = 0;
    this.configure(sr, fc, q);
  }
  configure(sr, fc, q = 0.70710678) {
    const f = Math.max(10, Math.min(fc, sr * 0.45));
    const w0 = (2 * Math.PI * f) / sr;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = ((1 - cosW0) / 2) / a0;
    this.b1 = (1 - cosW0) / a0;
    this.b2 = ((1 - cosW0) / 2) / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

class BiquadBandPass {
  constructor(sr, fc, q = 1.0) {
    this.z1 = 0;
    this.z2 = 0;
    this.configure(sr, fc, q);
  }
  configure(sr, fc, q = 1.0) {
    const f = Math.max(20, Math.min(fc, sr * 0.45));
    const w0 = (2 * Math.PI * f) / sr;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

function dbToLinear(db) {
  return Math.pow(10, db / 20);
}

function linearToDb(v) {
  return v <= 1e-5 ? -96 : Math.max(-96, 20 * Math.log10(v));
}

class AtmosDspProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.isPlaying = false;
    this.signalType = 'pink';
    this.activeScene = 'manual';
    this.masterGainTarget = 0.7;
    this.masterGainCurrent = 0.7;
    this.masterMuted = false;
    this.lfeCutoffHz = 120;

    // Default Windows channel-mask order for 8-channel discrete Web Audio
    this.channelMap = {
      FL: 0, FR: 1, FC: 2, LFE: 3, SBL: 4, SBR: 5, SL: 6, SR: 7,
      TFL: null, TFR: null, TRL: null, TRR: null
    };

    this.targetGains = {};
    this.currentGains = {};
    this.trims = {};
    for (const id of SPEAKER_IDS) {
      this.targetGains[id] = 0;
      this.currentGains[id] = 0;
      this.trims[id] = { gainDb: 0, invertPolarity: false, muted: false };
    }

    this.rng = 0x12345678;
    this.b0 = 0; this.b1 = 0; this.b2 = 0; this.b3 = 0; this.b4 = 0; this.b5 = 0; this.b6 = 0;
    this.phase = 0;
    this.phase2 = 0;
    this.phase3 = 0;
    this.sweepTime = 0;
    this.sceneTime = 0;

    this.lfeLp1 = new BiquadLowPass(sampleRate, this.lfeCutoffHz, 0.7071);
    this.lfeLp2 = new BiquadLowPass(sampleRate, this.lfeCutoffHz, 0.7071);
    this.sceneBp1 = new BiquadBandPass(sampleRate, 900, 1.2);
    this.sceneLp1 = new BiquadLowPass(sampleRate, 160, 0.8);

    this.meterFrames = 0;
    this.sumSq = new Float64Array(SPEAKER_IDS.length);
    this.peak = new Float64Array(SPEAKER_IDS.length);

    this.port.onmessage = (ev) => this.handleMessage(ev.data);
  }

  handleMessage(msg) {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case 'single-speaker': {
        for (const id of SPEAKER_IDS) this.targetGains[id] = 0;
        if (msg.speaker) this.targetGains[msg.speaker] = 1.0;
        this.signalType = msg.signalType || 'pink';
        this.activeScene = 'manual';
        this.sweepTime = 0;
        this.isPlaying = true;
        break;
      }
      case 'gains': {
        if (msg.gains) {
          for (const id of SPEAKER_IDS) {
            this.targetGains[id] = Math.max(0, Math.min(1, msg.gains[id] || 0));
          }
        }
        break;
      }
      case 'playback': {
        if (msg.signalType && msg.signalType !== this.signalType) {
          this.sweepTime = 0;
        }
        if (msg.signalType) this.signalType = msg.signalType;
        if (msg.sceneId && msg.sceneId !== this.activeScene) {
          this.sceneTime = 0;
        }
        if (msg.sceneId) this.activeScene = msg.sceneId;
        this.isPlaying = !!msg.playing;
        if (!this.isPlaying) {
          for (const id of SPEAKER_IDS) this.targetGains[id] = 0;
        }
        break;
      }
      case 'stop': {
        this.isPlaying = false;
        for (const id of SPEAKER_IDS) this.targetGains[id] = 0;
        break;
      }
      case 'channel-map': {
        if (msg.channelMap) this.channelMap = { ...msg.channelMap };
        break;
      }
      case 'master': {
        if (typeof msg.volume === 'number') {
          this.masterGainTarget = Math.max(0, Math.min(1, msg.volume));
        }
        if (typeof msg.muted === 'boolean') {
          this.masterMuted = msg.muted;
        }
        break;
      }
      case 'lfe-cutoff': {
        if (typeof msg.hz === 'number') {
          this.lfeCutoffHz = Math.max(60, Math.min(120, msg.hz));
          this.lfeLp1.configure(sampleRate, this.lfeCutoffHz, 0.7071);
          this.lfeLp2.configure(sampleRate, this.lfeCutoffHz, 0.7071);
        }
        break;
      }
      case 'trim': {
        if (msg.speaker && this.trims[msg.speaker]) {
          this.trims[msg.speaker] = { ...this.trims[msg.speaker], ...msg.trim };
        }
        break;
      }
    }
  }

  nextWhite() {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return (this.rng / 0xffffffff) * 2 - 1;
  }

  nextPink() {
    const w = this.nextWhite();
    this.b0 = 0.99886 * this.b0 + w * 0.0555179;
    this.b1 = 0.99332 * this.b1 + w * 0.0750759;
    this.b2 = 0.96900 * this.b2 + w * 0.1538520;
    this.b3 = 0.86650 * this.b3 + w * 0.3104856;
    this.b4 = 0.55000 * this.b4 + w * 0.5329522;
    this.b5 = -0.7616 * this.b5 - w * 0.0168980;
    const p = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362;
    this.b6 = w * 0.115926;
    return p * 0.11;
  }

  nextSceneSample(dt) {
    const t = this.sceneTime;
    this.sceneTime += dt;

    if (this.activeScene === 'helicopter') {
      const u = (t % 12.0) / 12.0;
      const s = u < 0.85 ? u / 0.85 : 1 - (u - 0.85) / 0.15;
      const arch = Math.sin(s * Math.PI);
      const doppler = 1.18 - 0.34 * s;
      const intensity = 0.55 + 0.45 * arch;
      this.phase = (this.phase + 2 * Math.PI * 15.5 * doppler * dt) % (2 * Math.PI);
      this.phase2 = (this.phase2 + 2 * Math.PI * 240 * doppler * dt) % (2 * Math.PI);
      const bladeEnv = Math.pow(0.5 + 0.5 * Math.sin(this.phase), 3.0);
      const thump = this.sceneLp1.process(this.nextPink()) * 2.4 * bladeEnv;
      const turbine = Math.sin(this.phase2) * 0.08 + this.sceneBp1.process(this.nextWhite()) * 0.16;
      return {
        full: (thump + turbine) * intensity,
        lfeRaw: (thump * 1.4 + Math.sin(this.phase * 2) * 0.35 * bladeEnv) * intensity
      };
    }

    if (this.activeScene === 'thunderstorm') {
      const u = (t % 14.0) / 14.0;
      const d1 = Math.abs(u - 0.18);
      const d2 = Math.abs(u - 0.66);
      const thunder = Math.min(1, Math.max(d1 < 0.12 ? Math.exp(-d1 * 28) : 0, d2 < 0.14 ? Math.exp(-d2 * 24) : 0));
      const rain = this.sceneBp1.process(this.nextWhite()) * 0.25 + this.nextPink() * 0.18;
      const rumble = this.sceneLp1.process(this.nextPink()) * 2.8 * thunder;
      return { full: rain + rumble * 0.75, lfeRaw: rumble * 1.65 };
    }

    if (this.activeScene === 'jet-flyby') {
      const u = (t % 8.5) / 8.5;
      const bell = Math.sin(u * Math.PI);
      const doppler = 1.32 - 0.62 * (1 / (1 + Math.exp(-(u - 0.48) * 10)));
      const intensity = 0.35 + 0.65 * Math.pow(bell, 0.6);
      this.phase = (this.phase + 2 * Math.PI * 110 * doppler * dt) % (2 * Math.PI);
      const pink = this.nextPink();
      const roar = (pink * 0.9 + this.nextWhite() * 0.16) * intensity;
      const whine = Math.sin(this.phase * 4.2) * 0.06 * intensity;
      return {
        full: roar + whine,
        lfeRaw: (Math.sin(this.phase * 0.5) * 0.35 + pink * 0.8) * intensity
      };
    }

    if (this.activeScene === 'concert-hall') {
      const beat = (t * 1.25) % 1.0;
      const env = 0.45 + 0.55 * Math.exp(-beat * 3.2);
      this.phase = (this.phase + 2 * Math.PI * 220 * dt) % (2 * Math.PI);
      this.phase2 = (this.phase2 + 2 * Math.PI * 329.63 * dt) % (2 * Math.PI);
      this.phase3 = (this.phase3 + 2 * Math.PI * 392.0 * dt) % (2 * Math.PI);
      const chord = (Math.sin(this.phase) * 0.45 + Math.sin(this.phase2) * 0.32 + Math.sin(this.phase3) * 0.23) * 0.32 * env;
      return { full: chord, lfeRaw: Math.sin(this.phase * 0.25) * 0.28 * env };
    }

    const s = this.nextPink() * 0.85;
    return { full: s, lfeRaw: s * 0.6 };
  }

  nextSample(dt, isLfeOnly) {
    if (this.signalType === 'scene' && this.activeScene !== 'manual') {
      return this.nextSceneSample(dt);
    }
    if (this.signalType === 'pink') {
      const s = this.nextPink();
      return { full: s, lfeRaw: s * 1.4 };
    }
    if (this.signalType === 'white') {
      const s = this.nextWhite() * 0.32;
      return { full: s, lfeRaw: s * 1.5 };
    }
    if (this.signalType === 'sweep') {
      const dur = 5.0;
      const f0 = isLfeOnly ? 20 : 25;
      const f1 = isLfeOnly ? Math.min(115, this.lfeCutoffHz - 5) : 16000;
      const t = this.sweepTime % dur;
      const freq = f0 * Math.pow(f1 / f0, t / dur);
      this.phase = (this.phase + 2 * Math.PI * freq * dt) % (2 * Math.PI);
      this.sweepTime += dt;
      const s = Math.sin(this.phase) * 0.38;
      return { full: s, lfeRaw: s };
    }
    if (this.signalType === 'sub-crossover') {
      const dur = 8.0;
      const t = this.sweepTime % dur;
      const freq = 20 * Math.pow(200 / 20, t / dur);
      this.phase = (this.phase + 2 * Math.PI * freq * dt) % (2 * Math.PI);
      this.sweepTime += dt;
      const s = Math.sin(this.phase) * 0.42;
      return { full: s, lfeRaw: s };
    }
    if (this.signalType === 'tone-440') {
      const f = isLfeOnly ? 55 : 440;
      this.phase = (this.phase + 2 * Math.PI * f * dt) % (2 * Math.PI);
      const s = Math.sin(this.phase) * 0.35;
      return { full: s, lfeRaw: Math.sin(this.phase * (isLfeOnly ? 1 : 0.125)) * 0.4 };
    }
    if (this.signalType === 'voice-chime') {
      const t = this.sweepTime % 2.4;
      const env = t < 0.35 ? Math.sin((t / 0.35) * Math.PI) : 0;
      const f = isLfeOnly ? 60 : 523.25;
      this.phase = (this.phase + 2 * Math.PI * f * dt) % (2 * Math.PI);
      this.sweepTime += dt;
      const s = Math.sin(this.phase) * 0.22 * env;
      return { full: s, lfeRaw: s * 1.4 };
    }
    const s = this.nextPink();
    return { full: s, lfeRaw: s };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const chCount = output.length;
    const numFrames = output[0].length;
    for (let c = 0; c < chCount; c++) {
      output[c].fill(0);
    }

    const dt = 1.0 / sampleRate;
    const smooth = 1.0 - Math.exp(-1.0 / (0.01 * sampleRate));
    const effMasterTarget = this.masterMuted ? 0 : this.masterGainTarget;

    let isLfeOnly = this.targetGains.LFE > 0;
    if (isLfeOnly) {
      for (const id of SPEAKER_IDS) {
        if (id !== 'LFE' && this.targetGains[id] > 0) {
          isLfeOnly = false;
          break;
        }
      }
    }

    const outIdx = new Int32Array(SPEAKER_IDS.length);
    const trimMult = new Float32Array(SPEAKER_IDS.length);
    for (let s = 0; s < SPEAKER_IDS.length; s++) {
      const id = SPEAKER_IDS[s];
      const mapped = this.channelMap[id];
      const tr = this.trims[id];
      outIdx[s] = mapped !== null && mapped !== undefined && mapped >= 0 && mapped < chCount ? mapped : -1;
      trimMult[s] = tr.muted || outIdx[s] === -1 ? 0 : dbToLinear(tr.gainDb) * (tr.invertPolarity ? -1 : 1);
    }

    for (let f = 0; f < numFrames; f++) {
      this.masterGainCurrent += (effMasterTarget - this.masterGainCurrent) * smooth;
      const src = this.isPlaying ? this.nextSample(dt, isLfeOnly) : { full: 0, lfeRaw: 0 };
      const lfeFiltered = this.lfeLp2.process(this.lfeLp1.process(src.lfeRaw));

      for (let s = 0; s < SPEAKER_IDS.length; s++) {
        const id = SPEAKER_IDS[s];
        const target = this.isPlaying ? this.targetGains[id] : 0;
        let curr = this.currentGains[id] + (target - this.currentGains[id]) * smooth;
        if (curr < 1e-6 && target === 0) curr = 0;
        this.currentGains[id] = curr;

        const c = outIdx[s];
        if (c === -1) continue;

        const raw = id === 'LFE' ? lfeFiltered : src.full;
        let sample = raw * curr * this.masterGainCurrent * trimMult[s];
        if (sample > 0.99) sample = 0.99;
        else if (sample < -0.99) sample = -0.99;

        output[c][f] += sample;

        const a = Math.abs(sample);
        this.sumSq[s] += sample * sample;
        if (a > this.peak[s]) this.peak[s] = a;
      }
    }

    this.meterFrames += numFrames;
    if (this.meterFrames >= 1536) {
      const meters = {};
      for (let s = 0; s < SPEAKER_IDS.length; s++) {
        const rms = Math.sqrt(this.sumSq[s] / this.meterFrames);
        meters[SPEAKER_IDS[s]] = {
          rmsDb: linearToDb(rms),
          peakDb: linearToDb(this.peak[s])
        };
        this.sumSq[s] = 0;
        this.peak[s] = 0;
      }
      this.meterFrames = 0;
      this.port.postMessage({ type: 'meters', meters });
    }

    return true;
  }
}

registerProcessor('atmos-dsp-processor', AtmosDspProcessor);
