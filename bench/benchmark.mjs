// How much does the optimal schedule beat simple strategies?
// 52 weekly nights in 2027 x 3 cities x 3 kinds of equipment, 3-hour sessions
// starting at dusk. Writes bench/results.json.
import { readFileSync, writeFileSync } from "node:fs";
import * as A from "../site/vendor/astronomy.js";
import {
  prepareTargets, nightWindow, slotsBetween, scoreMatrix,
  planOptimal, planGreedy, planByInterest, totalScore,
} from "../site/planner.js";

const catalog = JSON.parse(readFileSync(new URL("../site/targets.json", import.meta.url)));
const cities = { "New York": [40.71, -74.01], London: [51.51, -0.13], Sydney: [-33.87, 151.21] };
const totals = { optimal: 0, greedy: 0, by_interest: 0 };
const perCity = {};
let nights = 0, beat = 0;

for (const [city, [lat, lon]] of Object.entries(cities)) {
  const observer = new A.Observer(lat, lon, 0);
  perCity[city] = { optimal: 0, greedy: 0, by_interest: 0 };
  for (const equip of ["eyes", "binoculars", "telescope"]) {
    const targets = prepareTargets(catalog, equip);
    for (let w = 0; w < 52; w++) {
      const date = new Date(Date.UTC(2027, 0, 4 + 7 * w, 12));
      const night = nightWindow(observer, date);
      if (!night.dusk || !night.dawn) continue;
      const end = new Date(Math.min(night.dawn.getTime(), night.dusk.getTime() + 3 * 3600e3));
      const m = scoreMatrix(targets, slotsBetween(night.dusk, end), observer);
      const s = {
        optimal: totalScore(m, planOptimal(m)),
        greedy: totalScore(m, planGreedy(m)),
        by_interest: totalScore(m, planByInterest(m, targets)),
      };
      for (const k in s) { totals[k] += s[k]; perCity[city][k] += s[k]; }
      if (s.optimal > s.greedy + 1e-9) beat++;
      nights++;
    }
  }
}

const lift = (a, b) => Math.round((100 * (a - b)) / b * 10) / 10;
const result = {
  nights,
  optimal_vs_greedy_pct: lift(totals.optimal, totals.greedy),
  optimal_vs_by_interest_pct: lift(totals.optimal, totals.by_interest),
  nights_where_optimal_beats_greedy_pct: Math.round((100 * beat) / nights),
  per_city: Object.fromEntries(Object.entries(perCity).map(([c, s]) => [c, {
    vs_greedy_pct: lift(s.optimal, s.greedy), vs_by_interest_pct: lift(s.optimal, s.by_interest),
  }])),
};
writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify(result, null, 2) + "\n");
console.log(result);
