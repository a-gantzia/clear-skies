import { planNight, compass } from "./planner.js";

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

// ---------- render ----------
let renderId = 0;
async function render() {
  const id = ++renderId;
  const equip = document.querySelector("input[name=equip]:checked").value;
  const hours = +$("hours").value;
  localStorage.setItem(STORE, JSON.stringify({ loc, equip }));
  const share = { name: loc.name, lat: loc.lat, lon: loc.lon, equip };
  if (loc.tz) share.tz = loc.tz;
  history.replaceState(null, "", `?${new URLSearchParams(share)}`);
  $("where").textContent = `${loc.name} (${loc.lat.toFixed(2)}°, ${loc.lon.toFixed(2)}°)`;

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
    $("plan").replaceChildren();
    $("also").replaceChildren();
    return;
  }
  const first = r.plan[0]?.start, last = r.plan.at(-1);
  const end = last ? new Date(last.start.getTime() + 15 * 60e3) : r.night.dawn;
  const moonPct = Math.round(r.moon.illum * 100);
  const seen = r.plan.filter((p) => p.target).length;
  $("verdict").innerHTML = `<p class="headline"></p><div class="facts">
      <div class="fact"><span class="sub">Dark enough</span><b>${fmt(r.night.dusk)} – ${fmt(r.night.dawn)}</b></div>
      <div class="fact ${moonPct > 60 ? "bad" : moonPct < 25 ? "good" : ""}"><span class="sub">Moon</span><b>${r.moon.phaseName}, ${moonPct}% lit</b></div>
      <div class="fact" id="cloudFact"><span class="sub">Clouds</span><b>Checking the forecast…</b></div>
    </div>`;
  const headlineEl = $("verdict").querySelector(".headline");
  headlineEl.textContent = `${seen} things to see, if the sky is clear.`;

  // The forecast fills in when it arrives; the plan never waits for it.
  weather(loc.lat, loc.lon).then((w) => {
    if (id !== renderId) return;
    const clouds = cloudsBetween(w, first ?? r.night.dusk, end);
    const fact = $("cloudFact");
    if (clouds === null) {
      fact.querySelector("b").textContent = w ? "No forecast for this date" : "Forecast unavailable";
      return;
    }
    fact.classList.add(clouds <= 30 ? "good" : clouds > 70 ? "bad" : "mid");
    fact.querySelector("b").textContent = `${clouds}%`;
    headlineEl.textContent = clouds <= 30 ? `Looks clear: ${seen} things lined up for you.`
      : clouds <= 70 ? `Partly cloudy (${clouds}%). Worth a look between the clouds.`
      : `Mostly cloudy (${clouds}%). Probably one for another night.`;
  });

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
  note.textContent = `Times are ${approx ? "approximate local time" : "local time"} in ${loc.name}. ${lift > 0 ? `This order scores ${lift}% higher than always grabbing the best thing up right now.` : ""}`;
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
