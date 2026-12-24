import { describe, expect, it } from 'vitest';
import {
  assignSpeakerOutput,
  buildChannelMapFromPreset,
  validateChannelMap
} from '@shared/routing';

describe('Channel Map Routing & Validation', () => {
  it('builds Windows channel-mask default with Rears on 5/6 (idx 4/5) and Sides on 7/8 (idx 6/7)', () => {
    const map8 = buildChannelMapFromPreset('windows-mask', 8);
    expect(map8.FL).toBe(0);
    expect(map8.FR).toBe(1);
    expect(map8.FC).toBe(2);
    expect(map8.LFE).toBe(3);
    expect(map8.SBL).toBe(4);
    expect(map8.SBR).toBe(5);
    expect(map8.SL).toBe(6);
    expect(map8.SR).toBe(7);
    expect(map8.TFL).toBeNull();
    expect(map8.TFR).toBeNull();
    expect(map8.TRL).toBeNull();
    expect(map8.TRR).toBeNull();

    const validation = validateChannelMap(map8, 8);
    expect(validation.valid).toBe(true);
    expect(validation.unroutedHeights).toEqual(['TFL', 'TFR', 'TRL', 'TRR']);
  });

  it('builds a full 12-channel 7.1.4 bijection with zero unrouted speakers', () => {
    const map12 = buildChannelMapFromPreset('windows-mask', 12);
    const validation = validateChannelMap(map12, 12);
    expect(validation.valid).toBe(true);
    expect(validation.unroutedSpeakers).toHaveLength(0);
    expect(validation.unroutedHeights).toHaveLength(0);
    expect(validation.duplicateOutputs).toHaveLength(0);
  });

  it('rejects duplicate output assignments where two speakers share an output', () => {
    const map = buildChannelMapFromPreset('smpte-itu', 12);
    map.FR = map.FL; // intentional collision on output 0
    const validation = validateChannelMap(map, 12);
    expect(validation.valid).toBe(false);
    expect(validation.duplicateOutputs).toHaveLength(1);
    expect(validation.duplicateOutputs[0].outputChannel).toBe(0);
  });

  it('rejects out-of-range output assignments', () => {
    const map = buildChannelMapFromPreset('windows-mask', 8);
    map.TFL = 9; // out of range for 8ch
    const validation = validateChannelMap(map, 8);
    expect(validation.valid).toBe(false);
    expect(validation.outOfRangeSpeakers).toEqual([{ speaker: 'TFL', outputChannel: 9 }]);
  });

  it('preserves strict 1-to-1 invariant via swap when reassigning an occupied output', () => {
    const map = buildChannelMapFromPreset('windows-mask', 12);
    const updated = assignSpeakerOutput(map, 'SL', 4); // 4 was owned by SBL
    expect(updated.SL).toBe(4);
    expect(updated.SBL).toBe(6); // swapped cleanly with SL's previous channel
    expect(validateChannelMap(updated, 12).valid).toBe(true);
  });
});
