"use strict";
let list = [], sort = "volume", region = "";

/* ---------- main view ---------- */
function render() {
  const all = ref.currencies.filter((c) => c.code !== base).map(build);
  list = all.filter((c) => !region || c.region === region);
  const by = {
    volume: (a, b) => (b.total ?? -1) - (a.total ?? -1),
    move: (a, b) => Math.abs(b.change) - Math.abs(a.change),
    vol: (a, b) => b.vol - a.vol,
    activity: (a, b) => (b.ratio ?? -1) - (a.ratio ?? -1),
  }[sort];
  list.sort(by);
  const top = Math.max(...all.map((c) => c.total ?? 0));

  const strongest = list.reduce((a, b) => (b.strength > a.strength ? b : a));
  const weakest = list.reduce((a, b) => (b.strength < a.strength ? b : a));
  const eurusd = all.find((c) => c.key === "EURUSD");
  $("#tiles").replaceChildren(
    tile(`Strongest vs ${base}`, [flag(strongest.code), `${strongest.name} ${pct(strongest.strength)}`], strongest.pair),
    tile(`Weakest vs ${base}`, [flag(weakest.code), `${weakest.name} ${pct(weakest.strength)}`], weakest.pair),
    tile("EUR/USD activity", [mood(eurusd.ratio)], `Reported derivatives, ${day(eurusd.now.d)}`),
  );
  $("#rows").replaceChildren(...list.map((c) => el("tr", { onclick: () => show(c) },
    el("td", { class: "c-pair" }, el("button", { class: "pair", type: "button" }, flag(c.code),
      el("span", {}, el("b", {}, c.name), el("span", { class: "sub" }, c.pair, c.ndf ? el("span", { class: "tag" }, "NDF") : null)))),
    el("td", { class: "num c-rate" }, el("span", { class: "rate" }, fixed(c.last, c.dp))),
    el("td", { class: `num c-move ${dir(c.change)}` }, pct(c.change)),
    el("td", { class: "c-spark" }, spark(c.series.slice(-65))),
    c.total == null ? el("td", { class: "c-vol sub" }, "Volume not published")
      : el("td", { class: "c-vol n" }, money(c.total), el("span", { class: "unit" }, " a day"), el("div", { class: "sub" }, c.direct ? `${money(c.direct)} vs ${base}` : el("span", { class: "na" }, `vs ${base} not published`)), el("div", { class: "bar", style: `width:${c.total / top * 100}%` })),
    c.level ? el("td", { class: "c-liq" }, dots(c.level), c.tier, el("span", { class: "unit" }, " liquidity")) : el("td", { class: "c-liq sub" }, "No liquidity level"),
    el("td", { class: "c-act" }, el("div", { class: "n" }, mood(c.ratio)), el("div", { class: "sub n" }, c.now.v ? `${money(c.now.v)} reported` : "None reported")),
  )));
}
const tile = (label, value, sub) => el("div", { class: "tile" }, el("span", { class: "sub" }, label), el("b", { class: "n" }, ...value), el("span", { class: "sub" }, sub));
async function start() {
  if (!await loadData()) return;
  for (const r of [...new Set(ref.currencies.map((c) => c.region))].sort()) $("#region").append(el("option", { value: r }, r));
  $("#region").addEventListener("change", (e) => { region = e.target.value; render(); });
  $("#sort").addEventListener("change", (e) => { sort = e.target.value; render(); });
  setUpPage(render);
}
start();
