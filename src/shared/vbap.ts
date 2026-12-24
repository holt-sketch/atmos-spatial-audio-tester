import {
  LISTENER_POS,
  PANNABLE_SPEAKER_IDS,
  SPEAKER_IDS,
  SPEAKER_MAP,
  type SpeakerId,
  type Vec3
} from './speakers';

export type SpeakerGainMap = Record<SpeakerId, number>;

interface UnitVec3 {
  x: number;
  y: number;
  z: number;
}

interface VbapTriplet {
  ids: [SpeakerId, SpeakerId, SpeakerId];
  /** Inverse of the 3x3 matrix [u0, u1, u2] stored in row-major order */
  inv: [
    number, number, number,
    number, number, number,
    number, number, number
  ];
}

function normalize(v: Vec3): UnitVec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-9) {
    return { x: 0, y: 0, z: -1 };
  }
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function invert3x3(
  a: UnitVec3,
  b: UnitVec3,
  c: UnitVec3
): [number, number, number, number, number, number, number, number, number] | null {
  // Matrix M has columns a, b, c:
  // [ a.x  b.x  c.x ]
  // [ a.y  b.y  c.y ]
  // [ a.z  b.z  c.z ]
  const m00 = a.x, m01 = b.x, m02 = c.x;
  const m10 = a.y, m11 = b.y, m12 = c.y;
  const m20 = a.z, m21 = b.z, m22 = c.z;

  const c00 = m11 * m22 - m12 * m21;
  const c01 = -(m10 * m22 - m12 * m20);
  const c02 = m10 * m21 - m11 * m20;

  const det = m00 * c00 + m01 * c01 + m02 * c02;
  if (Math.abs(det) < 1e-6) {
    return null;
  }

  const invDet = 1.0 / det;
  const c10 = -(m01 * m22 - m02 * m21);
  const c11 = m00 * m22 - m02 * m20;
  const c12 = -(m00 * m21 - m01 * m20);

  const c20 = m01 * m12 - m02 * m11;
  const c21 = -(m00 * m12 - m02 * m10);
  const c22 = m00 * m11 - m01 * m10;

  // Adjugate (transpose of cofactor matrix) * invDet
  return [
    c00 * invDet, c10 * invDet, c20 * invDet,
    c01 * invDet, c11 * invDet, c21 * invDet,
    c02 * invDet, c12 * invDet, c22 * invDet
  ];
}

/**
 * 3D VBAP triangulation of the 11 pannable speakers in a 7.1.4 hemisphere
 * (upper dome + ear-level ring; LFE is excluded and driven separately via low-pass bass send).
 *
 * Ear ring clockwise from front: FC -> FR -> SR -> SBR -> SBL -> SL -> FL -> FC
 * Overhead quad: TFL, TFR, TRR, TRL
 *
 * The triangulation covers the entire upper hemisphere smoothly with non-overlapping
 * spherical triangles, including the ceiling zenith via (TFL, TFR, TRR) and (TFL, TRR, TRL).
 */
const TRIPLETS_714: readonly [SpeakerId, SpeakerId, SpeakerId][] = [
  // Front upper facets
  ['FC', 'FR', 'TFR'],
  ['FC', 'TFR', 'TFL'],
  ['FC', 'TFL', 'FL'],
  // Left upper facets
  ['FL', 'TFL', 'SL'],
  ['SL', 'TFL', 'TRL'],
  ['SL', 'TRL', 'SBL'],
  // Right upper facets
  ['FR', 'SR', 'TFR'],
  ['SR', 'TRR', 'TFR'],
  ['SR', 'SBR', 'TRR'],
  // Rear upper facets
  ['SBL', 'TRL', 'TRR'],
  ['SBL', 'TRR', 'SBR'],
  // Ceiling zenith cap (two triangles across the 4 overhead speakers)
  ['TFL', 'TFR', 'TRR'],
  ['TFL', 'TRR', 'TRL']
];

/** Ear-level ring pairs in azimuth order for 2D horizon / below-ear projection */
const HORIZON_PAIRS: readonly [SpeakerId, SpeakerId][] = [
  ['FC', 'FR'],
  ['FR', 'SR'],
  ['SR', 'SBR'],
  ['SBR', 'SBL'],
  ['SBL', 'SL'],
  ['SL', 'FL'],
  ['FL', 'FC']
];

export class Vbap3DPanner {
  private readonly unitDirs: Record<SpeakerId, UnitVec3>;
  private readonly triplets: VbapTriplet[] = [];

  constructor() {
    const dirs = {} as Record<SpeakerId, UnitVec3>;
    for (const id of SPEAKER_IDS) {
      const sp = SPEAKER_MAP[id];
      dirs[id] = normalize({
        x: sp.position.x - LISTENER_POS.x,
        y: sp.position.y - LISTENER_POS.y,
        z: sp.position.z - LISTENER_POS.z
      });
    }
    this.unitDirs = dirs;

    for (const ids of TRIPLETS_714) {
      const inv = invert3x3(dirs[ids[0]], dirs[ids[1]], dirs[ids[2]]);
      if (inv) {
        this.triplets.push({ ids, inv });
      }
    }
  }

  public createZeroGains(): SpeakerGainMap {
    return {
      FL: 0,
      FC: 0,
      FR: 0,
      SL: 0,
      SR: 0,
      SBL: 0,
      SBR: 0,
      LFE: 0,
      TFL: 0,
      TFR: 0,
      TRL: 0,
      TRR: 0
    };
  }

  /**
   * Compute constant-power 3D VBAP gains for a sound source at `sourcePos` (room coords).
   * - `lfeSend`: 0..1 bass send level routed to LFE independently of VBAP panning.
   * - Guarantees all gains >= 0 and sum(g_i^2) === 1.0 across the 11 pannable speakers.
   */
  public computeGains(sourcePos: Vec3, lfeSend = 0.0): SpeakerGainMap {
    const gains = this.createZeroGains();
    const dx = sourcePos.x - LISTENER_POS.x;
    const dy = sourcePos.y - LISTENER_POS.y;
    const dz = sourcePos.z - LISTENER_POS.z;
    const dist = Math.hypot(dx, dy, dz);

    // If source is right at the listener's head center, distribute evenly across ear-level ring
    if (dist < 0.05) {
      const earIds: SpeakerId[] = ['FL', 'FC', 'FR', 'SL', 'SR', 'SBL', 'SBR'];
      const g = 1 / Math.sqrt(earIds.length);
      for (const id of earIds) {
        gains[id] = g;
      }
      gains.LFE = Math.max(0, Math.min(1, lfeSend));
      return gains;
    }

    // For positions slightly below ear level, clamp elevation gently to the horizon plane
    // so floor-level sources pan cleanly across the 7 ear-level bed speakers without collapsing.
    const clampedDy = Math.max(0, dy);
    const dir = normalize({ x: dx, y: clampedDy, z: dz });

    // 1. Search 3D VBAP triplets for the active spherical triangle (all barycentric gains >= 0)
    let bestTriplet: VbapTriplet | null = null;
    let bestGains: [number, number, number] = [0, 0, 0];
    let bestMinGain = -Infinity;

    for (const triplet of this.triplets) {
      const m = triplet.inv;
      const g0 = m[0] * dir.x + m[1] * dir.y + m[2] * dir.z;
      const g1 = m[3] * dir.x + m[4] * dir.y + m[5] * dir.z;
      const g2 = m[6] * dir.x + m[7] * dir.y + m[8] * dir.z;
      const minG = Math.min(g0, g1, g2);

      if (minG >= -1e-4 && minG > bestMinGain) {
        bestMinGain = minG;
        bestTriplet = triplet;
        bestGains = [Math.max(0, g0), Math.max(0, g1), Math.max(0, g2)];
      }
    }

    if (bestTriplet) {
      const norm = Math.hypot(bestGains[0], bestGains[1], bestGains[2]);
      if (norm > 1e-9) {
        gains[bestTriplet.ids[0]] = bestGains[0] / norm;
        gains[bestTriplet.ids[1]] = bestGains[1] / norm;
        gains[bestTriplet.ids[2]] = bestGains[2] / norm;

        // Subtle zenith smoothness: when pointing straight up near the ceiling center,
        // blend the two zenith triangles (TFL/TFR/TRR and TFL/TRR/TRL) symmetrically so all 4
        // overhead speakers share equal power directly above the listener.
        if (dir.y > 0.92) {
          const zenithBlend = (dir.y - 0.92) / 0.08;
          const overheadIds: SpeakerId[] = ['TFL', 'TFR', 'TRL', 'TRR'];
          for (const id of PANNABLE_SPEAKER_IDS) {
            const target = overheadIds.includes(id) ? 0.5 : 0;
            gains[id] = gains[id] * (1 - zenithBlend) + target * zenithBlend;
          }
          this.renormalizeConstantPower(gains);
        }

        gains.LFE = Math.max(0, Math.min(1, lfeSend));
        return gains;
      }
    }

    // 2. Fallback: 2D horizon pair VBAP (if source sits right on the ear-level seam)
    const hLen = Math.hypot(dx, dz);
    const hx = hLen > 1e-9 ? dx / hLen : 0;
    const hz = hLen > 1e-9 ? dz / hLen : -1;

    let bestPair: [SpeakerId, SpeakerId] | null = null;
    let bestPairGains: [number, number] = [0, 0];
    let bestPairMin = -Infinity;

    for (const [idA, idB] of HORIZON_PAIRS) {
      const uA = this.unitDirs[idA];
      const uB = this.unitDirs[idB];
      const aLen = Math.hypot(uA.x, uA.z) || 1;
      const bLen = Math.hypot(uB.x, uB.z) || 1;
      const ax = uA.x / aLen, az = uA.z / aLen;
      const bx = uB.x / bLen, bz = uB.z / bLen;
      const det = ax * bz - bx * az;
      if (Math.abs(det) < 1e-6) continue;
      const gA = (bz * hx - bx * hz) / det;
      const gB = (-az * hx + ax * hz) / det;
      const minG = Math.min(gA, gB);
      if (minG >= -1e-4 && minG > bestPairMin) {
        bestPairMin = minG;
        bestPair = [idA, idB];
        bestPairGains = [Math.max(0, gA), Math.max(0, gB)];
      }
    }

    if (bestPair) {
      const norm = Math.hypot(bestPairGains[0], bestPairGains[1]) || 1;
      gains[bestPair[0]] = bestPairGains[0] / norm;
      gains[bestPair[1]] = bestPairGains[1] / norm;
      gains.LFE = Math.max(0, Math.min(1, lfeSend));
      return gains;
    }

    // 3. Final safety fallback: nearest speaker gets gain 1.0
    let nearest: SpeakerId = 'FC';
    let bestDot = -Infinity;
    for (const id of PANNABLE_SPEAKER_IDS) {
      const u = this.unitDirs[id];
      const dot = u.x * dir.x + u.y * dir.y + u.z * dir.z;
      if (dot > bestDot) {
        bestDot = dot;
        nearest = id;
      }
    }
    gains[nearest] = 1.0;
    gains.LFE = Math.max(0, Math.min(1, lfeSend));
    return gains;
  }

  private renormalizeConstantPower(gains: SpeakerGainMap): void {
    let sumSq = 0;
    for (const id of PANNABLE_SPEAKER_IDS) {
      sumSq += gains[id] * gains[id];
    }
    if (sumSq > 1e-9) {
      const inv = 1.0 / Math.sqrt(sumSq);
      for (const id of PANNABLE_SPEAKER_IDS) {
        gains[id] *= inv;
      }
    }
  }
}

export const vbapPanner = new Vbap3DPanner();
