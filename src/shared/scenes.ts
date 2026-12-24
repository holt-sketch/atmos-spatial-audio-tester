import type { Vec3 } from './speakers';

export type SpatialSceneId =
  | 'manual'
  | 'helicopter'
  | 'thunderstorm'
  | 'jet-flyby'
  | 'concert-hall'
  | 'elevation-helix';

export type SceneCategory = 'manual' | 'cinema' | 'music' | 'calibration';

export interface SpatialSceneDef {
  id: SpatialSceneId;
  name: string;
  shortName: string;
  category: SceneCategory;
  subtitle: string;
  description: string;
  photoPath: string;
  cycleDurationSec: number;
  baseLfeSend: number;
  recommendedSignalNote: string;
}

export const SPATIAL_SCENES: readonly SpatialSceneDef[] = [
  {
    id: 'manual',
    name: 'Manual 3D Emitter',
    shortName: 'Manual',
    category: 'manual',
    subtitle: 'Free-Drag VBAP Sound Source',
    description:
      'Drag the emitter freely anywhere in the 6.0 × 6.0 × 2.8 m room. Hold Shift (or drag the vertical height rail) to sweep smoothly between ear level and the ceiling.',
    photoPath: './assets/photos/cinema-room.jpg',
    cycleDurationSec: 0,
    baseLfeSend: 0.25,
    recommendedSignalNote: 'Uses selected test signal (Pink, White, Tone, Pulse)'
  },
  {
    id: 'helicopter',
    name: 'Helicopter Flyover',
    shortName: 'Helicopter',
    category: 'cinema',
    subtitle: 'Cinema Action • Overhead Diagonal Pass',
    description:
      'Approaches from Rear Left, climbs sharply across the overhead canopy (TRL → TFL → TFR), and banks down toward Front Right with rotor thump, turbine whine, and LFE downwash.',
    photoPath: './assets/photos/scene-helicopter.jpg',
    cycleDurationSec: 12.0,
    baseLfeSend: 0.65,
    recommendedSignalNote: 'Procedural rotor blade thump + turbine + LFE sub-rumble'
  },
  {
    id: 'thunderstorm',
    name: 'Thunderstorm & Rain Canopy',
    shortName: 'Thunderstorm',
    category: 'cinema',
    subtitle: 'Cinema Ambience • Overhead Height Dome',
    description:
      'Enveloping rain canopy sweeping across all four ceiling speakers (TFL, TFR, TRL, TRR) punctuated by rolling overhead thunderclaps and deep LFE pressure waves.',
    photoPath: './assets/photos/scene-thunderstorm.jpg',
    cycleDurationSec: 14.0,
    baseLfeSend: 0.85,
    recommendedSignalNote: 'Filtered rain canopy + rolling overhead thunder transients'
  },
  {
    id: 'jet-flyby',
    name: 'Supersonic Jet Flyby',
    shortName: 'Jet Flyby',
    category: 'cinema',
    subtitle: 'Cinema Overhead • Front-to-Rear Zenith Pass',
    description:
      'High-speed fighter pass streaking from Front Center straight over the listening position across the ceiling to Rear Center with Doppler pitch drop and afterburner rumble.',
    photoPath: './assets/photos/scene-jet.jpg',
    cycleDurationSec: 8.5,
    baseLfeSend: 0.78,
    recommendedSignalNote: 'Doppler-shifted jet roar + sub-bass afterburner wake'
  },
  {
    id: 'concert-hall',
    name: 'Concert Hall 360° Stage',
    shortName: 'Concert Hall',
    category: 'music',
    subtitle: 'Spatial Music • Acoustic Orbit & Canopy Bloom',
    description:
      'Warm harmonic acoustic chords and rhythmic pulses orbiting smoothly around the 7 ear-level speakers with gentle vertical bloom into the overhead hall reflections.',
    photoPath: './assets/photos/scene-concert.jpg',
    cycleDurationSec: 16.0,
    baseLfeSend: 0.35,
    recommendedSignalNote: 'Warm harmonic ensemble synth + spatial hall bloom'
  },
  {
    id: 'elevation-helix',
    name: '3D Elevation Helix',
    shortName: 'Helix Sweep',
    category: 'calibration',
    subtitle: 'Calibration • Bed-to-Height Timbre Check',
    description:
      'Precision ascending and descending spiral moving from ear level (1.1 m) up to the ceiling dome (2.7 m) to verify seamless VBAP handoff and speaker timbre matching.',
    photoPath: './assets/photos/cinema-room.jpg',
    cycleDurationSec: 14.0,
    baseLfeSend: 0.2,
    recommendedSignalNote: 'Pink noise / harmonic calibration sweep along 3D helix'
  }
];

export const SCENE_MAP: Record<SpatialSceneId, SpatialSceneDef> = Object.fromEntries(
  SPATIAL_SCENES.map((s) => [s.id, s])
) as Record<SpatialSceneId, SpatialSceneDef>;

export interface SceneFrame {
  position: Vec3;
  lfeSend: number;
  dopplerFactor: number; // 0.65 .. 1.35
  intensity: number; // 0.2 .. 1.0
  thunderPulse: number; // 0 .. 1 transient trigger for thunderstorm
}

/**
 * Evaluates the exact 3D position and dynamic synthesis modulation for a real-life
 * cinema or music scene at `elapsedSec`.
 */
export function evaluateSceneFrame(sceneId: SpatialSceneId, elapsedSec: number): SceneFrame {
  switch (sceneId) {
    case 'helicopter': {
      const T = 12.0;
      const u = (elapsedSec % T) / T; // 0..1
      // Smooth S-curve diagonal pass from Rear Left (-2.5, 1.3, +2.6) -> overhead zenith -> Front Right (+2.5, 1.4, -2.6)
      const s = u < 0.85 ? u / 0.85 : 1.0 - (u - 0.85) / 0.15;
      const x = -2.4 + 4.8 * s + Math.sin(u * Math.PI * 4) * 0.25;
      const z = 2.5 - 5.0 * s;
      // Arches up to ceiling (2.68 m) near the center
      const arch = Math.sin(s * Math.PI);
      const y = 1.2 + 1.48 * arch;
      const dopplerFactor = 1.18 - 0.34 * s;
      const intensity = 0.55 + 0.45 * arch;
      const lfeSend = 0.35 + 0.5 * arch;
      return {
        position: { x, y, z },
        lfeSend,
        dopplerFactor,
        intensity,
        thunderPulse: 0
      };
    }

    case 'thunderstorm': {
      const T = 14.0;
      const u = (elapsedSec % T) / T;
      const angle = u * Math.PI * 2;
      // Sweeps across the overhead ceiling canopy (y = 2.55..2.72)
      const x = Math.cos(angle) * 1.9;
      const z = Math.sin(angle * 1.5) * 1.8;
      const y = 2.58 + 0.14 * Math.sin(angle * 2);
      // Periodic thunderclap bursts at u ≈ 0.18 and u ≈ 0.66
      const d1 = Math.abs(u - 0.18);
      const d2 = Math.abs(u - 0.66);
      const clap1 = d1 < 0.12 ? Math.exp(-d1 * 28) : 0;
      const clap2 = d2 < 0.14 ? Math.exp(-d2 * 24) : 0;
      const thunderPulse = Math.min(1, Math.max(clap1, clap2));
      return {
        position: { x, y, z },
        lfeSend: 0.25 + 0.75 * thunderPulse,
        dopplerFactor: 1.0,
        intensity: 0.65 + 0.35 * thunderPulse,
        thunderPulse
      };
    }

    case 'jet-flyby': {
      const T = 8.5;
      const u = (elapsedSec % T) / T;
      // Accelerating sweep from Front Center (-2.85) straight overhead to Rear Center (+2.85)
      const z = -2.85 + 5.7 * u;
      const x = Math.sin(u * Math.PI) * 0.25;
      const overheadBell = Math.sin(u * Math.PI);
      const y = 1.45 + 1.27 * Math.pow(overheadBell, 0.7);
      // Classic strong Doppler shift as jet passes zenith (u = 0.5)
      const dopplerFactor = 1.32 - 0.62 * (1 / (1 + Math.exp(-(u - 0.48) * 10)));
      const intensity = 0.35 + 0.65 * Math.pow(overheadBell, 0.6);
      return {
        position: { x, y, z },
        lfeSend: 0.3 + 0.65 * overheadBell,
        dopplerFactor,
        intensity,
        thunderPulse: 0
      };
    }

    case 'concert-hall': {
      const T = 16.0;
      const u = (elapsedSec % T) / T;
      const angle = u * Math.PI * 2 - Math.PI / 2; // starts at Front Center (-Z)
      const radius = 2.15;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      // Smoothly rises into the hall acoustic canopy and returns to stage ear-height
      const y = 1.25 + 0.75 * (0.5 - 0.5 * Math.cos(u * Math.PI * 4));
      return {
        position: { x, y, z },
        lfeSend: 0.3,
        dopplerFactor: 1.0,
        intensity: 0.85,
        thunderPulse: 0
      };
    }

    case 'elevation-helix': {
      const T = 14.0;
      const u = (elapsedSec % T) / T;
      const angle = u * Math.PI * 4 - Math.PI / 2; // 2 full 360° revolutions per cycle
      const elevWave = 0.5 - 0.5 * Math.cos(u * Math.PI * 2); // 0 -> 1 -> 0
      const radius = 2.25 - 0.75 * elevWave;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const y = 1.1 + 1.62 * elevWave;
      return {
        position: { x, y, z },
        lfeSend: 0.18,
        dopplerFactor: 1.0,
        intensity: 0.9,
        thunderPulse: 0
      };
    }

    default:
      return {
        position: { x: 0, y: 1.1, z: -1.8 },
        lfeSend: 0.25,
        dopplerFactor: 1.0,
        intensity: 0.9,
        thunderPulse: 0
      };
  }
}
