import { describe, expect, it } from 'vitest';
import { PANNABLE_SPEAKER_IDS, SPEAKER_MAP, type SpeakerId } from '@shared/speakers';
import { vbapPanner } from '@shared/vbap';

describe('Vbap3DPanner (7.1.4 3D Triangulation)', () => {
  it('produces non-negative constant-power gains (sum of squares === 1.0) across the entire 3D room', () => {
    const samples = [
      { x: -2.0, y: 1.1, z: -2.2 },
      { x: 0.0, y: 1.1, z: -2.5 },
      { x: 2.2, y: 1.1, z: -1.8 },
      { x: -2.5, y: 1.1, z: 0.2 },
      { x: 2.5, y: 1.1, z: 0.2 },
      { x: -1.6, y: 1.1, z: 2.3 },
      { x: 1.6, y: 1.1, z: 2.3 },
      { x: -1.5, y: 2.7, z: -1.5 },
      { x: 1.5, y: 2.7, z: -1.5 },
      { x: -1.5, y: 2.7, z: 1.5 },
      { x: 1.5, y: 2.7, z: 1.5 },
      { x: 0.0, y: 2.75, z: 0.0 },
      { x: 0.4, y: 1.9, z: -0.9 }
    ];

    for (const pos of samples) {
      const gains = vbapPanner.computeGains(pos, 0.3);
      let sumSq = 0;
      for (const id of PANNABLE_SPEAKER_IDS) {
        expect(gains[id]).toBeGreaterThanOrEqual(0);
        expect(gains[id]).toBeLessThanOrEqual(1.0001);
        sumSq += gains[id] * gains[id];
      }
      expect(sumSq).toBeCloseTo(1.0, 4);
      // LFE is driven independently via lfeSend
      expect(gains.LFE).toBeCloseTo(0.3, 5);
    }
  });

  it('is dominated by the exact nearest speaker when the sound source is placed at each speaker position', () => {
    for (const id of PANNABLE_SPEAKER_IDS) {
      const sp = SPEAKER_MAP[id];
      const gains = vbapPanner.computeGains(sp.position, 0);
      let dominant: SpeakerId = 'FL';
      let maxG = -1;
      for (const candidate of PANNABLE_SPEAKER_IDS) {
        if (gains[candidate] > maxG) {
          maxG = gains[candidate];
          dominant = candidate;
        }
      }
      expect(dominant).toBe(id);
      expect(maxG).toBeGreaterThan(0.95);
    }
  });

  it('routes overhead energy symmetrically across TFL, TFR, TRL, TRR directly above the listener', () => {
    const gains = vbapPanner.computeGains({ x: 0, y: 2.75, z: 0 }, 0);
    const overheadSumSq =
      gains.TFL ** 2 + gains.TFR ** 2 + gains.TRL ** 2 + gains.TRR ** 2;
    expect(overheadSumSq).toBeGreaterThan(0.98);
    expect(gains.TFL).toBeCloseTo(0.5, 2);
    expect(gains.TFR).toBeCloseTo(0.5, 2);
    expect(gains.TRL).toBeCloseTo(0.5, 2);
    expect(gains.TRR).toBeCloseTo(0.5, 2);
  });

  it('never pans LFE as a spatial target when lfeSend is 0', () => {
    const gains = vbapPanner.computeGains(SPEAKER_MAP.LFE.position, 0);
    expect(gains.LFE).toBe(0);
  });
});
