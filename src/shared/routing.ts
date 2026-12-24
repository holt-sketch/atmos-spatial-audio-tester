import { OVERHEAD_SPEAKER_IDS, SPEAKER_IDS, type SpeakerId } from './speakers';

export type AudioBackendId =
  | 'windows-spatial-sound'
  | 'wasapi-shared'
  | 'wasapi-exclusive'
  | 'web-audio';

/**
 * Maps each logical speaker to a 0-based hardware/stream output channel index,
 * or null if the speaker is unrouted (e.g. height speakers on an 8-channel 7.1 device).
 */
export type ChannelMap = Record<SpeakerId, number | null>;

export type ChannelMapPresetId = 'windows-mask' | 'smpte-itu' | 'film';

export interface ChannelMapPreset {
  id: ChannelMapPresetId;
  name: string;
  description: string;
  /** Full 12-channel order (0-indexed output channel for each speaker) */
  order12: readonly SpeakerId[];
}

/**
 * Standard multichannel orderings:
 * - Windows channel-mask order (WAVEFORMATEXTENSIBLE & Chromium discrete 8ch Web Audio):
 *   FL, FR, FC, LFE, BL (SBL), BR (SBR), SL, SR, TFL, TFR, TBL (TRL), TBR (TRR)
 *   NOTE: Outputs 5/6 (indices 4/5) are Rears, outputs 7/8 (indices 6/7) are Sides!
 * - SMPTE / ITU 7.1.4:
 *   FL, FR, FC, LFE, SL, SR, SBL, SBR, TFL, TFR, TRL, TRR
 * - Film / Cinema (L C R Ls Rs Lrs Rrs LFE + Heights):
 *   FL, FC, FR, SL, SR, SBL, SBR, LFE, TFL, TFR, TRL, TRR
 */
export const CHANNEL_MAP_PRESETS: Record<ChannelMapPresetId, ChannelMapPreset> = {
  'windows-mask': {
    id: 'windows-mask',
    name: 'Windows Channel Mask (Default)',
    description: 'FL FR FC LFE SBL SBR SL SR + TFL TFR TRL TRR (Windows & Chromium Web Audio order)',
    order12: ['FL', 'FR', 'FC', 'LFE', 'SBL', 'SBR', 'SL', 'SR', 'TFL', 'TFR', 'TRL', 'TRR']
  },
  'smpte-itu': {
    id: 'smpte-itu',
    name: 'SMPTE / ITU',
    description: 'FL FR FC LFE SL SR SBL SBR + TFL TFR TRL TRR (Sides before Rears)',
    order12: ['FL', 'FR', 'FC', 'LFE', 'SL', 'SR', 'SBL', 'SBR', 'TFL', 'TFR', 'TRL', 'TRR']
  },
  film: {
    id: 'film',
    name: 'Film / Cinema',
    description: 'FL FC FR SL SR SBL SBR LFE + TFL TFR TRL TRR (Cinema dubbing order)',
    order12: ['FL', 'FC', 'FR', 'SL', 'SR', 'SBL', 'SBR', 'LFE', 'TFL', 'TFR', 'TRL', 'TRR']
  }
};

export function buildChannelMapFromPreset(
  presetId: ChannelMapPresetId,
  availableOutputs: number
): ChannelMap {
  const preset = CHANNEL_MAP_PRESETS[presetId];
  const map = {} as ChannelMap;
  for (const id of SPEAKER_IDS) {
    map[id] = null;
  }
  preset.order12.forEach((speakerId, idx) => {
    if (idx < availableOutputs) {
      map[speakerId] = idx;
    } else {
      map[speakerId] = null;
    }
  });
  return map;
}

export interface ChannelMapValidationResult {
  valid: boolean;
  errors: string[];
  unroutedSpeakers: SpeakerId[];
  unroutedHeights: SpeakerId[];
  duplicateOutputs: { outputChannel: number; speakers: SpeakerId[] }[];
  outOfRangeSpeakers: { speaker: SpeakerId; outputChannel: number }[];
}

/**
 * Validates that:
 * 1. Every assigned output index is an integer within [0, availableOutputs - 1].
 * 2. No two speakers share the same output channel (strict 1-to-1 bijection on routed channels).
 * 3. Reports unrouted speakers and specifically unrouted height speakers.
 */
export function validateChannelMap(
  map: ChannelMap,
  availableOutputs: number
): ChannelMapValidationResult {
  const errors: string[] = [];
  const unroutedSpeakers: SpeakerId[] = [];
  const outOfRangeSpeakers: { speaker: SpeakerId; outputChannel: number }[] = [];
  const outputToSpeakers = new Map<number, SpeakerId[]>();

  for (const speaker of SPEAKER_IDS) {
    const ch = map[speaker];
    if (ch === null || ch === undefined) {
      unroutedSpeakers.push(speaker);
      continue;
    }
    if (!Number.isInteger(ch) || ch < 0 || ch >= availableOutputs) {
      outOfRangeSpeakers.push({ speaker, outputChannel: ch });
      errors.push(
        `${speaker} is assigned to output #${ch + 1}, which is outside the device's ${availableOutputs}-channel range.`
      );
      continue;
    }
    const existing = outputToSpeakers.get(ch) ?? [];
    existing.push(speaker);
    outputToSpeakers.set(ch, existing);
  }

  const duplicateOutputs: { outputChannel: number; speakers: SpeakerId[] }[] = [];
  for (const [outputChannel, speakers] of outputToSpeakers.entries()) {
    if (speakers.length > 1) {
      duplicateOutputs.push({ outputChannel, speakers });
      errors.push(
        `Output #${outputChannel + 1} is assigned to multiple speakers: ${speakers.join(', ')}. Each output must carry at most one speaker.`
      );
    }
  }

  const unroutedHeights = OVERHEAD_SPEAKER_IDS.filter((id) => map[id] === null);

  return {
    valid: errors.length === 0,
    errors,
    unroutedSpeakers,
    unroutedHeights,
    duplicateOutputs,
    outOfRangeSpeakers
  };
}

/**
 * Assigns a speaker to an output channel while maintaining the strict 1-to-1 invariant:
 * if another speaker currently owns `targetOutput`, their assignments are swapped (or cleared).
 */
export function assignSpeakerOutput(
  currentMap: ChannelMap,
  speaker: SpeakerId,
  targetOutput: number | null
): ChannelMap {
  const next: ChannelMap = { ...currentMap };
  const previousOutput = currentMap[speaker];

  if (targetOutput === null) {
    next[speaker] = null;
    return next;
  }

  // Find if any other speaker already owns targetOutput
  for (const other of SPEAKER_IDS) {
    if (other !== speaker && next[other] === targetOutput) {
      next[other] = previousOutput;
      break;
    }
  }
  next[speaker] = targetOutput;
  return next;
}

export interface AudioDeviceInfo {
  id: string;
  name: string;
  isDefault: boolean;
  channels: number;
  sampleRate: number;
  channelMask: number;
  channelMaskNames: string[];
  spatialAudioSupported: boolean;
  spatialNativeStaticMask: number;
  spatialHasHeightObjects: boolean;
  spatialMaxDynamicObjects: number;
  spatialError?: string;
}

export interface BackendCapabilityReport {
  backend: AudioBackendId;
  deviceId: string;
  deviceName: string;
  channels: number;
  sampleRate: number;
  channelLayoutLabel: string;
  spatialAudioAvailable: boolean;
  spatialIncludesHeights: boolean;
  spatialMaxDynamicObjects: number;
  isNativeHelperConnected: boolean;
  errorMessage?: string;
}

export function getUnroutedReason(
  speaker: SpeakerId,
  report: BackendCapabilityReport
): string {
  const isHeight = OVERHEAD_SPEAKER_IDS.includes(speaker);
  if (isHeight && report.backend !== 'windows-spatial-sound') {
    if (report.channels <= 8) {
      return `This output exposes ${report.channels} channels (7.1 PCM). Height speakers over HDMI require Windows Spatial Sound with Dolby Atmos or DTS:X for Home Theater enabled.`;
    }
  }
  if (isHeight && report.backend === 'windows-spatial-sound' && !report.spatialIncludesHeights) {
    return 'Windows Spatial Sound is active, but the device native bed does not expose overhead height objects. Enable "Dolby Atmos for home theater" in Windows Sound Settings.';
  }
  return `No output channel assigned in the current ${report.channels}-channel routing map.`;
}
