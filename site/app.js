import { planNight, compass } from "./planner.js";
import { initExplain } from "./explain.js";

initExplain();

const CITIES = [
  ["New York", 40.71, -74.01, "America/New_York"], ["Boston", 42.36, -71.06, "America/New_York"],
  ["Chicago", 41.88, -87.63, "America/Chicago"], ["Austin", 30.27, -97.74, "America/Chicago"],
  ["Denver", 39.74, -104.99, "America/Denver"], ["Los Angeles", 34.05, -118.24, "America/Los_Angeles"],
  ["San Francisco", 37.77, -122.42, "America/Los_Angeles"], ["Seattle", 47.61, -122.33, "America/Los_Angeles"],
  ["Miami", 25.76, -80.19, "America/New_York"], ["Toronto", 43.65, -79.38, "America/Toronto"],
  ["Mexico City", 19.43, -99.13, "America/Mexico_City"], ["São Paulo", -23.55, -46.63, "America/Sao_Paulo"],
  ["Atacama Desert", -22.91, -68.2, "America/Santiago"], ["London", 51.51, -0.13, "Europe/London"],
  ["Paris", 48.86, 2.35, "Europe/Paris"], ["Madrid", 40.42, -3.7, "Europe/Madrid"],
  ["Berlin", 52.52, 13.4, "Europe/Berlin"], ["Athens", 37.98, 23.73, "Europe/Athens"],
  ["Cairo", 30.04, 31.24, "Africa/Cairo"], ["Mumbai", 19.08, 72.88, "Asia/Kolkata"],
  ["Tokyo", 35.68, 139.69, "Asia/Tokyo"], ["Sydney", -33.87, 151.21, "Australia/Sydney"],
  ["Cape Town", -33.92, 18.42, "Africa/Johannesburg"],
];
const KIND = { galaxy: "Galaxy", nebula: "Nebula", globular: "Globular cluster", cluster: "Star cluster", double: "Double star", planet: "Planet", moon: "Moon" };
const STORE = "clearskies.v1";

const $ = (id) => document.getElementById(id);
const catalog = await (await fetch("targets.json")).json();
const saved = JSON.parse(localStorage.getItem(STORE) ?? "null");
const params = new URLSearchParams(location.search);

let loc = params.has("lat")
  ? { name: params.get("name") ?? "Shared spot", lat: +params.get("lat"), lon: +params.get("lon"), tz: params.get("tz") ?? undefined }
  : saved?.loc ?? { name: "New York", lat: 40.71, lon: -74.01, tz: "America/New_York" };

// The place's own time zone. Cities carry theirs; "my location" is wherever
// this device is; otherwise fall back to a whole-hour zone from longitude.
function zoneOf(l) {
  if (l.tz) return { tz: l.tz, approx: false };
  const n = Math.round(l.lon / 15);
  return { tz: n === 0 ? "Etc/GMT" : `Etc/GMT${n < 0 ? "+" : "-"}${Math.abs(n)}`, approx: true };
}

// Milliseconds the zone is ahead of UTC at a given instant.
function zoneOffsetMs(tz, at) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const wall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

// ---------- controls ----------
const city = $("city");
city.append(new Option("Or pick a city…", ""));
for (const [name] of CITIES) city.append(new Option(name, name));
city.addEventListener("change", () => {
  const c = CITIES.find(([n]) => n === city.value);
  if (c) setLoc({ name: c[0], lat: c[1], lon: c[2], tz: c[3] });
});
$("locate").addEventListener("click", () => {
  if (!navigator.geolocation) return ($("where").textContent = "This browser can't share its location. Pick a city instead.");
  $("where").textContent = "Finding you…";
  navigator.geolocation.getCurrentPosition(
    (p) => setLoc({
      name: "Your location", lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
    () => ($("where").textContent = "Couldn't get your location. Pick a city instead."),
    { timeout: 10000, maximumAge: 3600e3 },
  );
});
const equipInput = (v) => document.querySelector(`input[name=equip][value=${v}]`);
if (saved?.equip && equipInput(saved.equip)) equipInput(saved.equip).checked = true;
if (params.get("equip") && equipInput(params.get("equip"))) equipInput(params.get("equip")).checked = true;
const today = new Date();
$("date").value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
for (const el of [...document.querySelectorAll("input[name=equip]"), $("date"), $("hours"), $("start")]) {
  el.addEventListener("change", render);
}

function setLoc(next) {
  loc = next;
  render();
}

// ---------- weather (also gives the place's time zone) ----------
const weatherCache = new Map();
async function weather(lat, lon) {
  const key = `${lat},${lon}`;
  if (!weatherCache.has(key)) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=cloud_cover&timezone=auto&timeformat=unixtime&forecast_days=8`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    weatherCache.set(key, fetch(url, { signal: ctrl.signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null).finally(() => clearTimeout(timer)));
  }
  return weatherCache.get(key);
}

function cloudsBetween(w, from, to) {
  if (!w?.hourly) return null;
  const vals = w.hourly.time
    .map((t, i) => [t * 1000, w.hourly.cloud_cover[i]])
    .filter(([t]) => t >= from.getTime() - 1800e3 && t <= to.getTime() + 1800e3)
    .map(([, c]) => c);
  return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
}

// ---------- little drawings ----------
function paintStars() {
  const rnd = (n) => Math.floor(Math.random() * n);
  const make = (count, alpha) => Array.from({ length: count }, () => `${rnd(2400)}px ${rnd(1600)}px rgba(255,255,255,${alpha})`).join(",");
  document.querySelector(".stars .s1").style.boxShadow = make(260, 0.35);
  document.querySelector(".stars .s2").style.boxShadow = make(90, 0.7);
  const s3 = document.querySelector(".stars .s3");
  s3.style.boxShadow = make(30, 0.95);
  s3.style.width = s3.style.height = "2px";
}
paintStars();

function moonSvg(illum, phaseName) {
  const r = 16, cx = 18, cy = 18;
  const rx = Math.abs(1 - 2 * illum) * r;
  const lit = illum < 0.02 ? "" : illum > 0.98
    ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#f4efd9"/>`
    : `<path d="M${cx},${cy - r} A${r},${r} 0 0 1 ${cx},${cy + r} A${rx},${r} 0 0 ${illum > 0.5 ? 1 : 0} ${cx},${cy - r}Z" fill="#f4efd9"/>`;
  const flip = /waning|last/i.test(phaseName) ? ` transform="translate(36,0) scale(-1,1)"` : "";
  return `<svg class="moon-svg" viewBox="0 0 36 36" aria-hidden="true"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#2a3150"/><g${flip}>${lit}</g></svg>`;
}

const arrow = (az) => `<svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${Math.round(az)}deg)"><path d="M12 2l6 18-6-4-6 4z"/></svg>`;

function timelineEl(r, fmt, end) {
  const t0 = r.night.dusk.getTime(), t1 = r.night.dawn.getTime();
  const x = (t) => `${(100 * (t - t0)) / (t1 - t0)}%`;
  const box = document.createElement("div");
  box.className = "timeline";
  box.setAttribute("data-explain", "The bar runs from dusk to dawn: the Sun is at least 12° below the horizon in between, so the sky is dark enough for faint things. The highlighted part is your session.");
  const win = document.createElement("div");
  win.className = "win";
  const s = r.plan[0]?.start.getTime() ?? t0;
  win.style.left = x(s);
  win.style.width = `calc(${x(end.getTime())} - ${x(s)})`;
  box.append(win);
  const hour = 3600e3;
  const span = (t1 - t0) / hour;
  const step = span > 9 ? 2 : 1;
  for (let t = Math.ceil(t0 / hour) * hour; t < t1 - hour / 2; t += hour * step) {
    if (t - t0 < hour / 2) continue;
    const tick = document.createElement("span");
    tick.className = "tick";
    tick.style.left = x(t);
    tick.textContent = fmt(new Date(t)).replace(":00", "");
    box.append(tick);
  }
  const legend = document.createElement("div");
  legend.className = "timeline-legend";
  legend.innerHTML = `<span></span><span></span>`;
  legend.children[0].textContent = `Dark from ${fmt(r.night.dusk)}`;
  legend.children[1].textContent = `until ${fmt(r.night.dawn)}`;
  const wrap = document.createElement("div");
  wrap.append(box, legend);
  return wrap;
}

const pct = (x) => `${Math.round(x * 100)}%`;
function stopExplain(p) {
  const q = p.parts;
  if (!q) return "";
  return `**View score ${p.score.toFixed(2)}** = interest × altitude × darkness × moonlight

Interest ${q.interest.toFixed(2)} (how rewarding it is with your equipment)
Altitude ${q.altitude.toFixed(2)} (${Math.round(p.alt)}° up; low objects look through more air)
Darkness ${q.darkness.toFixed(2)} (how dark the sky is for this kind of object)
Moonlight ${q.moon.toFixed(2)} (1 means the Moon isn't hurting it)`;
}

function heatmap(r, fmt) {
  const { matrix, targets, assign, plan } = r;
  const rows = targets
    .map((t, j) => ({ t, j, best: Math.max(...matrix.map((row) => row[j].score)) }))
    .filter((x) => x.best > 0.02)
    .sort((a, b) => b.best - a.best)
    .slice(0, 14);
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  hr.append(document.createElement("th"));
  plan.forEach((p, i) => {
    const th = document.createElement("th");
    th.textContent = i % 2 === 0 ? fmt(p.start) : "";
    hr.append(th);
  });
  thead.append(hr);
  const tbody = document.createElement("tbody");
  for (const { t, j } of rows) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = t.name;
    tr.append(th);
    matrix.forEach((row, i) => {
      const td = document.createElement("td");
      const v = row[j].score;
      td.style.background = v <= 0 ? "rgba(140,160,220,.08)" : `hsl(${45 - 45 * (1 - v)} 90% ${18 + 50 * v}%)`;
      td.title = `${t.name} at ${fmt(plan[i].start)}: ${v.toFixed(2)}`;
      if (assign[i] === j) td.className = "pick";
      tr.append(td);
    });
    tbody.append(tr);
  }
  table.append(thead, tbody);
  const wrap = document.createElement("div");
  wrap.className = "heat";
  wrap.append(table);
  return wrap;
}

function xpPanel(r, fmt) {
  const panel = $("xpPlan");
  panel.replaceChildren();
  const h = document.createElement("h3");
  h.textContent = "Tonight's optimisation";
  const cmp = document.createElement("div");
  cmp.className = "compare";
  const rows = [
    ["Hungarian (this plan)", r.scores.optimal, true],
    ["Greedy: best thing now", r.scores.greedy],
    ["Work down a best-of list", r.scores.byInterest],
  ];
  for (const [label, v, win] of rows) {
    const d = document.createElement("div");
    if (win) d.className = "win";
    d.innerHTML = `<b></b><span></span>`;
    d.querySelector("b").textContent = v.toFixed(2);
    d.querySelector("span").textContent = label;
    cmp.append(d);
  }
  const p = document.createElement("p");
  p.textContent = `Each cell is a target's view score in one 15-minute slot (brighter is better). The outlined cells are the plan: one target per slot, each seen once, chosen to maximise the total score of ${r.plan.length} slots × ${r.targets.length} targets.`;
  panel.append(h, cmp, p, heatmap(r, fmt));
}

// ---------- render ----------
let renderId = 0;
async function render() {
  const id = ++renderId;
  const equip = document.querySelector("input[name=equip]:checked").value;
  const hours = +$("hours").value;
  localStorage.setItem(STORE, JSON.stringify({ loc, equip }));
  const share = { name: loc.name, lat: loc.lat, lon: loc.lon, equip };
  if (loc.tz) share.tz = loc.tz;
  const keep = new URLSearchParams(location.search).get("how");
  if (keep) share.how = keep;
  history.replaceState(null, "", `?${new URLSearchParams(share)}`);
  $("where").textContent = `📍 ${loc.name} · ${Math.abs(loc.lat).toFixed(2)}°${loc.lat >= 0 ? "N" : "S"}, ${Math.abs(loc.lon).toFixed(2)}°${loc.lon >= 0 ? "E" : "W"}`;

  const { tz, approx } = zoneOf(loc);
  const [y, m, d] = $("date").value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const startSel = $("start").value;
  // "9 PM" at the place itself, whatever time zone this device is in.
  const guess = new Date(Date.UTC(y, m - 1, d, +startSel || 0));
  const start = startSel === "dusk" ? null : new Date(guess.getTime() - zoneOffsetMs(tz, guess));

  const r = planNight({ catalog, lat: loc.lat, lon: loc.lon, date, equip, start, hours });
  const fmt = (t) => t ? t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: tz }) : "–";
  if (!r.dark) {
    $("verdict").innerHTML = `<p class="headline">It doesn't get properly dark here on this date.</p><p class="sub">Near the poles in summer the Sun never sinks 12° below the horizon. Try another date or place.</p>`;
    for (const el of ["plan", "also", "xpPlan"]) $(el).replaceChildren();
    return;
  }
  const first = r.plan[0]?.start, last = r.plan.at(-1);
  const end = last ? new Date(last.start.getTime() + 15 * 60e3) : r.night.dawn;
  const moonPct = Math.round(r.moon.illum * 100);
  const seen = r.plan.filter((p) => p.target).length;
  $("verdict").innerHTML = `<p class="headline"></p><div class="facts">
      <div class="fact" id="darkFact"><span class="ico">🌌</span><div><span class="k">Dark enough</span><b></b></div></div>
      <div class="fact ${moonPct > 60 ? "bad" : moonPct < 25 ? "good" : ""}" id="moonFact"><span class="ico">${moonSvg(r.moon.illum, r.moon.phaseName)}</span><div><span class="k">Moon</span><b></b></div></div>
      <div class="fact" id="cloudFact"><span class="ico">☁️</span><div><span class="k">Clouds</span><b>Checking…</b></div></div>
    </div>`;
  $("darkFact").querySelector("b").textContent = `${fmt(r.night.dusk)} – ${fmt(r.night.dawn)}`;
  $("darkFact").setAttribute("data-explain", "From when the Sun sinks 12° below the horizon (nautical dusk) until it climbs back there. Planets and the Moon are scored earlier too, because they're bright enough to show in twilight.");
  $("moonFact").querySelector("b").textContent = `${r.moon.phaseName}, ${moonPct}% lit`;
  $("moonFact").setAttribute("data-explain", `Moonlight washes out faint things. When the Moon is up, each target loses up to 80% × ${moonPct}% lit × its sensitivity (galaxies 1.0, nebulae 0.9, clusters 0.5, double stars and planets almost 0), more when it sits near the Moon.`);
  $("cloudFact").setAttribute("data-explain", "Average hourly cloud cover over your session from Open-Meteo's forecast model. The plan assumes a clear sky; this tells you whether to bother.");
  const headlineEl = $("verdict").querySelector(".headline");
  headlineEl.textContent = `${seen} things to see, if the sky is clear.`;
  headlineEl.setAttribute("data-explain", "The plan is the solution of an assignment problem: every target gets a 0–1 view score for every 15-minute slot, and the Hungarian algorithm picks one target per slot, each at most once, to maximise the total. That's how it knows to catch a planet before it sets instead of always grabbing the best thing right now.");
  $("verdict").append(timelineEl(r, fmt, end));

  // The forecast fills in when it arrives; the plan never waits for it.
  weather(loc.lat, loc.lon).then((w) => {
    if (id !== renderId) return;
    const clouds = cloudsBetween(w, first ?? r.night.dusk, end);
    const fact = $("cloudFact");
    if (clouds === null) {
      fact.querySelector("b").textContent = w ? "No forecast yet" : "Forecast unavailable";
      return;
    }
    fact.classList.add(clouds <= 30 ? "good" : clouds > 70 ? "bad" : "mid");
    fact.querySelector(".ico").textContent = clouds <= 30 ? "✨" : clouds > 70 ? "☁️" : "⛅";
    fact.querySelector("b").textContent = `${clouds}% cover`;
    headlineEl.firstChild.textContent = clouds <= 30 ? `Looks clear. ${seen} things lined up for you.`
      : clouds <= 70 ? `Partly cloudy. Worth a look between the clouds.`
      : `Mostly cloudy. Probably one for another night.`;
  });

  const list = document.createElement("ol");
  r.plan.forEach((p, k) => {
    const li = document.createElement("li");
    li.style.animationDelay = `${Math.min(k, 12) * 30}ms`;
    li.innerHTML = `<time></time><span class="dot"></span><div class="body"><h3></h3><div class="meta"></div><p></p></div>`;
    li.querySelector("time").textContent = fmt(p.start);
    if (p.target) {
      const t = p.target;
      li.className = `stop k-${t.kind}`;
      const h3 = li.querySelector("h3");
      h3.textContent = t.name;
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = t.code && t.code !== t.name ? `${KIND[t.kind]} · ${t.code}` : KIND[t.kind];
      h3.append(tag);
      const meta = li.querySelector(".meta");
      meta.innerHTML = `<span class="dir">${arrow(p.az)}</span><span class="quality">View <span class="meter"><span style="width:${Math.round(p.score * 100)}%"></span></span></span>`;
      meta.querySelector(".dir").append(`Look ${compass(p.az)}, ${Math.round(p.alt)}° up`);
      meta.querySelector(".quality").setAttribute("data-explain", stopExplain(p));
      li.querySelector("p").textContent = t.about;
    } else {
      li.className = "stop rest";
      li.querySelector("h3").textContent = "Free look";
      li.querySelector("p").textContent = "Nothing new is well placed right now. Let your eyes adapt, or go back to a favourite.";
    }
    list.append(li);
  });
  const head = document.createElement("div");
  head.className = "plan-head";
  const h = document.createElement("h2");
  h.textContent = "Your plan";
  const note = document.createElement("p");
  note.className = "sub";
  const lift = r.scores.greedy > 0 ? Math.round((100 * (r.scores.optimal - r.scores.greedy)) / r.scores.greedy) : 0;
  note.textContent = `Times are ${approx ? "approximate local time" : "local time"} in ${loc.name}.`;
  head.append(h, note);
  const liftNote = document.createElement("p");
  liftNote.className = "sub";
  if (lift > 0) liftNote.textContent = `This order gets ${lift}% more out of the night than always grabbing the best thing up right now.`;
  $("plan").replaceChildren(head, liftNote, list);
  xpPanel(r, fmt);

  if (r.alsoUp.length) {
    const ul = document.createElement("ul");
    for (const a of r.alsoUp.slice(0, 10)) {
      const li = document.createElement("li");
      li.className = `k-${a.target.kind}`;
      li.innerHTML = "<i></i>";
      li.append(`${a.target.name}`);
      li.title = KIND[a.target.kind];
      ul.append(li);
    }
    const h2 = document.createElement("h2");
    h2.textContent = "Also up tonight";
    $("also").replaceChildren(h2, ul);
  } else $("also").replaceChildren();
}

render();
