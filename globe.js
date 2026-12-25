"use strict";
const canvas = $("#globe"), ctx = canvas.getContext("2d");
const projection = d3.geoOrthographic().clipAngle(90).precision(0.4);
const path = d3.geoPath(projection, ctx);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const TINY = 3e-5;                      // steradians, about 1,200 km²: drawn as a dot so it can be tapped
let world, coarse, fine, small = [], entries = new Map();
let picked = "380";                     // Italy
let size = 0, zoom = 1, moving = false, settle, frameId, flight;

const regionName = new Intl.DisplayNames("en-GB", { type: "region" });
const keyOf = (f) => (f.id && world.countries[f.id] ? f.id : f.properties.name);
const infoOf = (key) => world.countries[key] ?? [null, []];
const nameOf = (key, f) => (infoOf(key)[0] ? regionName.of(infoOf(key)[0]) : f?.properties.name ?? key).replace(" SAR China", "");
const currencyName = (code) => ref.currencies.find((c) => c.code === code)?.name ?? world.names[code];
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// The base currency has no rate against itself, so it is shown as EUR/USD.
function entry(code) {
  const c = ref.currencies.find((x) => x.code === code);
  if (!c) return null;
  if (code !== base) return build(c);
  const keep = base;
  base = base === "EUR" ? "USD" : "EUR";
  try { return build(c); } finally { base = keep; }
}

/* ---------- drawing ---------- */
let colours;
function readColours() {
  colours = { levels: [css("--land"), ...[1, 2, 3, 4, 5].map((n) => css(`--l${n}`))], sea: css("--sea"), line: css("--bg"), pick: css("--pick"), ink: css("--ink2") };
}
const levelOf = (key) => entries.get(infoOf(key)[1][0])?.level ?? 0;
function draw() {
  frameId = null;
  const scale = canvas.width / size, R = size / 2 - 4;
  projection.translate([size / 2, size / 2]).scale(R * zoom);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath(); ctx.arc(size / 2, size / 2, R, 0, 2 * Math.PI); ctx.clip();
  ctx.fillStyle = colours.sea; ctx.fillRect(0, 0, size, size);
  const features = moving ? coarse : fine, money = infoOf(picked)[1][0], same = [];
  ctx.lineWidth = 0.6; ctx.strokeStyle = colours.line;
  for (const f of features) {
    const key = keyOf(f);
    ctx.beginPath(); path(f);
    ctx.fillStyle = colours.levels[levelOf(key)]; ctx.fill(); ctx.stroke();
    if (key === picked) same.push([f, 2.4]); else if (money && infoOf(key)[1][0] === money) same.push([f, 0.8]);
  }
  ctx.strokeStyle = colours.pick; ctx.lineJoin = "round";
  for (const [f, w] of same.sort((a, b) => a[1] - b[1])) { ctx.beginPath(); path(f); ctx.lineWidth = w; ctx.stroke(); }
  for (const s of small) {
    const p = spot(s);
    if (!p) continue;
    const on = s.key === picked, kin = money && infoOf(s.key)[1][0] === money;
    ctx.beginPath(); ctx.arc(p[0], p[1], on ? 6 : size < 500 ? 2 : 3.2, 0, 2 * Math.PI);
    ctx.fillStyle = colours.levels[levelOf(s.key)]; ctx.fill();
    ctx.lineWidth = on ? 3 : 0.8; ctx.strokeStyle = on || kin ? colours.pick : colours.line; ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(size / 2, size / 2, R, 0, 2 * Math.PI); ctx.lineWidth = 1; ctx.strokeStyle = colours.levels[0]; ctx.stroke();
}
// Screen position of a small country, or null when it is on the far side.
function spot(s) {
  const [l, p] = projection.rotate();
  return d3.geoDistance(s.at, [-l, -p]) < 1.5 ? projection(s.at) : null;
}
function redraw() { frameId ??= requestAnimationFrame(draw); }
// Light map while turning, detailed map once it rests.
function turning() {
  moving = true; redraw();
  clearTimeout(settle);
  settle = setTimeout(() => { moving = false; redraw(); }, 140);
}
function resize() {
  const stage = $(".stage").clientWidth, wide = innerWidth > 760;
  size = Math.floor(Math.min(stage, wide ? Math.max(360, innerHeight - 230) : stage, 760));
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = canvas.height = size * dpr;
  canvas.style.width = canvas.style.height = size + "px";
  redraw();
}

/* ---------- movement ---------- */
function rotateBy(dx, dy) {
  const [l, p] = projection.rotate(), k = 57.3 / (size / 2 * zoom);
  projection.rotate([l + dx * k, Math.max(-90, Math.min(90, p - dy * k))]);
  turning();
}
function setZoom(z) { zoom = Math.max(1, Math.min(8, z)); turning(); }
function flyTo([lon, lat], z = zoom) {
  cancelAnimationFrame(flight);
  const [l, p] = projection.rotate(), z0 = zoom, t0 = performance.now();
  const dl = ((-lon - l) % 360 + 540) % 360 - 180, dp = -lat - p, ms = calm.matches ? 0 : 700;
  const step = (now) => {
    const t = ms ? Math.min(1, Math.max(0, (now - t0) / ms)) : 1, e = t * t * (3 - 2 * t);
    projection.rotate([l + dl * e, p + dp * e]);
    zoom = z0 + (z - z0) * e;
    turning();
    if (t < 1) flight = requestAnimationFrame(step);
  };
  flight = requestAnimationFrame(step);
}
const pointers = new Map();
let travel = 0, speed = [0, 0], lastMove = 0;
canvas.addEventListener("pointerdown", (e) => {
  cancelAnimationFrame(flight);
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (pointers.size === 1) travel = 0;
  speed = [0, 0];
  $("#tip").hidden = true;
});
canvas.addEventListener("pointermove", (e) => {
  const was = pointers.get(e.pointerId);
  if (!was) { if (e.pointerType === "mouse") label(e); return; }
  const now = [e.clientX, e.clientY], dx = now[0] - was[0], dy = now[1] - was[1];
  if (pointers.size === 2) {
    const other = [...pointers].find(([id]) => id !== e.pointerId)[1];
    setZoom(zoom * Math.hypot(now[0] - other[0], now[1] - other[1]) / (Math.hypot(was[0] - other[0], was[1] - other[1]) || 1));
    travel = 99;
  } else {
    travel += Math.abs(dx) + Math.abs(dy);
    if (travel > 6) rotateBy(dx, dy);
    speed = [dx, dy]; lastMove = performance.now();
  }
  pointers.set(e.pointerId, now);
});
function release(e) {
  if (!pointers.delete(e.pointerId) || pointers.size) return;
  if (e.type === "pointerup" && travel <= 6) { const f = at(e); if (f) choose(f, false); return; }
  if (calm.matches || performance.now() - lastMove > 60) return;
  const glide = () => {
    speed = speed.map((v) => v * 0.93);
    if (Math.hypot(...speed) < 0.3) return;
    rotateBy(...speed);
    flight = requestAnimationFrame(glide);
  };
  flight = requestAnimationFrame(glide);
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", () => { $("#tip").hidden = true; });
canvas.addEventListener("wheel", (e) => { e.preventDefault(); setZoom(zoom * Math.exp(-e.deltaY * 0.002)); }, { passive: false });
canvas.addEventListener("keydown", (e) => {
  const move = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[e.key];
  if (move) { e.preventDefault(); rotateBy(...move); }
  if (e.key === "+" || e.key === "=") setZoom(zoom * 1.4);
  if (e.key === "-") setZoom(zoom / 1.4);
});

/* ---------- choosing ---------- */
function at(e) {
  const box = canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
  if (Math.hypot(x - size / 2, y - size / 2) > size / 2 - 4) return null;
  const reach = e.pointerType === "mouse" ? 7 : 15;
  const near = small.map((s) => [spot(s), s]).filter(([p]) => p).map(([p, s]) => [Math.hypot(p[0] - x, p[1] - y), s]).sort((a, b) => a[0] - b[0])[0];
  if (near && near[0] <= reach) return near[1].f;
  const point = projection.invert([x, y]);
  return fine.find((f) => d3.geoContains(f, point)) ?? null;
}
let labelling;
function label(e) {
  if (labelling) return;
  labelling = requestAnimationFrame(() => {
    labelling = null;
    const f = pointers.size ? null : at(e), tip = $("#tip");
    if (!f) { tip.hidden = true; return; }
    const key = keyOf(f), code = infoOf(key)[1][0];
    document.body.append(tip);
    tip.replaceChildren(el("b", {}, nameOf(key, f)), code ? currencyName(code) : "No currency data");
    placeTip(e.clientX, e.clientY - 44);
  });
}
function choose(f, fly) {
  picked = keyOf(f);
  $("#country").value = picked;
  renderCard();
  if (!fly) return redraw();
  const area = d3.geoArea(f);
  flyTo(d3.geoCentroid(f), area < TINY ? Math.max(zoom, 4) : area < 2e-3 ? Math.max(zoom, 2.5) : Math.min(zoom, 1.6));
}
const byKey = (key) => fine.find((f) => keyOf(f) === key);

/* ---------- card ---------- */
function renderCard() {
  const f = byKey(picked), [iso, codes] = infoOf(picked), code = codes[0], name = nameOf(picked, f);
  const head = el("div", { class: "who" }, iso ? flag(iso, "large") : null, el("h2", {}, name));
  if (!code) { $("#card").replaceChildren(head, el("p", { class: "note" }, "No official currency on record here.")); return; }
  const others = fine.filter((x) => keyOf(x) !== picked && infoOf(keyOf(x))[1].includes(code)).sort((a, b) => d3.geoArea(b) - d3.geoArea(a)).map((x) => nameOf(keyOf(x), x));
  const places = [...new Set(others)];      // largest first
  const fact = (k, v) => el("div", {}, el("dt", {}, k), el("dd", {}, v));
  const c = entry(code), body = [];
  if (c) {
    body.push(
      el("p", { class: "sub" }, c.pair),
      el("p", { class: "big n" }, fixed(c.last, c.dp), el("small", { class: dir(c.change) }, `${pct(c.change)} on the day`)),
      el("dl", { class: "facts" },
        fact("Liquidity", c.tier),
        fact("Volume per day", c.total ? money(c.total) : "Not published"),
        fact("Volatility, 20 days", `${fixed(c.vol, 1)}% a year`),
        fact("Last session", mood(c.ratio))),
      el("button", { class: "more", type: "button", onclick: () => show(entry(code)) }, "Charts and details"));
  } else {
    const perEur = market.world?.rates[code], rate = perEur && perEur / market.rates[dates.at(-1)][base];
    body.push(
      el("p", { class: "sub" }, `${base}/${code}`),
      el("p", { class: "big n" }, rate ? fixed(rate, rate >= 1e4 ? 0 : rate >= 100 ? 2 : 4) : "No rate"),
      el("p", { class: "note" }, `Indicative rate${market.world ? `, ${day(market.world.date)}` : ""}. The official and street rates can differ. This currency is outside the 50 tracked here, so there is no volume or liquidity level.`));
  }
  $("#card").replaceChildren(...[head, el("p", { class: "cur" }, currencyName(code)), ...body,
    codes.length > 1 ? el("p", { class: "also" }, `Also legal tender: ${codes.slice(1).map(currencyName).join(", ")}.`) : null,
    places.length ? el("p", { class: "also sub" }, `Also used in ${places.slice(0, 6).join(", ")}${places.length > 6 ? ` and ${places.length - 6} more places` : ""}.`) : null].filter(Boolean));
}

/* ---------- start ---------- */
function render() {
  entries = new Map(ref.currencies.map((c) => [c.code, entry(c.code)]));
  renderCard();
  redraw();
}
async function start() {
  const more = await loadData("data/countries.json", "assets/map/countries-110m.json", "assets/map/countries-50m.json");
  if (!more) return;
  const features = (t) => topojson.feature(t, t.objects.countries).features;
  world = more[0]; coarse = features(more[1]); fine = features(more[2]);
  const seen = new Map();
  for (const f of fine) {
    const key = keyOf(f);
    if (seen.has(key) || !world.countries[key]) continue;
    seen.set(key, nameOf(key, f));
    if (d3.geoArea(f) < TINY) small.push({ key, f, at: d3.geoCentroid(f) });
  }
  $("#country").append(...[...seen].sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => el("option", { value: k }, n)));
  $("#country").value = picked;
  $("#country").addEventListener("change", (e) => choose(byKey(e.target.value), true));
  $("#in").addEventListener("click", () => setZoom(zoom * 1.5));
  $("#out").addEventListener("click", () => setZoom(zoom / 1.5));
  $("#legend").append(...["Very high", "High", "Medium", "Lower", "Very low"].map((t, i) => el("span", {}, el("i", { style: `background:var(--l${5 - i})` }), t)), el("span", {}, el("i", { style: "background:var(--land)" }), "No level"));
  projection.rotate([-12, -38]);
  readColours();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { readColours(); redraw(); });
  addEventListener("resize", resize);
  setUpPage(render);
  resize();
}
start();
