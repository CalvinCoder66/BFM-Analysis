# Project plan

The MVP is complete: the dashboard compares any two War Thunder top-tier jets on real datamine
data, and flies their missiles. What remains is checking more of that data against the game.

## Goal

Turn raw War Thunder flight data into practical Basic Fighter Manoeuvres (BFM) decisions after
the merge. Energy-Manoeuvrability theory and turn performance in 1-circle (radius) and 2-circle
(rate) fights become slider-driven comparisons of two aircraft, so a player can see which fight
to take and by how much it wins.

Two choices shaped the build:

- **UI first.** The layout and interactions were built against mock data before any pipeline, so
  the way the data is shown could be settled cheaply.
- **No real-time aerodynamics solver.** The physics is an algebraic point-performance model fed by
  tables (CLmax, CD0, k and thrust against Mach and altitude), plus a simple time simulation of the
  turn from the merge and of missile flyouts.

## What was built

| Phase | Delivered |
| --- | --- |
| 1. Foundation | React, Tailwind and Plotly dashboard; mock aircraft JSON with E-M curves |
| 2. Interactive controls | Altitude, merge speed, fuel and loadout sliders; the TypeScript physics layer that shifts the curves |
| 3. 1-circle vs 2-circle | Verdicts per fight, the turn timeline, 3D turn circles, the turn plane (flat to vertical, with gravity), the RB instructor's G limit and pilot style (yank or smooth) |
| 4. Real data | The datamine pipeline ([PIPELINE.md](PIPELINE.md)): every aircraft from BR 12.0 up, loadouts with the game's pylon rules, a weekly update job; in-game flight tests ([FINDINGS.md](FINDINGS.md)); the dark HUD styling |
| Missiles | Missile data from the datamine and a flyout model fitted to the game's launch tables, shown in the Missiles view ([MISSILES.md](MISSILES.md)) |

The dashboard today:

- **Scenario sidebar:** altitude, merge speed (IAS) and turn duration, then per side the aircraft
  (searchable, grouped by BR), own merge speed, fuel, loadout (quick picks or a per-slot editor
  that enforces the game's rules), pilot style and turn plane.
- **Hotbar of focus views:** Summary (who wins each fight, E-M diagram), 1-circle, 2-circle,
  Energy and Missiles. Each view shows its own charts and a few key stats, with the rest behind
  "show more".
- **Data badges:** each aircraft shows whether its data has been checked against test flights.

## What's next

- **Fly more aircraft.** Only the Typhoon FGR.4 is validated. The Gripen C confirmed the G and
  thrust rules but makes 22% more lift than the model, so lift for other aircraft is uncertain by
  about ±20%. The F/A-18F is the next flight; the ranked list is in
  [FINDINGS.md](FINDINGS.md#next-flights-to-do).
- **Store drag.** A loaded acceleration run (card A) settles how the game reads `dragCx`.
- **Missile test shots.** Timed in-game shots, and the lift limit against a turning target.
- **Model gaps.** Thrust vectoring, the afterburner's thrust loss at high angle of attack, and the
  thrust component in lift-limited turns are left out of the physics.

An API server is not planned. A feature that needs one (comparing patches, saved scenarios,
community corrections) would add a small FastAPI service; until then static JSON is simpler and
free to host.
