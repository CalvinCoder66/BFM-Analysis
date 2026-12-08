/**
 * Fit the shared missile model (data/missile-model.json) to the game's launch tables.
 *
 * 1. Drag: every table shot is flown at the game's maximum range; the residual is the log of our
 *    time to the target over the game's time of flight. Levenberg–Marquardt on the log of the
 *    curve's Cx values and of the lift-drag factor, starting from the G7 curve.
 * 2. End condition: the median closing speed at impact of those shots, per aspect, leaving out
 *    shots the missile's lifetime cut short.
 * 3. Check: `maxRange` against each shot's range.
 *
 * Run with `mise run data:fit-missiles`.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Missile, missileSchema } from '../src/data/missile-schema';
import {
  launchTableShots,
  type MissileModel,
  maxRange,
  simulateFlyout,
  type TableShot,
} from '../src/physics/missile';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const MACH = [0, 0.6, 0.8, 0.9, 1.0, 1.1, 1.2, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0];
/**
 * Weight on the curvature of the curve's departure from the G7 shape (log Cx − log G7). Without
 * it the fit trades subsonic drag for lift drag and makes a near-zero subsonic Cx; 3 gave the best
 * fit of the weights tried (0.3, 1, 3, 10) and keeps a G7-like shape.
 */
const SMOOTHNESS = 3;
/** The G7 ballistic drag curve at MACH, the shape the community reads the game as using. */
const G7 = [
  0.1198, 0.1194, 0.1242, 0.1464, 0.3803, 0.4014, 0.3884, 0.344, 0.298, 0.2697, 0.2424, 0.1935,
  0.1618, 0.1618,
];

const missiles: Missile[] = readdirSync(join(ROOT, 'data/missiles'), {
  recursive: true,
  encoding: 'utf8',
})
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) =>
    missileSchema.parse(JSON.parse(readFileSync(join(ROOT, 'data/missiles', f), 'utf8'))),
  );
// Differently named missiles often fly the same; fit each distinct one once.
const distinct = new Map<string, Missile>();
for (const m of missiles) {
  const { id, name, aliases, notes, ...physics } = m;
  distinct.set(JSON.stringify(physics), m);
}
const shots: { missile: Missile; shot: TableShot }[] = [...distinct.values()].flatMap((missile) =>
  launchTableShots(missile).map((shot) => ({ missile, shot })),
);

const NO_END = { headOn: Number.NEGATIVE_INFINITY, goingAway: Number.NEGATIVE_INFINITY };

const model = (p: number[]): MissileModel => ({
  mach: MACH,
  cx: p.slice(0, MACH.length).map(Math.exp),
  liftDragFactor: Math.exp(p[MACH.length] as number),
  minClosing_ms: NO_END,
});

function timeErrors(m: MissileModel): number[] {
  return shots.map(({ missile, shot }) => {
    const flyout = simulateFlyout(missile, shot.launch, shot.target, {
      model: m,
      ignoreLimits: true,
      ignoreLock: true,
    });
    if (flyout.outcome.kind === 'hit') return Math.log(flyout.outcome.time_s / shot.time_s);
    // A miss: the time of closest approach plus the time to fly the miss distance, which joins
    // up with the hit time at the hit radius and keeps the cost smooth.
    const nearest = flyout.missile.reduce((a, b) =>
      b.rangeToTarget_m < a.rangeToTarget_m ? b : a,
    );
    const time = nearest.t_s + nearest.rangeToTarget_m / nearest.speed_ms;
    return Math.log(time / shot.time_s);
  });
}

function residuals(p: number[]): number[] {
  const r = timeErrors(model(p));
  const d = MACH.map((_, i) => (p[i] as number) - Math.log(G7[i] as number));
  for (let i = 1; i < MACH.length - 1; i++) {
    r.push(SMOOTHNESS * ((d[i - 1] as number) - 2 * (d[i] as number) + (d[i + 1] as number)));
  }
  return r;
}

const sumSq = (r: number[]) => r.reduce((s, v) => s + v * v, 0);

/** Read an entry of a matrix stored row by row. */
const cell = (m: number[], cols: number, r: number, c: number) => m[r * cols + c] as number;

/** Solve A·x = b by Gaussian elimination with partial pivoting; A is n×n, row by row. */
function solve(a: number[], b: number[]): number[] {
  const n = b.length;
  const cols = n + 1;
  const m: number[] = [];
  for (let r = 0; r < n; r++) m.push(...a.slice(r * n, r * n + n), b[r] as number);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) {
      if (Math.abs(cell(m, cols, r, c)) > Math.abs(cell(m, cols, pivot, c))) pivot = r;
    }
    for (let k = 0; k < cols; k++) {
      const top = cell(m, cols, c, k);
      m[c * cols + k] = cell(m, cols, pivot, k);
      m[pivot * cols + k] = top;
    }
    for (let r = c + 1; r < n; r++) {
      const f = cell(m, cols, r, c) / cell(m, cols, c, c);
      for (let k = c; k < cols; k++)
        m[r * cols + k] = cell(m, cols, r, k) - f * cell(m, cols, c, k);
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = cell(m, cols, r, n);
    for (let k = r + 1; k < n; k++) sum -= cell(m, cols, r, k) * (x[k] as number);
    x[r] = sum / cell(m, cols, r, r);
  }
  return x;
}

function levenbergMarquardt(p0: number[], iterations = 25): number[] {
  let p = [...p0];
  let r = residuals(p);
  let cost = sumSq(r);
  let lambda = 1e-2;
  const n = p.length;
  for (let it = 0; it < iterations; it++) {
    const h = 0.02;
    // Jacobian columns by forward differences.
    const jac = p.map((_, j) => {
      const q = [...p];
      q[j] = (q[j] as number) + h;
      return residuals(q).map((v, i) => (v - (r[i] as number)) / h);
    });
    const dot = (u: number[], w: number[]) => u.reduce((s, v, i) => s + v * (w[i] as number), 0);
    const jtj = jac.flatMap((ca) => jac.map((cb) => dot(ca, cb)));
    const jtr = jac.map((col) => -dot(col, r));
    let improved = false;
    for (let tries = 0; tries < 6 && !improved; tries++) {
      const damped = jtj.map((v, i) => (i % (n + 1) === 0 ? v * (1 + lambda) : v));
      const step = solve(damped, jtr);
      const q = p.map((v, i) => v + (step[i] as number));
      const rq = residuals(q);
      const cq = sumSq(rq);
      if (cq < cost) {
        [p, r, cost, improved] = [q, rq, cq, true];
        lambda /= 3;
      } else {
        lambda *= 4;
      }
    }
    console.log(`iteration ${it + 1}: cost ${cost.toFixed(4)}, λ ${lambda.toExponential(1)}`);
    if (!improved) break;
  }
  return p;
}

function summary(errors: number[]) {
  const pct = errors.map((e) => Math.abs(Math.exp(e) - 1) * 100).sort((a, b) => a - b);
  const at = (q: number) => pct[Math.min(pct.length - 1, Math.floor(q * pct.length))] as number;
  return { shots: pct.length, median: at(0.5), p90: at(0.9) };
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
};

const { gamePatch } = JSON.parse(readFileSync(join(ROOT, 'data/missile-model.json'), 'utf8')) as {
  gamePatch: string;
};
console.log(`${shots.length} table shots over ${distinct.size} distinct missiles`);

// 1. Drag. Start from G7 with lift drag as lift × angle of attack, so every run is the same.
const start = [...G7.map(Math.log), 0];
console.log('time of flight, G7', summary(timeErrors(model(start))));
const fitted = model(levenbergMarquardt(start));
const timeFit = summary(timeErrors(fitted));
console.log('time of flight, fitted', timeFit);

// 2. End condition: closing speed at impact of the shots no limit cut short.
const closing = { headOn: [] as number[], goingAway: [] as number[] };
for (const { missile, shot } of shots) {
  if (shot.time_s >= 0.98 * missile.timeLife_s) continue;
  const flyout = simulateFlyout(missile, shot.launch, shot.target, {
    model: fitted,
    ignoreLock: true,
  });
  const last = flyout.missile.at(-1);
  if (flyout.outcome.kind !== 'hit' || last === undefined) continue;
  closing[shot.target.aspect === 'head-on' ? 'headOn' : 'goingAway'].push(last.closing_ms);
}
const end = { headOn: median(closing.headOn), goingAway: median(closing.goingAway) };
const full: MissileModel = { ...fitted, minClosing_ms: end };
console.log('end condition, closing speed (m/s)', end);

// 3. Maximum range against the tables.
const rangeErrors = shots.map(({ missile, shot }) => {
  const { range_m, ...target } = shot.target;
  const r = maxRange(missile, shot.launch, target, full, { ignoreLock: true });
  return r === null ? Math.log(3) : Math.log(r.range_m / range_m);
});
const rangeFit = summary(rangeErrors);
console.log('maximum range', rangeFit);

const round = (v: number, digits: number) => Number(v.toFixed(digits));
writeFileSync(
  join(ROOT, 'data/missile-model.json'),
  `${JSON.stringify(
    {
      source:
        `Fitted by mise run data:fit-missiles to the launch tables of ${shots.length} shots over ` +
        `${distinct.size} distinct missiles. Time of flight within ${timeFit.median.toFixed(1)}% ` +
        `(median) and ${timeFit.p90.toFixed(1)}% (90th percentile); maximum range within ` +
        `${rangeFit.median.toFixed(1)}% and ${rangeFit.p90.toFixed(1)}%.`,
      gamePatch,
      mach: MACH,
      cx: fitted.cx.map((v) => round(v, 4)),
      liftDragFactor: round(fitted.liftDragFactor, 3),
      minClosing_ms: { headOn: Math.round(end.headOn), goingAway: Math.round(end.goingAway) },
    },
    null,
    2,
  )}\n`,
);
