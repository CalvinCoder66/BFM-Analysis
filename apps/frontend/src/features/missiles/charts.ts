/**
 * Plotly figures for the Missiles view: the side view of each flyout, and speed, distance to the
 * target and G against time. Pure builders, unit-tested directly.
 */
import type { Data, Layout } from 'plotly.js';
import { isa } from '../../physics/atmosphere';
import { SPEED_UNITS, type SpeedUnit } from '../../shared/format';
import { AXIS, type Figure, FONT_FAMILY, HOVER_LABEL } from '../charts/series';
import {
  type FlyoutEventKind,
  MISS_REASONS,
  type MissileSample,
  type Shot,
  type Shots,
  TARGET_COLOUR,
} from './shots';

export type MissileChartId = 'side' | 'speed' | 'range' | 'g';
export type SpeedMode = 'mach' | 'speed';

export interface MissileChartOptions {
  unit: SpeedUnit;
  speedMode: SpeedMode;
}

/** Tick spacing for time marks: the smallest round step giving at most ten marks. */
export function tickStep(duration_s: number): number {
  return [1, 2, 5, 10, 15, 20, 30, 60].find((s) => duration_s / s <= 10) ?? 120;
}

/** A missile point at time t, interpolated between the fixed steps. */
export function pointAt(points: readonly MissileSample[], t: number): MissileSample | undefined {
  const last = points.at(-1);
  if (!last || t > last.t_s) return undefined;
  const i = points.findIndex((p) => p.t_s >= t);
  const b = points[i];
  const a = points[i - 1];
  if (!b || !a || b.t_s === t) return b;
  const f = (t - a.t_s) / (b.t_s - a.t_s);
  const mix = (k: keyof MissileSample) => a[k] + (b[k] - a[k]) * f;
  return {
    t_s: t,
    x_m: mix('x_m'),
    h_m: mix('h_m'),
    speed_ms: mix('speed_ms'),
    mach: mix('mach'),
    gPulled: mix('gPulled'),
    gAvailable: mix('gAvailable'),
    rangeToTarget_m: mix('rangeToTarget_m'),
    closing_ms: mix('closing_ms'),
  };
}

const EVENT_LABELS: Record<FlyoutEventKind, string> = {
  ignition: 'Motor lights',
  stage2: 'Second stage lights',
  burnout: 'Motor burns out',
  guidanceStart: 'Guidance starts',
  loftEnd: 'Loft ends, dives on the target',
  terminal: 'Seeker goes active',
};
/** Events marked on the charts; ignition and guidance start sit at launch for most missiles. */
const MARKED_EVENTS: readonly FlyoutEventKind[] = ['burnout', 'stage2', 'loftEnd', 'terminal'];
const EVENT_SYMBOLS: Partial<Record<FlyoutEventKind, string>> = {
  burnout: 'diamond',
  stage2: 'diamond-open',
  loftEnd: 'triangle-down',
  terminal: 'star',
};

export const shotLabel = (s: Shot) => (s.count ? `${s.missile.name} ×${s.count}` : s.missile.name);

const duration = (shots: Shots) =>
  Math.max(0, ...shots.shots.map((s) => s.flyout.missile.at(-1)?.t_s ?? 0));

function layout(xTitle: string, yTitle: string): Partial<Layout> {
  return {
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: '#0b1222',
    font: { color: '#cbd5e1', family: FONT_FAMILY, size: 12 },
    hoverlabel: HOVER_LABEL,
    // Room above the plot for two legend rows below the mode bar, for loads with many missiles.
    margin: { l: 64, r: 20, t: 72, b: 50 },
    legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom', font: { size: 11 } },
    xaxis: { ...AXIS, title: { text: xTitle } },
    yaxis: { ...AXIS, title: { text: yTitle } },
  };
}

/** Event markers along a trace, at each marked event the missile reaches. */
function eventMarkers(
  shot: Shot,
  x: (p: MissileSample) => number,
  y: (p: MissileSample) => number,
): Data[] {
  const events = shot.flyout.events.filter((e) => MARKED_EVENTS.includes(e.kind));
  const points = events.flatMap((e) => {
    const p = pointAt(shot.flyout.missile, e.t_s);
    return p ? [{ e, p }] : [];
  });
  if (points.length === 0) return [];
  return [
    {
      type: 'scatter',
      mode: 'markers',
      name: `${shot.missile.name} events`,
      legendgroup: shot.missile.id,
      showlegend: false,
      x: points.map(({ p }) => x(p)),
      y: points.map(({ p }) => y(p)),
      text: points.map(({ e }) => `${EVENT_LABELS[e.kind]} · ${e.t_s.toFixed(1)} s`),
      marker: {
        color: shot.colour,
        size: 9,
        symbol: points.map(({ e }) => EVENT_SYMBOLS[e.kind] ?? 'circle'),
        line: { color: '#0b1222', width: 1 },
      },
      hovertemplate: '%{text}<extra>%{fullData.legendgroup}</extra>',
    },
  ];
}

/** Hit (×) or miss (○) where the flyout ends. */
function outcomeMarker(
  shot: Shot,
  x: (p: MissileSample) => number,
  y: (p: MissileSample) => number,
): Data[] {
  const end = shot.flyout.missile.at(-1);
  if (!end) return [];
  const { outcome } = shot.flyout;
  const hit = outcome.kind === 'hit';
  return [
    {
      type: 'scatter',
      mode: 'markers',
      name: `${shot.missile.name} ${hit ? 'hit' : 'miss'}`,
      legendgroup: shot.missile.id,
      showlegend: false,
      x: [x(end)],
      y: [y(end)],
      marker: {
        color: shot.colour,
        size: 14,
        symbol: hit ? 'x-thin-open' : 'circle-open',
        line: { color: shot.colour, width: 3 },
      },
      hovertemplate: `${
        hit
          ? `Hit at ${outcome.time_s.toFixed(1)} s, Mach ${outcome.mach.toFixed(2)}`
          : `Miss: ${MISS_REASONS[outcome.reason]}, ${Math.round(outcome.closest_m).toLocaleString('en-GB')} m at closest`
      }<extra>${shot.missile.name}</extra>`,
    },
  ];
}

const km = (m: number) => m / 1000;

/**
 * Side view: altitude against ground range for each missile and the target, with time marks on
 * every path so positions at the same moment line up.
 */
export function sideViewChart(shots: Shots, { trueScale = false } = {}): Figure {
  const step = tickStep(duration(shots));
  const data: Data[] = shots.shots.flatMap((shot): Data[] => {
    const path = shot.flyout.missile;
    const ticks = path.filter(
      (p, i) => i > 0 && Math.round(p.t_s * 1000) % Math.round(step * 1000) === 0,
    );
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: shotLabel(shot),
        legendgroup: shot.missile.id,
        x: path.map((p) => km(p.x_m)),
        y: path.map((p) => p.h_m),
        customdata: path.map((p) => [p.t_s, p.mach]),
        line: { color: shot.colour, width: 2.5 },
        hovertemplate:
          '%{customdata[0]:.1f} s · Mach %{customdata[1]:.2f}<br>%{x:.1f} km · %{y:,.0f} m<extra>%{fullData.name}</extra>',
      },
      {
        type: 'scatter',
        mode: 'markers',
        name: `${shot.missile.name} time marks`,
        legendgroup: shot.missile.id,
        showlegend: false,
        x: ticks.map((p) => km(p.x_m)),
        y: ticks.map((p) => p.h_m),
        customdata: ticks.map((p) => p.t_s),
        marker: { color: shot.colour, size: 5 },
        hovertemplate: '%{customdata:.0f} s<extra>%{fullData.legendgroup}</extra>',
      },
      ...eventMarkers(
        shot,
        (p) => km(p.x_m),
        (p) => p.h_m,
      ),
      ...outcomeMarker(
        shot,
        (p) => km(p.x_m),
        (p) => p.h_m,
      ),
    ];
  });

  // The target's track over the longest flight, labelled at each time mark.
  const longest = shots.shots.map((s) => s.flyout.target).sort((a, b) => b.length - a.length)[0];
  if (longest && longest.length > 0) {
    const ticks = longest.filter(
      (p, i) => i > 0 && Math.round(p.t_s * 1000) % Math.round(step * 1000) === 0,
    );
    // Label only marks clear of each other (about 5% of the range shown) and of the × and ○
    // where flyouts end: a hit always ends on the target's track.
    const xs = data.flatMap((d) => ('x' in d && Array.isArray(d.x) ? (d.x as number[]) : []));
    const hs = data.flatMap((d) => ('y' in d && Array.isArray(d.y) ? (d.y as number[]) : []));
    const span = Math.max(...xs, ...longest.map((p) => km(p.x_m))) - Math.min(0, ...xs);
    const height = Math.max(1, Math.max(...hs) - Math.min(...hs));
    const ends = shots.shots.flatMap((s) => {
      const end = s.flyout.missile.at(-1);
      return end ? [end] : [];
    });
    let lastLabel = Number.NEGATIVE_INFINITY;
    const labels = ticks.map((p) => {
      const x = km(p.x_m);
      const nearEnd = ends.some(
        (e) => Math.abs(km(e.x_m) - x) < span * 0.04 && Math.abs(e.h_m - p.h_m) < height * 0.08,
      );
      if (nearEnd || Math.abs(x - lastLabel) < span * 0.05) return '';
      lastLabel = x;
      return `${Math.round(p.t_s)} s`;
    });
    data.push(
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Target',
        x: longest.map((p) => km(p.x_m)),
        y: longest.map((p) => p.h_m),
        line: { color: TARGET_COLOUR, width: 2, dash: 'dash' },
        hovertemplate: '%{x:.1f} km · %{y:,.0f} m<extra>Target</extra>',
      },
      {
        type: 'scatter',
        mode: 'text+markers',
        name: 'Target time marks',
        showlegend: false,
        x: ticks.map((p) => km(p.x_m)),
        y: ticks.map((p) => p.h_m),
        text: labels,
        // Below the track: missiles usually fly level or above it, so labels stay clear of them.
        textposition: 'bottom center',
        textfont: { color: TARGET_COLOUR, size: 10 },
        marker: { color: TARGET_COLOUR, size: 5 },
        hoverinfo: 'skip',
      },
    );
  }
  data.push({
    type: 'scatter',
    mode: 'markers',
    name: 'Launch',
    showlegend: false,
    x: [0],
    y: [shots.launch.altitude_m],
    marker: { color: '#e2e8f0', size: 11, symbol: 'triangle-right' },
    hovertemplate: `Launch · ${shots.aircraft.name}<extra></extra>`,
  });

  const base = layout('Ground range from launch (km)', 'Altitude (m)');
  return {
    data,
    layout: {
      ...base,
      xaxis: { ...base.xaxis, hoverformat: '.1f', zeroline: false },
      // Fit the paths rather than the ground, so a high-altitude shot isn't squashed flat. At true
      // scale a metre of height spans as many pixels as a metre of range (x is in km, y in m).
      yaxis: {
        ...base.yaxis,
        tickformat: ',d',
        // Grow upwards from the ground, so no height below it shows.
        ...(trueScale
          ? {
              scaleanchor: 'x' as const,
              scaleratio: 0.001,
              rangemode: 'tozero' as const,
              constraintoward: 'bottom' as const,
            }
          : {}),
      },
      hovermode: 'closest',
    },
  };
}

/** A plotted axis: the data range it shows and its length on screen. */
export interface AxisExtent {
  range: [number, number];
  length_px: number;
}

/**
 * How many times the side view stretches heights against ranges: pixels per metre up over
 * pixels per metre along. Range is in km and height in metres.
 */
export function heightStretch(x: AxisExtent, y: AxisExtent): number {
  const alongPerMetre = x.length_px / (Math.abs(x.range[1] - x.range[0]) * 1000);
  const upPerMetre = y.length_px / Math.abs(y.range[1] - y.range[0]);
  return upPerMetre / alongPerMetre;
}

/** Speed or Mach against time, with the target's for reference. */
export function speedChart(shots: Shots, opts: MissileChartOptions): Figure {
  const speed = SPEED_UNITS[opts.unit];
  const mach = opts.speedMode === 'mach';
  const value = (p: MissileSample) => (mach ? p.mach : speed.fromMs(p.speed_ms));
  const data: Data[] = shots.shots.flatMap((shot): Data[] => {
    const path = shot.flyout.missile;
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: shotLabel(shot),
        legendgroup: shot.missile.id,
        x: path.map((p) => p.t_s),
        y: path.map(value),
        customdata: path.map((p) => [p.mach, speed.fromMs(p.speed_ms)]),
        line: { color: shot.colour, width: 2.5 },
        hovertemplate: `Mach %{customdata[0]:.2f} · %{customdata[1]:.0f} ${speed.label}<extra>%{fullData.name}</extra>`,
      },
      ...eventMarkers(shot, (p) => p.t_s, value),
      ...outcomeMarker(shot, (p) => p.t_s, value),
    ];
  });
  const end = duration(shots);
  const targetAltitude = shots.launch.altitude_m + shots.target.altitudeDelta_m;
  const targetValue = mach
    ? shots.target.speed_ms / isa(targetAltitude).speedOfSound
    : speed.fromMs(shots.target.speed_ms);
  data.push({
    type: 'scatter',
    mode: 'lines',
    name: 'Target',
    x: [0, end],
    y: [targetValue, targetValue],
    line: { color: TARGET_COLOUR, width: 1.5, dash: 'dash' },
    hovertemplate: `${mach ? 'Mach %{y:.2f}' : `%{y:.0f} ${speed.label}`}<extra>Target</extra>`,
  });
  const base = layout('Time since launch (s)', mach ? 'Mach' : `True airspeed (${speed.label})`);
  return {
    data,
    layout: {
      ...base,
      hovermode: 'x unified',
      xaxis: { ...base.xaxis, hoverformat: '.1f' },
      yaxis: { ...base.yaxis, rangemode: 'tozero' },
    },
  };
}

/** Distance to the target against time; the slope is the closing speed. */
export function rangeChart(shots: Shots, opts: MissileChartOptions): Figure {
  const speed = SPEED_UNITS[opts.unit];
  const data: Data[] = shots.shots.flatMap((shot): Data[] => {
    const path = shot.flyout.missile;
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: shotLabel(shot),
        legendgroup: shot.missile.id,
        x: path.map((p) => p.t_s),
        y: path.map((p) => km(p.rangeToTarget_m)),
        customdata: path.map((p) => speed.fromMs(p.closing_ms)),
        line: { color: shot.colour, width: 2.5 },
        hovertemplate: `%{y:.2f} km · closing %{customdata:.0f} ${speed.label}<extra>%{fullData.name}</extra>`,
      },
      ...eventMarkers(
        shot,
        (p) => p.t_s,
        (p) => km(p.rangeToTarget_m),
      ),
      ...outcomeMarker(
        shot,
        (p) => p.t_s,
        (p) => km(p.rangeToTarget_m),
      ),
    ];
  });
  const base = layout('Time since launch (s)', 'Distance to target (km)');
  return {
    data,
    layout: {
      ...base,
      hovermode: 'x unified',
      xaxis: { ...base.xaxis, hoverformat: '.1f' },
      yaxis: { ...base.yaxis, rangemode: 'tozero' },
    },
  };
}

/**
 * G available (solid) and G pulled (dotted): the gap is the margin left to manoeuvre. G available
 * rests on an unverified reading of the game's fin settings, so it is labelled an estimate.
 */
export function gChart(shots: Shots): Figure {
  const data: Data[] = shots.shots.flatMap((shot): Data[] => {
    const path = shot.flyout.missile;
    const t = path.map((p) => p.t_s);
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: `${shotLabel(shot)} · available (est.)`,
        legendgroup: shot.missile.id,
        x: t,
        y: path.map((p) => p.gAvailable),
        line: { color: shot.colour, width: 2.5 },
        hovertemplate: '%{y:.1f} g available<extra>%{fullData.legendgroup}</extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `${shot.missile.name} · pulled`,
        legendgroup: shot.missile.id,
        x: t,
        y: path.map((p) => Math.abs(p.gPulled)),
        line: { color: shot.colour, width: 1.5, dash: 'dot' },
        hovertemplate: '%{y:.1f} g pulled<extra>%{fullData.legendgroup}</extra>',
      },
    ];
  });
  const base = layout('Time since launch (s)', 'Load factor (g)');
  return {
    data,
    layout: {
      ...base,
      hovermode: 'x unified',
      xaxis: { ...base.xaxis, hoverformat: '.1f' },
      yaxis: { ...base.yaxis, rangemode: 'tozero' },
    },
  };
}
