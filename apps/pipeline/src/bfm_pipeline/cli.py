"""Command-line entry point: `uv run bfm-pipeline --help` (or the `mise run data:*` tasks)."""

import json
from pathlib import Path
from typing import Annotated

import typer

from .blkx import get_path
from .config import (
    AIRCRAFT_DIR,
    CACHE_DIR,
    CONFIG_PATH,
    DATA_DIR,
    FLIGHTS_DIR,
    INDEX_PATH,
    MISSILES_DIR,
    SCRATCH_DIR,
    load_config,
)
from .datamine import Datamine
from .extract import Extraction, extract_all
from .fetch import Checkout, DatamineError, fetch, open_checkout
from .output import write_aircraft, write_index, write_missiles
from .report import write_extraction, write_roster
from .roster import build_roster
from .telemetry.analysis import analyse_run, load_run, summarise
from .telemetry.recorder import DEFAULT_URL, RunMetadata, TelemetryUnavailable, record
from .update import change_summary, newest_tag, pin_ref, remote_tags, snapshot

app = typer.Typer(no_args_is_help=True, help='War Thunder datamine pipeline for BFM Analysis.')

RefOption = Annotated[
    str | None, typer.Option(help='Datamine tag to use (default: source.ref in pipeline.toml).')
]
DatamineOption = Annotated[
    Path | None,
    typer.Option(help='Use an existing datamine checkout instead of fetching (offline, tests).'),
]


def _checkout(ref: str | None, datamine: Path | None) -> Checkout:
    config = load_config()
    try:
        if datamine is not None:
            return open_checkout(datamine)
        return fetch(config.source.repo, ref or config.source.ref, CACHE_DIR)
    except DatamineError as error:
        typer.secho(f'error: {error}', fg='red', err=True)
        raise typer.Exit(1) from error


@app.command('fetch')
def fetch_command(ref: RefOption = None) -> None:
    """Fetch (or reuse) the pinned datamine checkout and print its provenance."""
    checkout = _checkout(ref, None)
    typer.echo(checkout.provenance.model_dump_json(indent=2))
    typer.echo(f'checkout: {checkout.path}')


@app.command()
def roster(
    ref: RefOption = None,
    datamine: DatamineOption = None,
    out: Annotated[Path, typer.Option(help='Output folder.')] = DATA_DIR,
) -> None:
    """Build the aircraft roster and write roster.json and ROSTER.md."""
    checkout = _checkout(ref, datamine)
    result = build_roster(Datamine(checkout.path), load_config().roster, checkout.provenance)
    json_path, md_path = write_roster(result, out)
    units = sum(len(e.variants) for e in result.entries)
    typer.echo(
        f'{len(result.entries)} aircraft ({units} units, {len(result.excluded)} excluded) '
        f'from War Thunder {checkout.provenance.game_version}'
    )
    typer.echo(f'wrote {json_path} and {md_path}')


@app.command()
def extract(
    ref: RefOption = None,
    datamine: DatamineOption = None,
    out: Annotated[Path, typer.Option(help='Folder for the EXTRACTION.md report.')] = DATA_DIR,
    scratch: Annotated[Path, typer.Option(help='Folder for extraction.json.')] = SCRATCH_DIR,
    aircraft: Annotated[Path, typer.Option(help='Folder for the aircraft files.')] = AIRCRAFT_DIR,
    missiles: Annotated[Path, typer.Option(help='Folder for the missile files.')] = MISSILES_DIR,
    index: Annotated[Path, typer.Option(help='Path of the aircraft index.')] = INDEX_PATH,
) -> None:
    """Extract every roster aircraft and the missiles they carry: EXTRACTION.md, the
    dashboard's aircraft and missile files, and the aircraft index."""
    checkout = _checkout(ref, datamine)
    dm = Datamine(checkout.path)
    config = load_config()
    result = extract_all(dm, build_roster(dm, config.roster, checkout.provenance))
    report = write_extraction(result, out, scratch)
    validated = set(config.validation.validated)
    files = write_aircraft(result, aircraft, validated)
    write_index(result, index, validated)
    missile_files = write_missiles(result, missiles)
    _report_extraction(result)
    typer.echo(
        f'wrote {report}, {scratch / "extraction.json"}, {len(files)} files in {aircraft}, '
        f'{index} and {len(missile_files)} files in {missiles}'
    )
    if result.failures or result.missile_failures:
        raise typer.Exit(1)


def _report_extraction(result: Extraction) -> None:
    typer.echo(
        f'{len(result.aircraft)} aircraft extracted, {len(result.failures)} failed; '
        f'{len(result.missiles)} missiles, {len(result.missile_failures)} failed'
    )
    for failure in result.failures:
        typer.secho(f'  {failure.entry_id}: {failure.error}', fg='red', err=True)
    for failure in result.missile_failures:
        typer.secho(f'  {failure.id}: {failure.error}', fg='red', err=True)


@app.command()
def update(
    ref: Annotated[
        str | None, typer.Option(help='Datamine tag to move to (default: the newest).')
    ] = None,
    summary: Annotated[
        Path | None, typer.Option(help='Also write the change summary (Markdown) here.')
    ] = None,
) -> None:
    """Move the data to a datamine tag: rebuild the roster, aircraft, index and missile files,
    pin the tag in pipeline.toml and print what changed. Writes nothing if extraction fails."""
    config = load_config()
    try:
        target = ref or newest_tag(remote_tags(config.source.repo))
    except DatamineError as error:
        typer.secho(f'error: {error}', fg='red', err=True)
        raise typer.Exit(1) from error
    checkout = _checkout(target, None)
    dm = Datamine(checkout.path)
    roster_result = build_roster(dm, config.roster, checkout.provenance)
    result = extract_all(dm, roster_result)
    _report_extraction(result)
    if result.failures or result.missile_failures:
        typer.secho(f'nothing written: {target} needs pipeline changes', fg='red', err=True)
        raise typer.Exit(1)
    before = {'aircraft': snapshot(AIRCRAFT_DIR), 'missiles': snapshot(MISSILES_DIR)}
    validated = set(config.validation.validated)
    write_roster(roster_result, DATA_DIR)
    write_extraction(result, DATA_DIR, SCRATCH_DIR)
    write_aircraft(result, AIRCRAFT_DIR, validated)
    write_index(result, INDEX_PATH, validated)
    write_missiles(result, MISSILES_DIR)
    pin_ref(CONFIG_PATH, target)
    after = {'aircraft': snapshot(AIRCRAFT_DIR), 'missiles': snapshot(MISSILES_DIR)}
    text = change_summary(config.source.ref, target, before, after)
    typer.echo(text)
    if summary is not None:
        summary.write_text(text, encoding='utf-8')


@app.command()
def inspect(
    unit_id: Annotated[str, typer.Argument(help='Datamine unit id, e.g. f_16c_block_50.')],
    path: Annotated[str, typer.Option(help='Dotted path inside the file, e.g. Mass.')] = '',
    fm: Annotated[bool, typer.Option('--fm/--unit', help='Flight-model or unit file.')] = True,
    ref: RefOption = None,
    datamine: DatamineOption = None,
) -> None:
    """Print part of a unit's flight-model (default) or unit file."""
    dm = Datamine(_checkout(ref, datamine).path)
    if not dm.has_unit(unit_id):
        typer.secho(f'error: no unit {unit_id!r}', fg='red', err=True)
        raise typer.Exit(1)
    data = dm.fm(unit_id) if fm else dm.unit(unit_id)
    try:
        typer.echo(json.dumps(get_path(data, path), indent=2, ensure_ascii=False))
    except KeyError as error:
        typer.secho(f'error: {error.args[0]}', fg='red', err=True)
        raise typer.Exit(1) from error


CARDS = ('A', 'B', 'C', 'D', 'E')
TELEMETRY_HINT = """Nothing is answering on that address. Check:
  - War Thunder is running on this machine and you have spawned into a flight;
  - `curl http://127.0.0.1:8111/state` answers from this same terminal;
  - on WSL with the game on Windows, localhost points at WSL, not Windows: enable mirrored
    networking or run the recorder from Windows (see validation/protocol.md, Troubleshooting)."""


@app.command('record')
def record_command(
    aircraft: Annotated[str, typer.Option(help='Datamine unit id of the aircraft you fly.')],
    card: Annotated[str, typer.Option(help='Test card: A, B, C, D or E.')],
    run: Annotated[int, typer.Option(help='Run number (fly each card three times).')],
    duration: Annotated[float | None, typer.Option(help='Seconds; default until Ctrl+C.')] = None,
    start_fuel_kg: Annotated[float | None, typer.Option(help='Fuel at the start.')] = None,
    loadout: Annotated[str, typer.Option()] = 'clean',
    map_name: Annotated[str | None, typer.Option('--map')] = None,
    notes: Annotated[str, typer.Option()] = '',
    game_version: Annotated[str | None, typer.Option(help='Default: pinned datamine ref.')] = None,
    url: Annotated[str, typer.Option()] = DEFAULT_URL,
    out: Annotated[Path, typer.Option(help='Root folder for flight logs.')] = FLIGHTS_DIR,
) -> None:
    """Record an in-game test flight from War Thunder's telemetry (127.0.0.1:8111)."""
    if card.upper() not in CARDS:
        raise typer.BadParameter(f'card must be one of {", ".join(CARDS)}')
    meta = RunMetadata(
        aircraft=aircraft,
        card=card.upper(),
        run=run,
        game_version=game_version or load_config().source.ref,
        loadout=loadout,
        start_fuel_kg=start_fuel_kg,
        map=map_name,
        notes=notes,
        url=url,
    )
    typer.echo('Recording. Fly the card, then press Ctrl+C (or wait for --duration).')
    try:
        path, samples = record(meta, out, duration_s=duration)
    except (TelemetryUnavailable, FileExistsError) as error:
        typer.secho(f'error: {error}', fg='red', err=True)
        if isinstance(error, TelemetryUnavailable) and 'refused' in str(error).lower():
            typer.echo(TELEMETRY_HINT, err=True)
        raise typer.Exit(1) from error
    typer.echo(f'wrote {samples} samples to {path}')


@app.command()
def analyse(
    logs: Annotated[list[Path], typer.Argument(help='Flight logs (*.jsonl.gz) for one card.')],
) -> None:
    """Analyse recorded flights: steady segments, peak pull, Ps, with spread across runs."""
    peaks: dict[tuple[str, int], list[float]] = {}
    missing = [log for log in logs if not log.is_file()]
    if missing:
        for log in missing:
            typer.secho(
                f'error: no flight log at {log} (did the recording start?)', fg='red', err=True
            )
        raise typer.Exit(1)
    for log in logs:
        try:
            run = load_run(log)
        except FileNotFoundError as error:
            typer.secho(f'error: {log} has no matching .meta.json ({error})', fg='red', err=True)
            raise typer.Exit(1) from error
        result = analyse_run(run)
        summary_path = log.with_name(log.name.removesuffix('.jsonl.gz') + '.summary.json')
        summary_path.write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8', newline='\n')
        peak = result['peak_pull']
        typer.echo(
            f'{log.name}: {result["samples"]} samples at {result["effective_hz"]} Hz '
            f'({result["duplicates"]} repeats), {len(result["steady_segments"])} steady segments, '
            f'peak {peak["ny"]:.1f} g at {peak["ias_kmh"]:.0f} km/h IAS'
        )
        if result['effective_hz'] < 5:
            typer.secho(
                f'  warning: only {result["effective_hz"]} Hz; aim for 10–20 Hz '
                '(use --url http://127.0.0.1:8111, not localhost, on Windows)',
                fg='yellow',
            )
        if not result['has_heading']:
            typer.secho(
                '  warning: no heading in the log; turn rates fall back to g·√(n² − 1)/V',
                fg='yellow',
            )
        if result['fuel_capacity_kg'] is not None:
            typer.echo(f'  full-tank fuel in game (Mfuel0): {result["fuel_capacity_kg"]:,.0f} kg')
        if fit := result['sustained']:
            note = '' if fit['r2'] >= 0.8 else ' (poor fit: the pull wandered too much)'
            if fit['sustained_ny'] is None:
                typer.secho(f'  sustained: no Ps = 0 crossing (r² {fit["r2"]:.2f})', fg='yellow')
            else:
                typer.echo(
                    f'  sustained {fit["sustained_ny"]:.2f} g at {fit["ias_kmh"]:.0f} km/h IAS, '
                    f'{fit["turn_rate_degs"]:.1f}°/s (r² {fit["r2"]:.2f}){note}'
                )
        if result['bleed']:
            typer.echo(f'  {len(result["bleed"])} bleed points (Ps under load)')
        # Repeats of one condition share a card and run hundreds (D-701, D-702 = 700 km/h).
        peaks.setdefault((run.meta.card, run.meta.run // 100), []).append(peak['ny'])
    for (card, hundreds), values in peaks.items():
        if len(values) > 1:
            stats = summarise(values)
            label = f'{card}-{hundreds}xx' if hundreds else card
            typer.echo(
                f'peak G, {label} over {len(values)} runs: '
                f'{stats["mean"]:.2f} ± {stats["spread"]:.2f}'
            )
