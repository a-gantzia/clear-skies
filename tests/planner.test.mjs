import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as A from "../site/vendor/astronomy.js";
import {
  parseRA, parseDec, hungarian, planOptimal, planGreedy, totalScore, nightWindow,
  prepareTargets, planNight, separation, phaseName, compass, quality, skyAt,
} from "../site/planner.js";

const catalog = JSON.parse(readFileSync(new URL("../site/targets.json", import.meta.url)));

test("catalogue parses and ids are unique", () => {
  const ids = new Set(catalog.map((t) => t.id));
  assert.equal(ids.size, catalog.length);
  for (const t of catalog) {
    const ra = parseRA(t.ra), dec = parseDec(t.dec);
    assert.ok(ra >= 0 && ra < 24 && dec >= -90 && dec <= 90, t.id);
    assert.ok(["eyes", "binoculars", "telescope"].includes(t.equip), t.id);
    assert.ok(t.about.length > 20, t.id);
  }
  assert.equal(parseDec("-05:23").toFixed(3), (-5 - 23 / 60).toFixed(3));
});

function bruteBest(cost) {
  const n = cost.length, m = cost[0].length;
  let best = Infinity;
  const used = new Array(m).fill(false);
  (function go(i, acc) {
    if (i === n) { best = Math.min(best, acc); return; }
    for (let j = 0; j < m; j++) if (!used[j]) { used[j] = true; go(i + 1, acc + cost[i][j]); used[j] = false; }
  })(0, 0);
  return best;
}

test("Hungarian matches brute force on random matrices", () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let trial = 0; trial < 40; trial++) {
    const n = 1 + Math.floor(rand() * 4), m = n + Math.floor(rand() * 3);
    const cost = Array.from({ length: n }, () => Array.from({ length: m }, () => Math.round(rand() * 100)));
    const assign = hungarian(cost);
    assert.equal(new Set(assign).size, n);
    assert.equal(assign.reduce((s, j, i) => s + cost[i][j], 0), bruteBest(cost));
  }
});

test("optimal plan never loses to greedy and never repeats a target", () => {
  const cell = (s) => ({ score: s });
  // Target 0 is great early but sets; greedy wastes slot 0 on target 1.
  const m = [[cell(0.8), cell(0.9)], [cell(0), cell(0.85)]];
  assert.deepEqual(planGreedy(m), [1, -1]);
  assert.deepEqual(planOptimal(m), [0, 1]);
  assert.ok(totalScore(m, planOptimal(m)) > totalScore(m, planGreedy(m)));
  assert.deepEqual(planOptimal([[cell(0)], [cell(0)]]), [-1, -1]);
});

test("New York sunset on 12 Dec 2026 is about 4:29 PM EST", () => {
  const w = nightWindow(new A.Observer(40.71, -74.01, 0), new Date("2026-12-12T12:00:00Z"));
  const sunset = w.sunset.getTime(), expected = Date.parse("2026-12-12T21:29:00Z");
  assert.ok(Math.abs(sunset - expected) < 5 * 60e3, w.sunset.toISOString());
  assert.ok(w.dusk < w.dawn && w.sunset < w.dusk && w.dawn < w.sunrise);
});

test("equipment filters what you can see", () => {
  const eyes = prepareTargets(catalog, "eyes").map((t) => t.id);
  assert.ok(eyes.includes("m45") && !eyes.includes("m57") && !eyes.includes("neptune"));
  assert.ok(prepareTargets(catalog, "telescope").some((t) => t.id === "m57"));
});

test("a target below the horizon scores zero", () => {
  const obs = new A.Observer(40.71, -74.01, 0);
  const sky = skyAt(new Date("2026-12-13T04:00:00Z"), obs);
  const tuc = prepareTargets(catalog, "telescope").find((t) => t.id === "tuc47");
  assert.equal(quality(tuc, sky, obs).score, 0);
});

test("a whole night plan is sensible", () => {
  const r = planNight({ catalog, lat: 40.71, lon: -74.01, date: new Date("2026-12-12T12:00:00Z"), equip: "binoculars", hours: 2 });
  assert.equal(r.plan.length, 8);
  const ids = r.plan.filter((p) => p.target).map((p) => p.target.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(r.plan.every((p) => !p.target || p.alt >= 15));
  assert.ok(r.scores.optimal >= r.scores.greedy);
});

test("helpers", () => {
  assert.equal(phaseName(0), "New moon");
  assert.equal(phaseName(180), "Full moon");
  assert.equal(compass(350), "N");
  assert.equal(compass(135), "SE");
  assert.equal(Math.round(separation({ ra: 0, dec: 0 }, { ra: 6, dec: 0 })), 90);
});

test("no dark night near the pole in midsummer", () => {
  const r = planNight({ catalog, lat: 69.65, lon: 18.96, date: new Date("2027-06-21T12:00:00Z") });
  assert.equal(r.dark, false);
});
