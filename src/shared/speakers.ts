export type SpeakerId =
  | 'FL'
  | 'FC'
  | 'FR'
  | 'SL'
  | 'SR'
  | 'SBL'
  | 'SBR'
  | 'LFE'
  | 'TFL'
  | 'TFR'
  | 'TRL'
  | 'TRR';

export type SpeakerLayer = 'ear' | 'lfe' | 'overhead';

export interface Vec3 {
  x: number; // -3.0 (left) to +3.0 (right)
  y: number; //  0.0 (floor) to +2.8 (ceiling)
  z: number; // -3.0 (front/TV) to +3.0 (rear)
}

export interface RoomDimensions {
  width: number;  // 6.0 m
  depth: number;  // 6.0 m
  height: number; // 2.8 m
  listenerHeight: number; // 1.1 m
}

export const DEFAULT_ROOM: RoomDimensions = {
  width: 6.0,
  depth: 6.0,
  height: 2.8,
  listenerHeight: 1.1
};

export const LISTENER_POS: Vec3 = {
  x: 0,
  y: DEFAULT_ROOM.listenerHeight,
  z: 0
};

export interface SpeakerDef {
  id: SpeakerId;
  name: string;
  shortLabel: string;
  spokenName: string;
  layer: SpeakerLayer;
  /** Physical position in room coordinates (meters, origin at floor center, -Z = front wall) */
  position: Vec3;
  /** Azimuth in degrees from listener (0 = front center, - = left, + = right) */
  azimuthDeg: number;
  /** Elevation in degrees from listener ear height (0 = ear level, + = overhead) */
  elevationDeg: number;
  /** Recommended Dolby / ITU angle range for visual arcs */
  recommendedArc?: { minDeg: number; maxDeg: number };
  /** Windows WAVEFORMATEXTENSIBLE dwChannelMask bit name */
  windowsChannelName: string;
  /** Windows dwChannelMask bit value */
  windowsChannelBit: number;
  /** Windows ISpatialAudioClient AudioObjectType name */
  spatialObjectName: string;
  /** Windows ISpatialAudioClient AudioObjectType bit value */
  spatialObjectBit: number;
  /** Reference hardware photograph path */
  photoPath: string;
  /** Whether this speaker participates in 3D VBAP spatial panning (false for LFE) */
  isPannable: boolean;
}

/**
 * 7.1.4 Dolby Atmos Reference Layout inside 6.0m x 6.0m x 2.8m room
 * Listener ear position: (0, 1.1, 0)
 * Overhead speakers at ~±45° azimuth and ~37° elevation on ceiling (y = 2.74m):
 *   dy = 2.74 - 1.10 = 1.64 m
 *   horizontal radius r = 1.64 / tan(37°) ≈ 2.176 m
 *   x = ±r * sin(45°) ≈ ±1.54 m, z = ±r * cos(45°) ≈ ±1.54 m
 */
export const SPEAKERS_714: readonly SpeakerDef[] = [
  {
    id: 'FL',
    name: 'Front Left',
    shortLabel: 'FL',
    spokenName: 'Front Left',
    layer: 'ear',
    position: { x: -1.42, y: 1.1, z: -2.46 },
    azimuthDeg: -30,
    elevationDeg: 0,
    recommendedArc: { minDeg: -30, maxDeg: -22 },
    windowsChannelName: 'SPEAKER_FRONT_LEFT',
    windowsChannelBit: 0x1,
    spatialObjectName: 'AudioObjectType_FrontLeft',
    spatialObjectBit: 0x00000004,
    photoPath: './assets/photos/speaker-monitor.jpg',
    isPannable: true
  },
  {
    id: 'FC',
    name: 'Front Center',
    shortLabel: 'FC',
    spokenName: 'Front Center',
    layer: 'ear',
    position: { x: 0.0, y: 1.02, z: -2.62 },
    azimuthDeg: 0,
    elevationDeg: 0,
    recommendedArc: { minDeg: -3, maxDeg: 3 },
    windowsChannelName: 'SPEAKER_FRONT_CENTER',
    windowsChannelBit: 0x4,
    spatialObjectName: 'AudioObjectType_FrontCenter',
    spatialObjectBit: 0x00000010,
    photoPath: './assets/photos/speaker-monitor.jpg',
    isPannable: true
  },
  {
    id: 'FR',
    name: 'Front Right',
    shortLabel: 'FR',
    spokenName: 'Front Right',
    layer: 'ear',
    position: { x: 1.42, y: 1.1, z: -2.46 },
    azimuthDeg: 30,
    elevationDeg: 0,
    recommendedArc: { minDeg: 22, maxDeg: 30 },
    windowsChannelName: 'SPEAKER_FRONT_RIGHT',
    windowsChannelBit: 0x2,
    spatialObjectName: 'AudioObjectType_FrontRight',
    spatialObjectBit: 0x00000008,
    photoPath: './assets/photos/speaker-monitor.jpg',
    isPannable: true
  },
  {
    id: 'LFE',
    name: 'Subwoofer (LFE)',
    shortLabel: 'LFE',
    spokenName: 'Subwoofer, Low Frequency Effects',
    layer: 'lfe',
    position: { x: -2.18, y: 0.28, z: -2.52 },
    azimuthDeg: -41,
    elevationDeg: -16,
    windowsChannelName: 'SPEAKER_LOW_FREQUENCY',
    windowsChannelBit: 0x8,
    spatialObjectName: 'AudioObjectType_LowFrequency',
    spatialObjectBit: 0x00000020,
    photoPath: './assets/photos/speaker-subwoofer.jpg',
    isPannable: false
  },
  {
    id: 'SL',
    name: 'Side Left',
    shortLabel: 'SL',
    spokenName: 'Side Surround Left',
    layer: 'ear',
    position: { x: -2.65, y: 1.15, z: 0.15 },
    azimuthDeg: -93,
    elevationDeg: 0,
    recommendedArc: { minDeg: -110, maxDeg: -90 },
    windowsChannelName: 'SPEAKER_SIDE_LEFT',
    windowsChannelBit: 0x200,
    spatialObjectName: 'AudioObjectType_SideLeft',
    spatialObjectBit: 0x00000040,
    photoPath: './assets/photos/speaker-monitor.jpg',
    isPannable: true
  },
  {
    id: 'SR',
    name: 'Side Right',
    shortLabel: 'SR',
    spokenName: 'Side Surround Right',
    layer: 'ear',
    position: { x: 2.65, y: 1.15, z: 0.15 },
    azimuthDeg: 93,
    elevationDeg: 0,
    recommendedArc: { minDeg: 90, maxDeg: 110 },
    windowsChannelName: 'SPEAKER_SIDE_RIGHT',
    windowsChannelBit: 0x400,
    spatialObjectName: 'AudioObjectType_SideRight',
    spatialObjectBit: 0x00000080,
    photoPath: './assets/photos/speaker-monitor.jpg',
    isPannable: true
  },
  {
    id: 'SBL',
    name: 'Rear Left',
    shortLabel: 'SBL',
    spokenName: 'Rear Surround Left',
    layer: 'ear',
    position: { x: -1.68, y: 1.15, z: 2.38 },
    azimuthDeg: -145,
    elevationDeg: 0,
    recommendedArc: { minDeg: -150, maxDeg: -135 },
    windowsChannelName: 'SPEAKER_BACK_LEFT',
    windowsChannelBit: 0x10,
    spatialObjectName: 'AudioObjectType_BackLeft',
    spatialObjectBit: 0x00000100,
    photoPath: './assets/photos/speaker-monitor.jpg',
    isPannable: true
  },
  {
    id: 'SBR',
    name: 'Rear Right',
    shortLabel: 'SBR',
    spokenName: 'Rear Surround Right',
    layer: 'ear',
    position: { x: 1.68, y: 1.15, z: 2.38 },
    azimuthDeg: 145,
    elevationDeg: 0,
    recommendedArc: { minDeg: 135, maxDeg: 150 },
    windowsChannelName: 'SPEAKER_BACK_RIGHT',
    windowsChannelBit: 0x20,
    spatialObjectName: 'AudioObjectType_BackRight',
    spatialObjectBit: 0x00000200,
    photoPath: './assets/photos/speaker-monitor.jpg',
    isPannable: true
  },
  {
    id: 'TFL',
    name: 'Top Front Left',
    shortLabel: 'TFL',
    spokenName: 'Top Front Left, Overhead',
    layer: 'overhead',
    position: { x: -1.54, y: 2.74, z: -1.54 },
    azimuthDeg: -45,
    elevationDeg: 37,
    recommendedArc: { minDeg: -55, maxDeg: -35 },
    windowsChannelName: 'SPEAKER_TOP_FRONT_LEFT',
    windowsChannelBit: 0x1000,
    spatialObjectName: 'AudioObjectType_TopFrontLeft',
    spatialObjectBit: 0x00000400,
    photoPath: './assets/photos/speaker-ceiling.jpg',
    isPannable: true
  },
  {
    id: 'TFR',
    name: 'Top Front Right',
    shortLabel: 'TFR',
    spokenName: 'Top Front Right, Overhead',
    layer: 'overhead',
    position: { x: 1.54, y: 2.74, z: -1.54 },
    azimuthDeg: 45,
    elevationDeg: 37,
    recommendedArc: { minDeg: 35, maxDeg: 55 },
    windowsChannelName: 'SPEAKER_TOP_FRONT_RIGHT',
    windowsChannelBit: 0x4000,
    spatialObjectName: 'AudioObjectType_TopFrontRight',
    spatialObjectBit: 0x00000800,
    photoPath: './assets/photos/speaker-ceiling.jpg',
    isPannable: true
  },
  {
    id: 'TRL',
    name: 'Top Rear Left',
    shortLabel: 'TRL',
    spokenName: 'Top Rear Left, Overhead',
    layer: 'overhead',
    position: { x: -1.54, y: 2.74, z: 1.54 },
    azimuthDeg: -135,
    elevationDeg: 37,
    recommendedArc: { minDeg: -145, maxDeg: -125 },
    windowsChannelName: 'SPEAKER_TOP_BACK_LEFT',
    windowsChannelBit: 0x8000,
    spatialObjectName: 'AudioObjectType_TopBackLeft',
    spatialObjectBit: 0x00001000,
    photoPath: './assets/photos/speaker-ceiling.jpg',
    isPannable: true
  },
  {
    id: 'TRR',
    name: 'Top Rear Right',
    shortLabel: 'TRR',
    spokenName: 'Top Rear Right, Overhead',
    layer: 'overhead',
    position: { x: 1.54, y: 2.74, z: 1.54 },
    azimuthDeg: 135,
    elevationDeg: 37,
    recommendedArc: { minDeg: 125, maxDeg: 145 },
    windowsChannelName: 'SPEAKER_TOP_BACK_RIGHT',
    windowsChannelBit: 0x20000,
    spatialObjectName: 'AudioObjectType_TopBackRight',
    spatialObjectBit: 0x00002000,
    photoPath: './assets/photos/speaker-ceiling.jpg',
    isPannable: true
  }
] as const;

export const SPEAKER_MAP: Record<SpeakerId, SpeakerDef> = Object.fromEntries(
  SPEAKERS_714.map((s) => [s.id, s])
) as Record<SpeakerId, SpeakerDef>;

export const SPEAKER_IDS: readonly SpeakerId[] = SPEAKERS_714.map((s) => s.id);

export const PANNABLE_SPEAKER_IDS: readonly SpeakerId[] = SPEAKERS_714.filter(
  (s) => s.isPannable
).map((s) => s.id);

export const OVERHEAD_SPEAKER_IDS: readonly SpeakerId[] = ['TFL', 'TFR', 'TRL', 'TRR'];

/** Calculate physical distance (meters) from listener ear position */
export function getSpeakerDistanceMeters(speaker: SpeakerDef, listener: Vec3 = LISTENER_POS): number {
  const dx = speaker.position.x - listener.x;
  const dy = speaker.position.y - listener.y;
  const dz = speaker.position.z - listener.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Speed of sound at 20°C = 343 m/s -> acoustic propagation delay in milliseconds */
export function getAcousticDelayMs(distanceMeters: number): number {
  return (distanceMeters / 343.0) * 1000.0;
}

/** Adjacent speaker pairs for timbre-matching and phase/polarity A/B checks */
export interface SpeakerPairPreset {
  id: string;
  label: string;
  speakers: [SpeakerId, SpeakerId];
  description: string;
}

export const ADJACENT_PAIR_PRESETS: readonly SpeakerPairPreset[] = [
  {
    id: 'front-lr',
    label: 'FL / FR',
    speakers: ['FL', 'FR'],
    description: 'Front Left & Right stereo imaging & polarity check'
  },
  {
    id: 'front-center',
    label: 'FL / FC',
    speakers: ['FL', 'FC'],
    description: 'Front Left to Center timbre match'
  },
  {
    id: 'side-lr',
    label: 'SL / SR',
    speakers: ['SL', 'SR'],
    description: 'Side Surrounds symmetry check'
  },
  {
    id: 'rear-lr',
    label: 'SBL / SBR',
    speakers: ['SBL', 'SBR'],
    description: 'Rear Surrounds symmetry check'
  },
  {
    id: 'top-front',
    label: 'TFL / TFR',
    speakers: ['TFL', 'TFR'],
    description: 'Top Front Heights overhead symmetry'
  },
  {
    id: 'top-rear',
    label: 'TRL / TRR',
    speakers: ['TRL', 'TRR'],
    description: 'Top Rear Heights overhead symmetry'
  },
  {
    id: 'bed-to-height',
    label: 'FL / TFL',
    speakers: ['FL', 'TFL'],
    description: 'Ear-level to Overhead timbre transition'
  }
];
