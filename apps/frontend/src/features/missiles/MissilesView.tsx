import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isa } from '../../physics/atmosphere';
import { formatDistance, formatSpeed, type SpeedUnit } from '../../shared/format';
import { Segmented } from '../../shared/ui/Segmented';
import { Slider } from '../../shared/ui/Slider';
import { PlotlyChart } from '../charts/PlotlyChart';
import { SIDE_COLOURS } from '../charts/series';
import {
  gChart,
  heightStretch,
  type MissileChartId,
  rangeChart,
  type SpeedMode,
  shotLabel,
  sideViewChart,
  speedChart,
} from './charts';
import {
  type Aspect,
  beyondLock,
  MISS_REASONS,
  type MissileSet,
  type MissileSetup,
  type Shot,
  type Shots,
  shotMaxRange,
  tableCheck,
} from './shots';

const CHARTS: Record<MissileChartId, { label: string; help: string }> = {
  side: {
    label: 'Side view',
    help: 'Altitude against ground range from the launch point. Each missile flies from the launch triangle towards the target (grey dashed). Dots mark every few seconds on every path, labelled on the target, so points with the same time line up. ◆ motor burnout, ▼ end of the loft, ★ an active radar seeker takes over; × a hit, ○ where a miss gives up. An infrared missile launched beyond its seeker\u2019s lock range flies unguided, with no lift, as in the game. Heights are stretched to fill the chart (the factor shows beside the scale buttons); pick True scale to see the climb as flown, and go full screen to see it large. Hover for time and Mach.',
  },
  speed: {
    label: 'Speed',
    help: 'Missile speed after launch, as Mach or true airspeed; the grey dashed line is the target. Speed climbs while the motor burns (◆ burnout), then drag and climbing bleed it. The speed left at the hit (×) is the energy it has to manoeuvre at the end.',
  },
  range: {
    label: 'Distance to target',
    help: 'Straight-line distance from missile to target. It reaches zero at a hit (×); the slope is the closing speed, shown on hover. A curve that flattens and turns up is a missile that can no longer catch the target (○).',
  },
  g: {
    label: 'G margin',
    help: 'Solid: the most G the missile can pull at that moment (its lift limit, capped by the autopilot). Dotted: the G it is pulling to steer. Where the two meet the missile has no margin left to follow a manoeuvring target. G available is an estimate: it rests on a reading of the game\u2019s fin settings not yet checked in game.',
  },
};
const CHART_IDS = Object.keys(CHARTS) as MissileChartId[];

const BUTTON =
  'rounded border border-slate-700 px-2 py-1 text-xs text-slate-400 hover:bg-slate-800';

type HeightScale = 'stretched' | 'true';

/** Plotly's laid-out axes, read after each draw to show how much the side view stretches heights. */
interface DrawnAxis {
  range: [number, number];
  _length: number;
}
type DrawnChart = HTMLDivElement & { _fullLayout?: { xaxis?: DrawnAxis; yaxis?: DrawnAxis } };

const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
const mach = (v: number) => `M${v.toFixed(2)}`;

function ShotControls({
  shots,
  setup,
  unit,
  onChange,
}: {
  shots: Shots;
  setup: MissileSetup;
  unit: SpeedUnit;
  onChange: (setup: MissileSetup) => void;
}) {
  const set = <K extends keyof MissileSetup>(key: K, value: MissileSetup[K]) =>
    onChange({ ...setup, [key]: value });
  const launchMach = shots.launch.speed_ms / isa(shots.launch.altitude_m).speedOfSound;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Segmented
          legend="Launch from"
          showLegend
          value={setup.side}
          options={[
            { value: 'attacker', label: 'Attacker' },
            { value: 'defender', label: 'Defender' },
          ]}
          onChange={(side) => set('side', side)}
        />
        <Segmented<MissileSet>
          legend="Missiles"
          showLegend
          value={setup.set}
          options={[
            { value: 'loadout', label: 'On the load' },
            { value: 'all', label: 'All it carries' },
          ]}
          onChange={(value) => set('set', value)}
        />
      </div>
      <p className="text-xs text-slate-400">
        <span style={{ color: SIDE_COLOURS[setup.side] }}>{shots.aircraft.name}</span> launches at{' '}
        {shots.launch.altitude_m.toLocaleString('en-GB')} m,{' '}
        {formatSpeed(shots.launch.speed_ms, unit)} true ({mach(launchMach)})
      </p>
      <Slider
        label="Target range"
        value={setup.range_m}
        min={1_000}
        max={100_000}
        step={500}
        display={km(setup.range_m)}
        onChange={(v) => set('range_m', v)}
      />
      {beyondLock(shots).map(({ lockRange_m, names }) => (
        <p key={lockRange_m} className="text-[11px] text-amber-300/90">
          Beyond the {km(lockRange_m)} seeker lock range of {names.join(', ')}: launched unguided.
        </p>
      ))}
      <Slider
        label="Target speed"
        value={setup.targetMach}
        min={0.3}
        max={2}
        step={0.05}
        display={`${mach(setup.targetMach)} · ${formatSpeed(shots.target.speed_ms, unit)}`}
        onChange={(v) => set('targetMach', v)}
      />
      <Slider
        label="Target height"
        value={setup.altitudeDelta_m}
        min={-6_000}
        max={6_000}
        step={250}
        display={`${setup.altitudeDelta_m > 0 ? '+' : setup.altitudeDelta_m < 0 ? '−' : '±'}${formatDistance(Math.abs(setup.altitudeDelta_m))}`}
        onChange={(v) => set('altitudeDelta_m', v)}
      />
      <Segmented<Aspect>
        legend="Target aspect"
        showLegend
        value={setup.aspect}
        options={[
          { value: 'head-on', label: 'Head-on' },
          { value: 'going-away', label: 'Going away' },
        ]}
        onChange={(value) => set('aspect', value)}
      />
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-t border-slate-800/70 py-1">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-right font-mono text-slate-200">{value}</dd>
    </div>
  );
}

/** Figures for one missile beyond the headline, computed only when shown. */
function ShotDetails({ shot, shots, unit }: { shot: Shot; shots: Shots; unit: SpeedUnit }) {
  const { missile, flyout } = shot;
  // Each runs about 60 flyouts, so only when shown and only when the shot changes.
  const rmax = useMemo(() => shotMaxRange(shots, missile), [shots, missile]);
  const check = useMemo(() => tableCheck(missile, shots), [shots, missile]);
  const path = flyout.missile;
  const top = path.reduce<(typeof path)[number] | undefined>(
    (best, p) => (best && best.mach >= p.mach ? best : p),
    undefined,
  );
  const apex = Math.max(...path.map((p) => p.h_m));
  const burnout = flyout.events.find((e) => e.kind === 'burnout');
  const end = path.at(-1);
  const seeker = { ir: 'Infrared', sarh: 'Semi-active radar', arh: 'Active radar' }[
    missile.guidance.seeker
  ];
  return (
    <dl className="mt-2 text-xs">
      <Row
        label="Max range here"
        value={rmax ? `${km(rmax.range_m)} · ${rmax.time_s.toFixed(1)} s` : 'none'}
      />
      {rmax && (
        <Row
          label="This shot"
          value={`${Math.round((shots.target.range_m / rmax.range_m) * 100)}% of max range`}
        />
      )}
      {check && (
        <>
          <Row
            label={`Game table, ${check.game.altitude_m / 1000} km ${mach(check.game.launchMach)}`}
            value={`${km(check.game.range_m)} · ${check.game.time_s.toFixed(1)} s`}
          />
          <Row
            label="Our model, same shot"
            value={
              check.ours ? `${km(check.ours.range_m)} · ${check.ours.time_s.toFixed(1)} s` : 'none'
            }
          />
        </>
      )}
      {top && <Row label="Top speed" value={`${mach(top.mach)} at ${top.t_s.toFixed(1)} s`} />}
      {burnout && <Row label="Motor burns out" value={`${burnout.t_s.toFixed(1)} s`} />}
      <Row label="Highest point" value={formatDistance(apex)} />
      {end && (
        <Row label="G available at the end (est.)" value={`${end.gAvailable.toFixed(1)} g`} />
      )}
      {flyout.outcome.kind === 'miss' && (
        <Row label="Closest approach" value={formatDistance(flyout.outcome.closest_m)} />
      )}
      <Row label="Seeker" value={seeker} />
      {missile.guidance.lockRange_m !== undefined && (
        <Row label="Seeker lock range" value={km(missile.guidance.lockRange_m)} />
      )}
      <Row label="Launch mass" value={`${missile.mass_kg.toFixed(0)} kg`} />
      <Row label="Speed limit" value={formatSpeed(missile.maxSpeed_ms, unit)} />
      <Row label="Self-destructs after" value={`${missile.timeLife_s} s`} />
    </dl>
  );
}

function ShotCard({
  shot,
  shots,
  unit,
  more,
}: {
  shot: Shot;
  shots: Shots;
  unit: SpeedUnit;
  more: boolean;
}) {
  const { outcome } = shot.flyout;
  return (
    <li className="rounded border border-slate-800 bg-slate-950/40 px-3 py-2">
      <p className="flex items-baseline justify-between gap-2">
        <span className="whitespace-nowrap font-semibold" style={{ color: shot.colour }}>
          {shotLabel(shot)}
        </span>
        <span
          className={`text-xs ${outcome.kind === 'hit' ? 'text-emerald-300' : 'text-amber-300'}`}
        >
          {outcome.kind === 'hit' ? 'Hit' : `Miss: ${MISS_REASONS[outcome.reason]}`}
        </span>
      </p>
      <dl className="text-xs">
        <Row
          label="Time to impact"
          value={outcome.kind === 'hit' ? `${outcome.time_s.toFixed(1)} s` : '—'}
        />
        <Row
          label="Impact speed"
          value={
            outcome.kind === 'hit'
              ? `${formatSpeed(outcome.speed_ms, unit)} · ${mach(outcome.mach)}`
              : '—'
          }
        />
      </dl>
      {more && <ShotDetails shot={shot} shots={shots} unit={unit} />}
    </li>
  );
}

/** The Missiles focus view: each carried missile's flyout against a reference target. */
export function MissilesView({
  shots,
  setup,
  unit,
  onSetupChange,
}: {
  shots: Shots;
  setup: MissileSetup;
  unit: SpeedUnit;
  onSetupChange: (setup: MissileSetup) => void;
}) {
  const [chartId, setChartId] = useState<MissileChartId>('side');
  const [speedMode, setSpeedMode] = useState<SpeedMode>('mach');
  const [more, setMore] = useState(false);
  const [heightScale, setHeightScale] = useState<HeightScale>('stretched');
  const [stretch, setStretch] = useState<number | null>(null);
  const chart = CHARTS[chartId];
  const figure = useMemo(() => {
    const opts = { unit, speedMode };
    if (chartId === 'speed') return speedChart(shots, opts);
    if (chartId === 'range') return rangeChart(shots, opts);
    if (chartId === 'g') return gChart(shots);
    return sideViewChart(shots, { trueScale: heightScale === 'true' });
  }, [chartId, shots, unit, speedMode, heightScale]);

  // After each draw (zoom and resize included), how many times heights are stretched.
  const measure = useCallback((el: HTMLDivElement) => {
    const { xaxis, yaxis } = (el as DrawnChart)._fullLayout ?? {};
    setStretch(
      xaxis && yaxis
        ? heightStretch(
            { range: xaxis.range, length_px: xaxis._length },
            { range: yaxis.range, length_px: yaxis._length },
          )
        : null,
    );
  }, []);

  // Full screen holds just the chart, so the loft can be judged large.
  const section = useRef<HTMLElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === section.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);

  return (
    <div
      id="focus-panel"
      role="tabpanel"
      aria-labelledby="focus-tab-missiles"
      className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_380px]"
    >
      <section
        ref={section}
        className={`hud-panel flex min-w-0 flex-col ${fullscreen ? 'h-full bg-slate-950' : ''}`}
        aria-label="Chart"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-800 px-3 py-2">
          <div className="w-fit">
            <Segmented
              legend="Chart"
              value={chartId}
              options={CHART_IDS.map((id) => ({ value: id, label: CHARTS[id].label }))}
              onChange={setChartId}
            />
          </div>
          {chartId === 'speed' && (
            <div className="w-fit">
              <Segmented<SpeedMode>
                legend="Speed as"
                value={speedMode}
                options={[
                  { value: 'mach', label: 'Mach' },
                  { value: 'speed', label: 'Airspeed' },
                ]}
                onChange={setSpeedMode}
              />
            </div>
          )}
          {chartId === 'side' && (
            <div className="flex items-center gap-2">
              <Segmented<HeightScale>
                legend="Height scale"
                value={heightScale}
                options={[
                  { value: 'stretched', label: 'Stretched' },
                  { value: 'true', label: 'True scale' },
                ]}
                onChange={setHeightScale}
              />
              {heightScale === 'stretched' && stretch !== null && (
                <span className="whitespace-nowrap font-mono text-xs text-slate-400">
                  heights ×{stretch >= 10 ? Math.round(stretch) : stretch.toFixed(1)}
                </span>
              )}
            </div>
          )}
          <div className="ml-auto flex items-center gap-3">
            {document.fullscreenEnabled && (
              <button
                type="button"
                onClick={() =>
                  (fullscreen
                    ? document.exitFullscreen()
                    : section.current?.requestFullscreen()
                  )?.catch(() => {})
                }
                className={BUTTON}
              >
                {fullscreen ? 'Exit full screen' : 'Full screen'}
              </button>
            )}
            <details className="group text-xs text-slate-400">
              <summary className="cursor-pointer select-none list-none hover:text-slate-200">
                ⓘ How to read
              </summary>
              <p className="absolute right-3 z-10 mt-2 max-w-md rounded border border-slate-700 bg-slate-900 p-3 leading-relaxed text-slate-300 shadow-xl">
                {chart.help}
              </p>
            </details>
          </div>
        </div>
        <div className={`${fullscreen ? 'flex-1' : 'h-[min(68vh,900px)]'} min-h-[360px] p-2`}>
          {shots.shots.length > 0 ? (
            <PlotlyChart
              figure={figure}
              label={`${chart.label} chart`}
              onRender={chartId === 'side' ? measure : undefined}
            />
          ) : (
            <p className="grid h-full place-items-center text-sm text-slate-400">
              {shots.aircraft.name} carries no air-to-air missiles on this load. Pick another
              loadout, or show all it can carry.
            </p>
          )}
        </div>
      </section>
      <aside className="hud-panel space-y-3 p-3" aria-label="Missiles stats">
        <p className="text-sm leading-relaxed text-slate-300">
          What each missile does after launch, against a target flying straight and level.
        </p>
        <p className="text-xs text-slate-500">
          Flyouts use a drag curve fitted to the game&rsquo;s launch tables (time of flight within
          about 2%); not yet checked against in-game shots.
        </p>
        <ShotControls shots={shots} setup={setup} unit={unit} onChange={onSetupChange} />
        {shots.shots.length > 0 && (
          <>
            <ul className="space-y-2">
              {shots.shots.map((shot) => (
                <ShotCard key={shot.missile.id} shot={shot} shots={shots} unit={unit} more={more} />
              ))}
            </ul>
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore((v) => !v)}
              className="text-xs text-emerald-300/80 hover:text-emerald-200"
            >
              {more ? 'Hide more stats' : 'Show more stats'}
            </button>
          </>
        )}
      </aside>
    </div>
  );
}
