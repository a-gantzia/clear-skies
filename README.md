# Clear Skies 🔭

**Live app: https://a-gantzia.github.io/clear-skies/**

Tell it where you are and what you're looking with: your eyes, binoculars or a small telescope. It works out what's up tonight and the best order to see it in, 15 minutes at a time, with the Moon and the cloud forecast factored in.

Everything is computed in your browser. The only network call is the cloud forecast.

## The problem

You have two hours. Some targets are about to set in the west; others are still rising in the east; the Moon is washing out the galaxies near it. "Look at whatever's best right now" wastes the early slots on things that would still be great later and misses the ones that set.

That's an **assignment problem**: give each 15-minute slot one target, each target at most once, to maximise the total view quality.

```mermaid
flowchart LR
  L[Location, date,<br/>equipment] --> E[Astronomy Engine:<br/>Sun, Moon, planets,<br/>41 showpieces]
  E --> Q[Quality score per<br/>target per slot]
  Q --> H[Hungarian algorithm:<br/>best assignment]
  H --> P[Tonight's plan]
  W[Open-Meteo cloud forecast] --> V[Is it worth going out?]
```

## How a view is scored

For each target and each slot (scored at mid-slot), between 0 and 1:

- **Altitude.** Zero below 15°, rising to 1 overhead, since low objects sit behind more air.
- **Darkness.** Twilight hurts faint galaxies and nebulae a lot and planets and double stars hardly at all. Each kind has a sky-sensitivity weight.
- **Moonlight.** Scaled by the Moon's illuminated fraction, whether it's up, and how close it is to the target.
- **Interest.** Planets get a hand-set weight; deep-sky objects get one from how bright they are relative to your equipment's limit.

## The solver

`planOptimal` pads the slots × targets matrix with a zero-valued "skip" column per slot (so a slot can stay empty) and solves it exactly with the Hungarian (Kuhn-Munkres) algorithm. For a full night that's about 50 slots × 100 columns, which runs in milliseconds.

## Results

Benchmark: 52 weekly nights in 2027 × New York, London and Sydney × three kinds of equipment, a 3-hour session from dusk (468 nights). `node bench/benchmark.mjs` reproduces it and CI re-runs it on every push.

| Strategy | Total view quality vs optimal |
| --- | --- |
| **Hungarian (optimal)** | **baseline** |
| Greedy: best unseen target right now | optimal is **+11.7%** better |
| Work down a best-of list in order | optimal is **+29.6%** better |

The optimal plan beat greedy on all 468 nights. The gain is biggest in Sydney (+16%), where more southern showpieces rise and set during a session.

## Run it locally

```bash
python -m http.server -d site 8000     # then open http://localhost:8000
npm ci && npm run lint                 # ESLint
npm test                               # 9 tests, including Hungarian vs brute force
node bench/benchmark.mjs               # writes bench/results.json
```

## Project layout

| Path | What it is |
| --- | --- |
| `site/planner.js` | Night window, Moon, view scoring, Hungarian solver and baselines |
| `site/targets.json` | 41 deep-sky showpieces with J2000 coordinates, magnitude and minimum equipment |
| `site/app.js` | Page logic, location, cloud forecast, rendering |
| `site/vendor/astronomy.js` | [Astronomy Engine](https://github.com/cosinekitty/astronomy) 2.1.19 by Don Cross (MIT), vendored |
| `bench/` | The strategy benchmark |
| `.github/workflows/ci.yml` | Tests and benchmark, then deploys `site/` to GitHub Pages |

## Limits

- Deep-sky positions are J2000 catalogue values (rounded), so they're off by a fraction of a degree today. That's fine for "where to point", not for a goto mount.
- The scores are judgement calls, not measured sky brightness. They rank the night sensibly; they don't predict what you'll see through haze or city light.
- Cloud forecast from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0), about a week ahead.

## Licence

MIT. Astronomy Engine is MIT-licensed by Don Cross.
