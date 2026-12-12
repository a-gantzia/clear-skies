import { planNight, compass } from "./planner.js";

const CITIES = [
  ["New York", 40.71, -74.01], ["Boston", 42.36, -71.06], ["Chicago", 41.88, -87.63], ["Austin", 30.27, -97.74],
  ["Denver", 39.74, -104.99], ["Los Angeles", 34.05, -118.24], ["San Francisco", 37.77, -122.42], ["Seattle", 47.61, -122.33],
  ["Miami", 25.76, -80.19], ["Toronto", 43.65, -79.38], ["Mexico City", 19.43, -99.13], ["São Paulo", -23.55, -46.63],
  ["Atacama Desert", -22.91, -68.2], ["London", 51.51, -0.13], ["Paris", 48.86, 2.35], ["Madrid", 40.42, -3.7],
  ["Berlin", 52.52, 13.4], ["Athens", 37.98, 23.73], ["Cairo", 30.04, 31.24], ["Mumbai", 19.08, 72.88],
  ["Tokyo", 35.68, 139.69], ["Sydney", -33.87, 151.21], ["Cape Town", -33.92, 18.42],
];
const KIND = { galaxy: "Galaxy", nebula: "Nebula", globular: "Globular cluster", cluster: "Star cluster", double: "Double star", planet: "Planet", moon: "Moon" };
const STORE = "clearskies.v1";

const $ = (id) => document.getElementById(id);
const catalog = await (await fetch("targets.json")).json();
const saved = JSON.parse(localStorage.getItem(STORE) ?? "null");
const params = new URLSearchParams(location.search);

let loc = params.has("lat")
  ? { name: params.get("name") ?? "Shared spot", lat: +params.get("lat"), lon: +params.get("lon") }
  : saved?.loc ?? { name: "New York", lat: 40.71, lon: -74.01 };

// ---------- controls ----------
const city = $("city");
city.append(new Option("Or pick a city…", ""));
for (const [name] of CITIES) city.append(new Option(name, name));
city.addEventListener("change", () => {
  const c = CITIES.find(([n]) => n === city.value);
  if (c) setLoc({ name: c[0], lat: c[1], lon: c[2] });
});
$("locate").addEventListener("click", () => {
  if (!navigator.geolocation) return ($("where").textContent = "This browser can't share its location. Pick a city instead.");
  $("where").textContent = "Finding you…";
  navigator.geolocation.getCurrentPosition(
    (p) => setLoc({ name: "Your location", lat: +p.coords.latitude.toFixed(2), lon: +p.coords.longitude.toFixed(2) }),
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

// ---------- render ----------
let renderId = 0;
async function render() {
  const id = ++renderId;
  const equip = document.querySelector("input[name=equip]:checked").value;
  const hours = +$("hours").value;
  localStorage.setItem(STORE, JSON.stringify({ loc, equip }));
  history.replaceState(null, "", `?${new URLSearchParams({ name: loc.name, lat: loc.lat, lon: loc.lon, equip })}`);
  $("where").textContent = `${loc.name} (${loc.lat.toFixed(2)}°, ${loc.lon.toFixed(2)}°)`;
  $("verdict").innerHTML = `<p class="sub">Working out your night…</p>`;

  const w = await weather(loc.lat, loc.lon);
  if (id !== renderId) return;
  const tz = w?.timezone;
  const offsetMs = w ? w.utc_offset_seconds * 1000 : -new Date().getTimezoneOffset() * 60e3;
  const [y, m, d] = $("date").value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const startSel = $("start").value;
  // "9 PM" at the place itself, whatever time zone this device is in.
  const start = startSel === "dusk" ? null : new Date(Date.UTC(y, m - 1, d, +startSel) - offsetMs);

  const r = planNight({ catalog, lat: loc.lat, lon: loc.lon, date, equip, start, hours });
  const fmt = (t) => t ? t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", ...(tz ? { timeZone: tz } : {}) }) : "–";

  if (!r.dark) {
    $("verdict").innerHTML = `<p class="headline">It doesn't get properly dark here on this date.</p><p class="sub">Near the poles in summer the Sun never sinks 12° below the horizon. Try another date or place.</p>`;
    $("plan").replaceChildren();
    $("also").replaceChildren();
    return;
  }
  const first = r.plan[0]?.start, last = r.plan.at(-1);
  const end = last ? new Date(last.start.getTime() + 15 * 60e3) : r.night.dawn;
  const clouds = cloudsBetween(w, first ?? r.night.dusk, end);
  const moonPct = Math.round(r.moon.illum * 100);
  const seen = r.plan.filter((p) => p.target).length;
  const headline = clouds === null ? `${seen} things to see, if the sky is clear.`
    : clouds <= 30 ? `Looks clear: ${seen} things lined up for you.`
    : clouds <= 70 ? `Partly cloudy (${clouds}%). Worth a look between the clouds.`
    : `Mostly cloudy (${clouds}%). Probably one for another night.`;
  $("verdict").innerHTML = `<p class="headline"></p><div class="facts">
      <div class="fact"><span class="sub">Dark enough</span><b>${fmt(r.night.dusk)} – ${fmt(r.night.dawn)}</b></div>
      <div class="fact ${moonPct > 60 ? "bad" : moonPct < 25 ? "good" : ""}"><span class="sub">Moon</span><b>${r.moon.phaseName}, ${moonPct}% lit</b></div>
      <div class="fact ${clouds === null ? "" : clouds <= 30 ? "good" : clouds > 70 ? "bad" : ""}"><span class="sub">Clouds</span><b>${clouds === null ? "No forecast for this date" : `${clouds}%`}</b></div>
    </div>`;
  $("verdict").querySelector(".headline").textContent = headline;

  const list = document.createElement("ol");
  for (const p of r.plan) {
    const li = document.createElement("li");
    li.className = "stop" + (p.target ? "" : " rest");
    li.innerHTML = `<time></time><div><h3></h3><div class="meta"></div><p></p></div>`;
    li.querySelector("time").textContent = fmt(p.start);
    if (p.target) {
      const t = p.target;
      li.querySelector("h3").textContent = `${t.name}${t.code && t.code !== t.name ? ` · ${t.code}` : ""}`;
      li.querySelector(".meta").innerHTML = `${KIND[t.kind]} · look ${compass(p.az)}, ${Math.round(p.alt)}° up · view <span class="meter"><span style="width:${Math.round(p.score * 100)}%"></span></span>`;
      li.querySelector("p").textContent = t.about;
    } else {
      li.querySelector("h3").textContent = "Free look";
      li.querySelector("p").textContent = "Nothing new is well placed right now. Let your eyes adapt or revisit a favourite.";
    }
    list.append(li);
  }
  const h = document.createElement("h2");
  h.textContent = "Your plan";
  const note = document.createElement("p");
  note.className = "sub";
  const lift = r.scores.greedy > 0 ? Math.round((100 * (r.scores.optimal - r.scores.greedy)) / r.scores.greedy) : 0;
  note.textContent = `Times are local to ${loc.name}. ${lift > 0 ? `This order scores ${lift}% higher than always grabbing the best thing up right now.` : ""}`;
  $("plan").replaceChildren(h, note, list);

  if (r.alsoUp.length) {
    const ul = document.createElement("ul");
    for (const a of r.alsoUp.slice(0, 8)) {
      const li = document.createElement("li");
      li.textContent = `${a.target.name} (${KIND[a.target.kind].toLowerCase()})`;
      ul.append(li);
    }
    const h2 = document.createElement("h2");
    h2.textContent = "Also up tonight";
    $("also").replaceChildren(h2, ul);
  } else $("also").replaceChildren();
}

render();
