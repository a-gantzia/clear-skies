// Tonight's sky planner: where things are, how good each one looks at each
// moment, and the best order to see them in. Pure ES module, runs in the
// browser and in Node (tests and the benchmark).
import * as A from "./vendor/astronomy.js";

export const EQUIP = ["eyes", "binoculars", "telescope"];
const MAG_LIMIT = { eyes: 5.5, binoculars: 9, telescope: 12 };

// How much each kind of target suffers from a bright sky (twilight or Moon).
export const SKY_SENSITIVITY = { galaxy: 1, nebula: 0.85, globular: 0.6, cluster: 0.4, double: 0.1, planet: 0.05, moon: 0 };

export const PLANETS = [
  { id: "moon", body: "Moon", name: "The Moon", kind: "moon", equip: "eyes", interest: 0.8, about: "Craters stand out best along the line between light and dark." },
  { id: "venus", body: "Venus", name: "Venus", kind: "planet", equip: "eyes", interest: 0.8, about: "The brightest planet. Binoculars or a telescope show its phase, like a tiny Moon." },
  { id: "jupiter", body: "Jupiter", name: "Jupiter", kind: "planet", equip: "eyes", interest: 1, about: "Binoculars show up to four moons in a line; a telescope shows cloud belts." },
  { id: "saturn", body: "Saturn", name: "Saturn", kind: "planet", equip: "eyes", interest: 1, about: "Any small telescope shows the rings. Most people gasp." },
  { id: "mars", body: "Mars", name: "Mars", kind: "planet", equip: "eyes", interest: 0.75, about: "A steady orange-red point. Brightest around opposition every two years." },
  { id: "mercury", body: "Mercury", name: "Mercury", kind: "planet", equip: "eyes", interest: 0.6, about: "Always low in twilight, so catching it at all is the prize." },
  { id: "uranus", body: "Uranus", name: "Uranus", kind: "planet", equip: "binoculars", interest: 0.45, about: "A faint blue-green point. Easy to miss without a chart." },
  { id: "neptune", body: "Neptune", name: "Neptune", kind: "planet", equip: "telescope", interest: 0.4, about: "The farthest planet: a tiny blue dot in a telescope." },
];

const DEG = Math.PI / 180;
const MIN_ALT = 15;
const SIN_MIN = Math.sin(MIN_ALT * DEG);

export function parseRA(s) { const [h, m, x = 0] = s.split(":").map(Number); return h + m / 60 + x / 3600; }
export function parseDec(s) {
  const sign = s.trim().startsWith("-") ? -1 : 1;
  const [d, m = 0] = s.replace(/^[+-]/, "").split(":").map(Number);
  return sign * (d + m / 60);
}

export function equipAllows(user, target) { return EQUIP.indexOf(target) <= EQUIP.indexOf(user); }

export function prepareTargets(catalog, equip) {
  const fixed = catalog.map((t) => ({
    ...t, ra: parseRA(t.ra), dec: parseDec(t.dec),
    interest: 0.4 + 0.6 * Math.min(1, Math.max(0, (MAG_LIMIT[equip] - t.mag) / 6)),
  }));
  return [...PLANETS, ...fixed].filter((t) => equipAllows(equip, t.equip));
}

// The dark part of the night after local noon on `date`. Uses the sun 12°
// below the horizon (end of nautical twilight) for "dark enough".
export function nightWindow(observer, date) {
  const noon = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12) - (observer.longitude / 15) * 3600e3);
  const sunset = A.SearchRiseSet(A.Body.Sun, observer, -1, noon, 1);
  const dusk = A.SearchAltitude(A.Body.Sun, observer, -1, noon, 1, -12);
  const dawn = dusk ? A.SearchAltitude(A.Body.Sun, observer, +1, dusk.date, 1, -12) : null;
  const sunrise = A.SearchRiseSet(A.Body.Sun, observer, +1, dusk ? dusk.date : noon, 1.5);
  return {
    sunset: sunset?.date ?? null, dusk: dusk?.date ?? null, dawn: dawn?.date ?? null, sunrise: sunrise?.date ?? null,
  };
}

export function moonInfo(observer, date) {
  const illum = A.Illumination(A.Body.Moon, date).phase_fraction;
  const phase = A.MoonPhase(date);
  const rise = A.SearchRiseSet(A.Body.Moon, observer, +1, date, 1);
  const set = A.SearchRiseSet(A.Body.Moon, observer, -1, date, 1);
  return { illum, phaseName: phaseName(phase), rise: rise?.date ?? null, set: set?.date ?? null };
}

export function phaseName(deg) {
  const names = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
  return names[Math.round(deg / 45) % 8];
}

function radec(target, time, observer) {
  if (target.body) {
    const eq = A.Equator(A.Body[target.body], time, observer, true, true);
    return { ra: eq.ra, dec: eq.dec };
  }
  return { ra: target.ra, dec: target.dec };
}

export function separation(a, b) {
  const cos = Math.sin(a.dec * DEG) * Math.sin(b.dec * DEG) +
    Math.cos(a.dec * DEG) * Math.cos(b.dec * DEG) * Math.cos((a.ra - b.ra) * 15 * DEG);
  return Math.acos(Math.min(1, Math.max(-1, cos))) / DEG;
}

// Everything that changes with time, computed once per slot.
export function skyAt(time, observer) {
  const sunEq = A.Equator(A.Body.Sun, time, observer, true, true);
  const sunAlt = A.Horizon(time, observer, sunEq.ra, sunEq.dec, "normal").altitude;
  const moonEq = A.Equator(A.Body.Moon, time, observer, true, true);
  const moonAlt = A.Horizon(time, observer, moonEq.ra, moonEq.dec, "normal").altitude;
  const moonIllum = A.Illumination(A.Body.Moon, time).phase_fraction;
  return { time, sunAlt, moon: { ra: moonEq.ra, dec: moonEq.dec, alt: moonAlt, illum: moonIllum } };
}

// 0..1: how good a view of `target` is at this moment.
export function quality(target, sky, observer) {
  const pos = radec(target, sky.time, observer);
  const hor = A.Horizon(sky.time, observer, pos.ra, pos.dec, "normal");
  const out = { alt: hor.altitude, az: hor.azimuth, score: 0 };
  if (hor.altitude < MIN_ALT || sky.sunAlt > -0.833) return out;

  const k = SKY_SENSITIVITY[target.kind];
  const altScore = Math.sqrt((Math.sin(hor.altitude * DEG) - SIN_MIN) / (1 - SIN_MIN));

  let dark;
  if (sky.sunAlt > -6) dark = k <= 0.1 ? 0.6 : 0; // civil twilight: only bright things
  else dark = 1 - k * (1 - Math.min(1, (-sky.sunAlt - 6) / 12));

  let moon = 1;
  if (target.kind !== "moon" && sky.moon.alt > 0) {
    const near = Math.max(0, 1 - separation(pos, sky.moon) / 90);
    moon = 1 - k * 0.8 * sky.moon.illum * (0.35 + 0.65 * near);
  }
  out.score = target.interest * altScore * dark * moon;
  out.parts = { interest: target.interest, altitude: altScore, darkness: dark, moon };
  return out;
}

export function slotsBetween(start, end, minutes = 15) {
  const out = [];
  for (let t = start.getTime(); t + minutes * 60e3 <= end.getTime() + 1; t += minutes * 60e3) out.push(new Date(t));
  return out;
}

// Score matrix: rows are time slots (scored at mid-slot), columns targets.
export function scoreMatrix(targets, slots, observer, minutes = 15) {
  return slots.map((start) => {
    const sky = skyAt(new Date(start.getTime() + (minutes / 2) * 60e3), observer);
    return targets.map((t) => quality(t, sky, observer));
  });
}

// Hungarian algorithm (Kuhn-Munkres), O(n^2 m) for an n x m cost matrix with
// n <= m. Returns assign[row] = column.
export function hungarian(cost) {
  const n = cost.length, m = cost[0].length;
  const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0);
  const p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(m + 1).fill(Infinity), used = new Array(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const assign = new Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) assign[p[j] - 1] = j - 1;
  return assign;
}

// Best one-target-per-slot schedule, each target at most once.
// Returns assign[slot] = target index, or -1 for "nothing worth it".
export function planOptimal(matrix) {
  const n = matrix.length, m = matrix[0]?.length ?? 0;
  if (!n || !m) return new Array(n).fill(-1);
  // Pad with n dummy "skip" columns worth 0 so every slot can stay empty.
  const cost = matrix.map((row) => [...row.map((c) => -c.score), ...new Array(n).fill(0)]);
  return hungarian(cost).map((j, i) => (j < m && matrix[i][j].score > 0 ? j : -1));
}

// Baseline: each slot grabs the best target nobody has looked at yet.
export function planGreedy(matrix) {
  const used = new Set();
  return matrix.map((row) => {
    let best = -1;
    row.forEach((c, j) => { if (!used.has(j) && c.score > 0 && (best < 0 || c.score > row[best].score)) best = j; });
    if (best >= 0) used.add(best);
    return best;
  });
}

// Baseline: work down the "best of" list (by interest) in order.
export function planByInterest(matrix, targets) {
  const order = targets.map((t, j) => j).sort((a, b) => targets[b].interest - targets[a].interest);
  const used = new Set();
  return matrix.map((row) => {
    const j = order.find((x) => !used.has(x) && row[x].score > 0);
    if (j === undefined) return -1;
    used.add(j);
    return j;
  });
}

export function totalScore(matrix, assign) {
  return assign.reduce((s, j, i) => s + (j >= 0 ? matrix[i][j].score : 0), 0);
}

export function compass(az) {
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(az / 45) % 8];
}

// One call for the page: window, Moon, plan and what else is up.
export function planNight({ catalog, lat, lon, date, equip = "binoculars", start = null, hours = 2, minutes = 15 }) {
  const observer = new A.Observer(lat, lon, 0);
  const night = nightWindow(observer, date);
  if (!night.dusk || !night.dawn) return { observer, night, dark: false };
  const from = start && start > night.dusk ? start : night.dusk;
  const until = new Date(Math.min(night.dawn.getTime(), from.getTime() + hours * 3600e3));
  const slots = slotsBetween(from, until, minutes);
  const targets = prepareTargets(catalog, equip);
  const matrix = scoreMatrix(targets, slots, observer, minutes);
  const assign = planOptimal(matrix);
  const plan = slots.map((s, i) => ({ start: s, target: assign[i] >= 0 ? targets[assign[i]] : null, ...(assign[i] >= 0 ? matrix[i][assign[i]] : {}) }));
  const picked = new Set(assign);
  const alsoUp = targets
    .map((t, j) => ({ target: t, best: Math.max(...matrix.map((r) => r[j].score)) }))
    .filter((x, j) => !picked.has(j) && x.best > 0.05)
    .sort((a, b) => b.best - a.best);
  return {
    observer, night, dark: true, moon: moonInfo(observer, from), plan, alsoUp,
    scores: {
      optimal: totalScore(matrix, assign),
      greedy: totalScore(matrix, planGreedy(matrix)),
      byInterest: totalScore(matrix, planByInterest(matrix, targets)),
    },
    matrix, targets, assign,
  };
}
