// Namma Bus Map — BMTC routes, stops and scheduled bus positions.
// Data: Vonter/bmtc-gtfs (ODbL). Bus positions are estimated from the timetable.

const COLORS = ["#5aa9e6", "#c084fc", "#34d399", "#ffb020", "#f472b6", "#f87171"];
const STOP_ZOOM = 15;

const state = {
  types: [],
  routes: [],
  stops: [],
  enabled: new Set(),
  byName: new Map(),
  live: true,
  minute: 0,
  selected: null,
};

// ---------- map ----------
const map = L.map("map", { preferCanvas: true, zoomControl: true }).setView([12.9716, 77.5946], 12);
// Free OpenStreetMap tiles, made dark with a CSS filter (.dark-tiles in style.css).
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  className: "dark-tiles",
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
}).addTo(map);

const renderer = L.canvas({ padding: 0.3 });
const routeLayer = L.layerGroup().addTo(map);
const stopLayer = L.layerGroup();
const busLayer = L.layerGroup().addTo(map);
const highlightLayer = L.layerGroup().addTo(map);

// ---------- helpers ----------
function decode(str) {
  const pts = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let b, shift = 0, result = 0;
      do {
        b = str.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += d; else lng += d;
    }
    pts.push([lat / 1e5, lng / 1e5]);
  }
  return pts;
}

// Split a line where the data jumps more than ~2.5 km between points (bad geometry).
function splitJumps(pts) {
  const parts = [[pts[0]]];
  for (let i = 1; i < pts.length; i++) {
    const dy = pts[i][0] - pts[i - 1][0];
    const dx = (pts[i][1] - pts[i - 1][1]) * Math.cos((pts[i][0] * Math.PI) / 180);
    if (Math.hypot(dx, dy) > 0.0225) parts.push([]);
    parts[parts.length - 1].push(pts[i]);
  }
  return parts.filter((p) => p.length > 1);
}

function cumulative(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) {
    const dy = pts[i][0] - pts[i - 1][0];
    const dx = (pts[i][1] - pts[i - 1][1]) * Math.cos((pts[i][0] * Math.PI) / 180);
    c.push(c[i - 1] + Math.hypot(dx, dy));
  }
  return c;
}

function pointAt(route, frac) {
  if (!route.cum) route.cum = cumulative(route.pts);
  const cum = route.cum, total = cum[cum.length - 1], target = frac * total;
  let lo = 0, hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] < target) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1, t = (target - cum[lo]) / seg;
  const a = route.pts[lo], b = route.pts[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function istMinute() {
  const d = new Date();
  return (d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 + 330) % 1440;
}

function fmt(min) {
  min = ((Math.floor(min) % 1440) + 1440) % 1440;
  return String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function badge(route) {
  return `<span class="badge" style="background:${COLORS[route.y]}">${esc(route.n.split(" ")[0])}</span>`;
}

// ---------- drawing ----------
function drawRoutes() {
  routeLayer.clearLayers();
  for (const r of state.routes) {
    if (!state.enabled.has(r.y)) continue;
    if (!r.line) {
      r.line = L.polyline(r.parts, { renderer, color: COLORS[r.y], weight: 1.2, opacity: 0.35, interactive: false });
    }
    routeLayer.addLayer(r.line);
  }
}

function drawStops() {
  stopLayer.clearLayers();
  for (const [i, s] of state.stops.entries()) {
    if (!s.t) continue;
    if (!s.marker) {
      s.marker = L.circleMarker(s.c, { renderer, radius: 3, color: "#e6edf3", weight: 1, fillColor: "#0f1720", fillOpacity: 1 });
      s.marker.on("click", () => showStop(i));
    }
    stopLayer.addLayer(s.marker);
  }
}

function updateStopVisibility() {
  if (map.getZoom() >= STOP_ZOOM) {
    if (!map.hasLayer(stopLayer)) {
      if (!stopLayer.getLayers().length) drawStops();
      stopLayer.addTo(map);
    }
  } else if (map.hasLayer(stopLayer)) {
    map.removeLayer(stopLayer);
  }
}

const busPool = [];
function updateBuses() {
  const now = state.live ? istMinute() : state.minute;
  state.minute = now;
  document.getElementById("clock-time").textContent = fmt(now);
  document.getElementById("clock-label").textContent = state.live ? "IST, now" : "IST, chosen time";
  document.getElementById("now-btn").classList.toggle("active", state.live);
  if (state.live) document.getElementById("time-slider").value = Math.floor(now);

  let n = 0;
  const onlyRoute = state.selected && state.selected.kind === "route" ? state.selected.route : null;
  for (const r of state.routes) {
    if (!state.enabled.has(r.y)) continue;
    for (const [start, dur] of r.tr) {
      const el = (((now - start) % 1440) + 1440) % 1440; // handles trips that cross midnight
      if (el >= dur) continue;
      const pos = pointAt(r, el / dur);
      let m = busPool[n];
      if (!m) {
        m = L.circleMarker(pos, { renderer, radius: 4, weight: 1.5, color: "#0f1720", fillOpacity: 1 });
        m.on("click", () => showRoute(m._route));
        busPool.push(m);
      }
      m._route = r;
      m.setLatLng(pos);
      const dim = onlyRoute && onlyRoute !== r;
      m.setStyle({ fillColor: COLORS[r.y], fillOpacity: dim ? 0.15 : 1, opacity: dim ? 0.15 : 1 });
      if (!busLayer.hasLayer(m)) busLayer.addLayer(m);
      n++;
    }
  }
  for (let i = n; i < busPool.length; i++) busLayer.removeLayer(busPool[i]);
  document.getElementById("bus-count").textContent = n.toLocaleString("en-IN");
}

// ---------- panel ----------
function renderFilters() {
  const counts = state.types.map(() => 0);
  state.routes.forEach((r) => counts[r.y]++);
  const box = document.getElementById("filters");
  box.innerHTML = state.types
    .map((t, i) => `<button class="chip ${state.enabled.has(i) ? "" : "off"}" data-i="${i}">
      <span class="dot" style="background:${COLORS[i]}"></span>${esc(t)} <span class="n">${counts[i]}</span></button>`)
    .join("");
  box.querySelectorAll(".chip").forEach((b) =>
    b.addEventListener("click", () => {
      const i = +b.dataset.i;
      state.enabled.has(i) ? state.enabled.delete(i) : state.enabled.add(i);
      renderFilters();
      drawRoutes();
      updateBuses();
    })
  );
}

function renderResults(q) {
  const box = document.getElementById("results");
  q = q.trim().toLowerCase();
  let html = "";
  if (!q) {
    const busiest = [...state.routes].sort((a, b) => b.tr.length - a.tr.length).slice(0, 12);
    html += `<div class="section-title">Busiest routes</div>`;
    html += busiest.map(routeItem).join("");
  } else {
    const routes = state.routes.filter((r) => r.n.toLowerCase().startsWith(q) || r.f.toLowerCase().includes(q)).slice(0, 25);
    const seen = new Set();
    const stops = [...state.stops.keys()]
      .filter((i) => state.stops[i].t > 0 && state.stops[i].n.toLowerCase().includes(q))
      .sort((a, b) => state.stops[b].t - state.stops[a].t)
      .filter((i) => !seen.has(state.stops[i].n) && seen.add(state.stops[i].n))
      .slice(0, 15);
    if (routes.length) html += `<div class="section-title">Routes</div>` + routes.map(routeItem).join("");
    if (stops.length)
      html += `<div class="section-title">Stops</div>` +
        stops.map((i) => {
          const s = state.stops[i];
          return `<button class="item" data-stop="${i}"><span class="badge" style="background:#e6edf3">STOP</span>
            <span><div class="t">${esc(s.n)}</div><div class="m">${s.r.length} routes · ${s.t} buses a day</div></span></button>`;
        }).join("");
    if (!routes.length && !stops.length) html = `<div class="m" style="color:var(--muted);font-size:13px">No route or stop found.</div>`;
  }
  box.innerHTML = html;
  box.querySelectorAll("[data-route]").forEach((b) => b.addEventListener("click", () => showRoute(state.routes[+b.dataset.route])));
  box.querySelectorAll("[data-stop]").forEach((b) => b.addEventListener("click", () => showStop(+b.dataset.stop)));
}

function routeItem(r) {
  return `<button class="item" data-route="${r.i}">${badge(r)}
    <span><div class="t">${esc(r.f)}</div><div class="m">${esc(state.types[r.y])} · ${r.tr.length} trips a day</div></span></button>`;
}

function showRoute(r) {
  state.selected = { kind: "route", route: r };
  highlightLayer.clearLayers();
  L.polyline(r.parts, { color: "#0f1720", weight: 8, opacity: 0.8, interactive: false }).addTo(highlightLayer);
  L.polyline(r.parts, { color: COLORS[r.y], weight: 4.5, opacity: 1, interactive: false }).addTo(highlightLayer);
  r.s.forEach((si, k) => {
    if (si < 0) return;
    const s = state.stops[si];
    const end = k === 0 || k === r.s.length - 1;
    L.circleMarker(s.c, { radius: end ? 6 : 3.5, color: "#0f1720", weight: 1.5, fillColor: end ? COLORS[r.y] : "#fff", fillOpacity: 1 })
      .bindTooltip(esc(s.n))
      .on("click", () => showStop(si))
      .addTo(highlightLayer);
  });
  map.fitBounds(L.latLngBounds(r.pts), { padding: [40, 40] });

  const now = state.minute;
  const nextIdx = r.tr.findIndex(([s]) => s >= now);
  const d = document.getElementById("detail");
  d.hidden = false;
  d.innerHTML = `<button class="close" aria-label="Close">×</button>
    ${badge(r)}
    <h2>${esc(r.f)}</h2>
    <div class="m" style="color:var(--muted);font-size:13px">${esc(r.n)} · ${esc(state.types[r.y])} · ${r.s.length} stops · about ${Math.round(median(r.tr.map((t) => t[1])))} min end to end</div>
    <div class="section-title">Departures from first stop</div>
    <div class="times">${r.tr.map(([s], k) => `<span class="${k === nextIdx ? "next" : ""}">${fmt(s)}</span>`).join("")}</div>
    <div class="section-title">Stops</div>
    <ol>${r.s.map((si) => (si < 0 ? "" : `<li><button data-stop="${si}">${esc(state.stops[si].n)}</button></li>`)).join("")}</ol>`;
  d.querySelector(".close").addEventListener("click", clearSelection);
  d.querySelectorAll("[data-stop]").forEach((b) => b.addEventListener("click", () => showStop(+b.dataset.stop)));
  d.scrollIntoView({ behavior: "smooth", block: "nearest" });
  updateBuses();
}

function showStop(i) {
  const s = state.stops[i];
  state.selected = { kind: "stop", stop: s };
  highlightLayer.clearLayers();
  L.circleMarker(s.c, { radius: 9, color: "#0f1720", weight: 2, fillColor: "#ffb020", fillOpacity: 1 }).addTo(highlightLayer);
  map.setView(s.c, Math.max(map.getZoom(), 16));

  const variants = [];
  for (const name of s.r) for (const r of state.byName.get(name) || []) variants.push(r);
  const d = document.getElementById("detail");
  d.hidden = false;
  d.innerHTML = `<button class="close" aria-label="Close">×</button>
    <span class="badge" style="background:#e6edf3">STOP</span>
    <h2>${esc(s.n)}</h2>
    <div class="m" style="color:var(--muted);font-size:13px">${s.r.length} routes · ${s.t} buses a day</div>
    <div class="section-title">Routes from here</div>
    ${variants.map(routeItem).join("")}`;
  d.querySelector(".close").addEventListener("click", clearSelection);
  d.querySelectorAll("[data-route]").forEach((b) => b.addEventListener("click", () => showRoute(state.routes[+b.dataset.route])));
  d.scrollIntoView({ behavior: "smooth", block: "nearest" });
  updateBuses();
}

function clearSelection() {
  state.selected = null;
  highlightLayer.clearLayers();
  document.getElementById("detail").hidden = true;
  updateBuses();
}

function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

// ---------- start ----------
async function init() {
  const [rd, stops] = await Promise.all([
    fetch("data/routes.json").then((r) => r.json()),
    fetch("data/stops.json").then((r) => r.json()),
  ]);
  state.types = rd.types;
  state.stops = stops;
  state.routes = rd.routes.map((r, i) => ({ ...r, i, pts: decode(r.g) }));
  for (const r of state.routes) r.parts = splitJumps(r.pts);
  state.types.forEach((_, i) => state.enabled.add(i));
  for (const r of state.routes) {
    if (!state.byName.has(r.n)) state.byName.set(r.n, []);
    state.byName.get(r.n).push(r);
  }

  renderFilters();
  renderResults("");
  drawRoutes();
  updateBuses();
  updateStopVisibility();
  document.getElementById("loading").classList.add("hide");

  map.on("zoomend", updateStopVisibility);
  document.getElementById("search").addEventListener("input", (e) => renderResults(e.target.value));
  document.getElementById("time-slider").addEventListener("input", (e) => {
    state.live = false;
    state.minute = +e.target.value;
    updateBuses();
  });
  document.getElementById("now-btn").addEventListener("click", () => {
    state.live = true;
    updateBuses();
  });
  document.getElementById("panel-toggle").addEventListener("click", () => document.getElementById("panel").classList.toggle("hidden"));
  setInterval(() => state.live && updateBuses(), 2000);
}

init().catch((err) => {
  document.getElementById("loading").textContent = "Could not load data: " + err.message;
});
