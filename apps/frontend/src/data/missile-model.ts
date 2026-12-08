import { z } from 'zod';
import json from '../../../../data/missile-model.json';
import type { MissileModel } from '../physics/missile';

const increasing = (values: number[]) =>
  values.every((v, i) => i === 0 || v > (values[i - 1] ?? v));

/**
 * What every missile shares: the drag curve (times each missile's `cxK`), the lift-drag factor
 * and the end condition of a maximum-range shot, fitted to the game's launch tables by
 * `mise run data:fit-missiles`. See docs/plans/missile-flyouts.md.
 */
export const missileModelSchema = z
  .object({
    /** How the curve was made, and how well it reproduces the launch tables. */
    source: z.string().min(1),
    gamePatch: z.string().min(1),
    mach: z.array(z.number().nonnegative()).min(2).refine(increasing),
    cx: z.array(z.number().positive()),
    liftDragFactor: z.number().nonnegative(),
    minClosing_ms: z.object({ headOn: z.number(), goingAway: z.number() }),
  })
  .refine((d) => d.cx.length === d.mach.length, { message: 'one cx per Mach', path: ['cx'] });

export const MISSILE_MODEL: MissileModel = missileModelSchema.parse(json);
