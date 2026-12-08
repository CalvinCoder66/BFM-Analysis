# BFM-Analysis

An interactive dashboard that turns War Thunder flight data into practical Basic Fighter Manoeuvres (BFM) decisions after the merge. It applies Energy-Manoeuvrability theory to compare two aircraft in 1-circle (radius) and 2-circle (rate) fights, and flies each side's missiles at a reference target. It covers every Realistic Battles aircraft from BR 12.0 up, on data extracted from the game files.

Set up both sides of the merge:

- Aircraft (searchable, grouped by BR) and merge speed
- Altitude and turn duration
- Fuel and loadout: the game's quick picks, or a per-pylon-slot editor that enforces the game's rules
- Turn plane, from a flat turn to a vertical loop, with gravity
- Pilot style: yank to the Realistic Battles instructor's G limit, or fly smooth at a chosen G

Then read the result in five views: Summary (who wins each fight, E-M diagram), 1-circle, 2-circle, Energy and Missiles.

New to the jargon? See the [glossary](docs/GLOSSARY.md).

## Justification for development

1. As far as I'm aware, no such tooling exists. Dogfighting is a nerd's game, with physics and matchups being an integral part of understanding required to win. Being a nerd that plays War Thunder, I'd like to know more about the various matchups in different scenarios.
2. The charts that are used to represent data such as sustained turn rates and radius at various airspeeds are extremely difficult to understand for the average person. Not only this, but the data isn't all that useful in isolation. So this dashboard gives an analysis of 1-circle and 2-circle performance, and how much of a gap a pilot would have against their opponent if they were to choose a 1-circle or 2-circle fight.

## Running locally

### Prerequisites

- [mise](https://mise.jdx.dev/getting-started.html): installs the right tool versions (Bun 1.3, Node 24, Python 3.14, uv) and runs every project task.
- Git.

### First run

```bash
git clone https://github.com/CalvinCoder66/BFM-Analysis.git
cd BFM-Analysis
mise trust          # allow this repo's .mise.toml
mise install        # install Bun, Node, Python and uv at the pinned versions
mise run setup      # install dependencies and the pre-commit hook
mise run dev        # start the dashboard at http://localhost:5173
```

The dev server hot-reloads as you edit files in `apps/frontend/src` or `data/`. The generated data is committed, so the dashboard runs without the pipeline.

### Everyday commands

| Command | What it does |
| --- | --- |
| `mise run dev` | Start the Vite dev server |
| `mise run build` | Production build into `apps/frontend/dist` |
| `mise run test` | Unit and component tests (Vitest) and pipeline tests (pytest) |
| `mise run test:e2e` | Browser tests (Playwright) against a production build |
| `mise run check` | Lint, format check and type check, as CI runs them |
| `mise run format` | Auto-format and fix lint issues |
| `mise run data:update` | Move the data to the newest War Thunder datamine tag and print what changed |
| `mise run data:extract` | Rebuild every aircraft and missile file from the pinned datamine tag |
| `mise run data:record` / `data:analyse` | Record an in-game test flight and analyse it ([protocol](apps/pipeline/validation/protocol.md)) |

Before the first `mise run test:e2e`, install the test browser once:

```bash
cd apps/e2e && bunx playwright install chromium
```

Run `mise tasks` to list every task. The first data command downloads a sparse copy of the datamine (about 250 MB) into `.cache/`.

## Architecture

```
┌──────────────── Data pipeline (Python, run on demand and weekly in CI) ─────────────────┐
│  War Thunder datamine ──▶ roster ──▶ extract ──▶ data/aircraft, data/missiles (JSON)    │
│                                                   data/missile-model.json (fitted)      │
└──────────────────────────────────────────┬──────────────────────────────────────────────┘
                                           │  versioned JSON, committed to the repo
┌──────────────────────────── Browser (static site) ───────────▼──────────────────────────┐
│  data/ (zod validation) ──▶ physics/ (pure TS maths)                                     │
│                                  │                                                       │
│  scenario/ (sidebar) ──▶ comparison/matchup.ts ──▶ focus/ (hotbar + views) ──▶ charts/   │
│                                  └──────────────▶ missiles/ (flyouts)                    │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

There is no server: the pipeline writes JSON into the repository, and the browser calculates everything from it.

### Frontend

| Layer | Tech |
| --- | --- |
| UI | React 19, TypeScript, Tailwind CSS 4, built with Vite |
| Charts | Plotly.js (basic bundle) and a hand-drawn 3D SVG (orthographic, drag to orbit) for the turn circles |
| Data | One JSON file per aircraft in `data/aircraft/` and per air-to-air missile in `data/missiles/`, validated with zod when the app loads |
| Tests | Vitest + Testing Library for units and components; Playwright for end-to-end |

How the code in `apps/frontend/src` is organised:

- **`physics/`**: pure TypeScript with no React. It covers the standard atmosphere, table interpolation, the turn-performance model (G limits, turn rate and radius, Ps), the turn from the merge and missile flyouts. Everything is in SI units and covered by unit tests with hand-checked values.
- **`data/`**: loads and validates every aircraft and missile file, and applies the game's pylon rules to custom loadouts. Adding an aircraft means adding one file.
- **`features/scenario/`**: the sidebar controls.
- **`features/comparison/`**: turns a scenario into a matchup. It works out each side's performance at full pull and as flown, decides who wins each fight, and defines the stats shown.
- **`features/focus/`**: the hotbar and its views. Each view shows only its own charts and key stats, with the rest behind "show more".
- **`features/charts/`** and **`features/missiles/`**: pure functions that build the Plotly figures and turn-circle geometry, and the thin components that draw them.

### Data pipeline

`apps/pipeline` is a Python 3.14 project (uv, Pydantic, Typer; pytest, ruff and ty in CI). It reads the community [War-Thunder-Datamine](https://github.com/gszabi99/War-Thunder-Datamine) at a pinned game-version tag, picks every fixed-wing aircraft from BR 12.0 up with a unique flight model, and writes one file per aircraft and per missile, in a folder per nation (`data/aircraft/usa/f-16c-block-50.json`, `data/missiles/ussr/su_r_73.json`). A weekly GitHub Action opens a pull request when Gaijin ships a patch. In-game test flights, recorded through the game's telemetry, check the extracted numbers.

How it works and where each field comes from: [docs/PIPELINE.md](docs/PIPELINE.md). The missile model: [docs/MISSILES.md](docs/MISSILES.md).

### Tooling

mise (tool versions and tasks), Bun workspaces, Biome (lint and format), GitHub Actions (CI and the weekly data update).

## Docs

- [docs/PROJECT-PLAN.md](docs/PROJECT-PLAN.md): the goal, what was built and what's next.
- [docs/PIPELINE.md](docs/PIPELINE.md) and [docs/MISSILES.md](docs/MISSILES.md): how the data is made.
- [docs/FINDINGS.md](docs/FINDINGS.md): what in-game test flights showed about the datamine.
- [docs/GLOSSARY.md](docs/GLOSSARY.md): every term used in the project.
- AI agent guidance (Amp, Claude Code, Copilot, Cursor, Codex) is generated from `.rulesync/` by [rulesync](https://github.com/dyoshikawa/rulesync). Edit `.rulesync/rules/overview.md`, then run `mise run rules:sync`. CI fails if the generated files are out of date.

## Credits

- Flight-model data from War Thunder © Gaijin Entertainment, extracted by [gszabi99/War-Thunder-Datamine](https://github.com/gszabi99/War-Thunder-Datamine). Not affiliated with Gaijin. The dashboard shows the same line in its footer.
