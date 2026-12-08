import { z } from 'zod';

// Mirrors the pipeline's MissileFile (apps/pipeline/src/bfm_pipeline/extract/missiles.py and
// output.py). All values SI, angles in radians. See docs/plans/missile-flyouts.md.

const increasing = (values: number[]) =>
  values.every((v, i) => i === 0 || v > (values[i - 1] ?? v));

/** Weapon file stem, as named by the aircraft loadouts (`stores…weapons[].id`). */
const stemSchema = z.string().regex(/^[a-z0-9_]+$/);

/** Constant thrust from `start_s` for `duration_s`, burning `massLost_kg` at a steady rate. */
const motorStageSchema = z.object({
  start_s: z.number().nonnegative(),
  duration_s: z.number().positive(),
  thrust_N: z.number().nonnegative(),
  massLost_kg: z.number().nonnegative(),
});

/**
 * One shot from the game's launch tables: fired at `launchMach` against a target flying straight
 * at `targetMach` along the line of sight (positive: flying away; negative: head-on).
 */
const launchCaseSchema = z.object({
  launchMach: z.number().positive(),
  targetMach: z.number(),
  /** The longest launch range, and that shot's time of flight. */
  range_m: z.number().positive(),
  time_s: z.number().positive(),
});

/** The game's maximum launch ranges at one altitude. */
const launchTableSchema = z.object({
  altitude_m: z.number().nonnegative(),
  cases: z.array(launchCaseSchema).min(1),
});

export const missileSchema = z
  .object({
    id: stemSchema,
    name: z.string().min(1),
    /** Other weapon files with the same name and physics (`_default`, per-aircraft copies). */
    aliases: z.array(stemSchema).default([]),
    source: z.literal('datamine'),
    gamePatch: z.string().min(1),
    provenance: z.object({
      datamineRef: z.string().min(1),
      commit: z.string().regex(/^[0-9a-f]{7,40}$/),
      /** Checked against in-game shots or the game's comparison tool. */
      validated: z.boolean(),
    }),
    notes: z.string(),
    mass_kg: z.number().positive(),
    /** Body diameter; the drag reference area is π·(calibre/2)². */
    caliber_m: z.number().positive(),
    length_m: z.number().positive(),
    motor: z.array(motorStageSchema).min(1),
    /** Thrust multiplier against ambient pressure (AIM-54), linear in between, clamped. */
    pressureThrust: z
      .object({ pressure_Pa: z.array(z.number().positive()), mult: z.array(z.number().positive()) })
      .optional(),
    /**
     * Drag and lift settings. `cxK` multiplies the shared drag-vs-Mach curve; the rest keep the
     * game's names until the flyout physics pins down their meaning.
     */
    aero: z.object({
      cxK: z.number().positive(),
      wingAreaMult: z.number().positive(),
      finsAoa_rad: z.number().positive(),
      finsLatAccel: z.number().positive(),
      /** No `finsLatAccel` in the game files: it is the missile's G cap instead (an estimate). */
      liftEstimated: z.boolean().optional(),
      cyK: z.number().positive().optional(),
      cyMaxAoa: z.number().positive().optional(),
      cyMach: z
        .object({
          mach: z.array(z.number().positive()).refine(increasing),
          mult: z.array(z.number().positive()),
        })
        .optional(),
      thrustVectoringAngle: z.number().positive().optional(),
    }),
    /** The game clamps missile speed to this. */
    maxSpeed_ms: z.number().positive(),
    /** The missile self-destructs at `timeLife_s` or `maxDistance_m`, whichever comes first. */
    timeLife_s: z.number().positive(),
    maxDistance_m: z.number().positive(),
    guidance: z.object({
      /** Infrared, semi-active radar or active radar homing. */
      seeker: z.enum(['ir', 'sarh', 'arh']),
      inertial: z.boolean(),
      datalink: z.boolean(),
      /** Straight flight after launch before the autopilot steers. */
      straightFlight_s: z.number().nonnegative(),
      /** How long guidance works; the missile flies on unguided after. */
      workTime_s: z.number().positive(),
      /** Proportional-navigation gain. */
      navigationGain: z.number().positive(),
      /** The most G the autopilot asks for. */
      maxG: z.number().positive(),
      loft: z
        .object({
          elevation_rad: z.number(),
          targetElevation_rad: z.number(),
          angleToAccelMult: z.number(),
          targetOmegaMax: z.number(),
        })
        .optional(),
      /** Active radar missiles: the range at which the seeker locks on by itself. */
      activeRange_m: z.number().positive().optional(),
      /** Infrared missiles: the farthest launch that gets a seeker lock; unguided beyond it. */
      lockRange_m: z.number().positive().optional(),
    }),
    /** The game's launch tables, by altitude; empty for missiles with range-only tables. */
    launchTables: z.array(launchTableSchema),
  })
  .refine((m) => m.motor.reduce((sum, s) => sum + s.massLost_kg, 0) < m.mass_kg, {
    message: 'the motor burns more than the missile weighs',
    path: ['motor'],
  });

export type Missile = z.infer<typeof missileSchema>;
export type LaunchTable = z.infer<typeof launchTableSchema>;
export type LaunchCase = z.infer<typeof launchCaseSchema>;
