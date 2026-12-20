import { normalizeTitle, score as scoreOf, THRESHOLD } from "./matching.js";
import { glide, disclose } from "./anim.js";
import { EdgeDrop } from "./edge-drop.js";
import { GlassWindow } from "./glass-window.js";

const $ = (id) => document.getElementById(id);
const CACHE_KEY = "plconv.cache.v3";
const RECENT_KEY = "plconv.recent.v1";
const CHUNK = 50; // YouTube nimmt max. 50 Songs pro Link
const CONCURRENCY = 3;
const SURE = 0.85; // ab hier gilt ein Treffer als sicher

const state = { playlist: null, rows: [], link: "", running: false, stop: false, filter: "all", links: null, linkJob: 0 };

// ---------- Hilfen ----------

const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtTime = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const img = (src) => (src ? `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : "");
const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { localStorage.removeItem(key); } };

let toastTimer = 0;
function toast(html, kind = "info", ms = 6000) {
  const t = $("toast");
  clearTimeout(toastTimer);
  if (!html) { t.hidden = true; return; }
  t.className = `glass toast ${kind}`;
  t.innerHTML = html;
  t.hidden = false;
  if (ms) toastTimer = setTimeout(() => (t.hidden = true), ms);
}

async function api(path, params) {
  const url = `/api/${path}?${new URLSearchParams(params)}`;
  for (let attempt = 0; ; attempt++) {
    let resp;
    try { resp = await fetch(url); } catch { throw new Error("Keine Verbindung zum Server."); }
    const data = await resp.json().catch(() => null);
    if (resp.ok && data) return data;
    if (!data) {
      throw new Error(resp.status === 404
        ? "Die Server-Funktionen fehlen. Diese Seite muss über Vercel laufen, nicht über GitHub Pages."
        : `Serverfehler ${resp.status}`);
    }
    if ((resp.status === 429 || resp.status >= 500) && attempt < 3) { await sleep(2000 * (attempt + 1)); continue; }
    const err = new Error(data.error || `Fehler ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
}

// ---------- Zustand einer Zeile ----------

const picked = (r) => (r.pick == null ? null : r.cands[r.pick]);
function kindOf(r) {
  if (r.status !== "done") return r.status; // pending, searching, error
  const c = picked(r);
  if (!c) return "missing";
  return c.s >= SURE || r.confirmed ? "ok" : "unsure";
}

// ---------- Coverwand ----------

const PALETTE = [["#F2C14E", "#1B3A6B"], ["#E8553D", "#F7E3C4"], ["#1ED760", "#0B2B1A"], ["#7A5CFF", "#FFD1E8"], ["#0F6E66", "#F0B429"], ["#FF3B5C", "#2A0E1A"], ["#E9E4D8", "#C0392B"], ["#2B59C3", "#9BE7FF"], ["#15171C", "#E8E8E8"], ["#F28C28", "#4A1E5A"], ["#B8E986", "#20442A"], ["#D9C5F6", "#3B2A63"]];
const SHAPES = [
  (b) => `radial-gradient(circle at 62% 38%, ${b} 0 26%, transparent 27%)`,
  (b) => `repeating-linear-gradient(135deg, ${b} 0 7px, transparent 7px 16px)`,
  (b) => `linear-gradient(180deg, transparent 56%, ${b} 56%)`,
  (b) => `radial-gradient(circle, transparent 0 20%, ${b} 21% 33%, transparent 34%)`,
  (b) => `radial-gradient(circle at 50% 100%, ${b} 0 42%, transparent 43%)`,
  (b) => `linear-gradient(90deg, ${b} 0 30%, transparent 30%)`,
];
const artCover = (i) => { const [a, b] = PALETTE[(i * 5) % PALETTE.length]; return `${SHAPES[(i * 7 + 3) % SHAPES.length](b)}, ${a}`; };

let wallTiles = [];
function drawStartWall() {
  const wall = $("wall");
  const cols = Math.max(4, Math.ceil((innerWidth * 1.2) / 150));
  wall.style.setProperty("--cols", cols);
  const covers = load(RECENT_KEY, []).flatMap((r) => r.covers || []);
  wall.innerHTML = Array.from({ length: cols * 8 }, (_, i) => {
    const c = covers.length ? covers[i % covers.length] : null;
    return c ? `<div class="tile">${img(c)}</div>` : `<div class="tile" style="background:${artCover(i)}"></div>`;
  }).join("");
  wallTiles = [];
}

function drawRunWall() {
  const wall = $("wall");
  const n = state.rows.length;
  const W = innerWidth - 12;
  const H = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--wall-h")) / 100 * innerHeight || 360;
  let cols = Math.max(4, Math.ceil(Math.sqrt((n * W) / H)));
  while (cols < 24 && Math.ceil(n / cols) * (W / cols) > H + W / cols) cols++;
  wall.style.setProperty("--cols", cols);
  wall.innerHTML = state.rows.map(() => `<div class="tile"></div>`).join("");
  wallTiles = [...wall.children];
  state.rows.forEach((_, i) => updateTile(i));
}

function updateTile(i) {
  const t = wallTiles[i];
  if (!t) return;
  const r = state.rows[i];
  const k = kindOf(r);
  const c = picked(r);
  t.className = `tile ${k === "ok" || k === "unsure" ? "found" : k}`;
  const src = c?.cover || "";
  if (src && t.dataset.src !== src) {
    t.dataset.src = src;
    t.innerHTML = img(src);
    t.firstChild?.animate?.([{ opacity: 0, transform: "scale(0.6)" }, { opacity: 1, transform: "scale(1)" }], { duration: 420, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)" });
  } else if (!src && t.dataset.src) {
    delete t.dataset.src;
    t.innerHTML = "";
  }
}

// ---------- Liste ----------

function rowHtml(r, i) {
  const k = kindOf(r);
  const c = picked(r) || r.cands[0];
  const meta = `${esc(r.source.artists.join(", "))}${r.source.durationS ? ` · ${fmtTime(r.source.durationS)}` : ""}`;
  const score = {
    pending: `<span class="score wait">wartet</span>`,
    searching: `<span class="score wait">sucht …</span>`,
    error: `<span class="score bad">Fehler</span>`,
    missing: `<span class="score bad">fehlt</span>`,
    ok: `<span class="score good">${Math.round((picked(r)?.s || 1) * 100)} %</span>`,
    unsure: `<span class="score warn">${Math.round((picked(r)?.s || 0) * 100)} %</span>`,
  }[k];
  const tag = picked(r)?.kind === "video" ? `<span class="tag">Video</span>` : "";
  return `<li data-i="${i}"><button class="row" type="button" ${k === "pending" || k === "searching" ? "disabled" : ""} aria-label="${esc(r.source.title)}: Treffer ansehen">
    <span class="cov">${k === "missing" ? "" : img(c?.cover)}</span>
    <span class="txt"><b>${esc(r.source.title)}</b><small>${meta}${tag}</small></span>${score}</button></li>`;
}

const visible = (r) => state.filter === "all" || kindOf(r) === state.filter;

function renderList() {
  const html = state.rows.map((r, i) => (visible(r) ? rowHtml(r, i) : "")).join("");
  $("tracks").innerHTML = html;
  $("emptyNote").hidden = !!html || state.running;
  renderCounts();
}

function updateRow(i) {
  const li = $("tracks").querySelector(`li[data-i="${i}"]`);
  const r = state.rows[i];
  if (li && visible(r)) li.outerHTML = rowHtml(r, i);
  else if (li || visible(r)) renderList();
  updateTile(i);
  renderCounts();
}

function renderCounts() {
  const rows = state.rows;
  const done = rows.filter((r) => r.status === "done" || r.status === "error").length;
  const found = rows.filter((r) => picked(r)).length;
  const unsure = rows.filter((r) => kindOf(r) === "unsure").length;
  const missing = rows.filter((r) => kindOf(r) === "missing").length;
  $("foundN").textContent = found;
  $("totalN").textContent = `/ ${rows.length}`;
  $("nUnsure").textContent = unsure ? `· ${unsure}` : "";
  $("nMissing").textContent = missing ? `· ${missing}` : "";
  const finished = !state.running && done === rows.length && rows.length > 0;
  $("statusText").textContent = state.running ? "gefunden · sucht weiter" : done < rows.length ? "angehalten" : "";
  document.querySelector(".count").hidden = finished;
  $("doneTitle").hidden = !finished;
  $("doneText").hidden = !finished;
  $("howto").hidden = !finished || found === 0;
  if (finished) {
    $("doneTitle").innerHTML = found === rows.length ? `Alle ${rows.length} Songs<br>gefunden.` : `${found} von ${rows.length} Songs<br>gefunden.`;
    $("doneText").textContent = unsure
      ? `${unsure} ${unsure === 1 ? "Treffer ist" : "Treffer sind"} unsicher – antippen zum Prüfen.`
      : missing ? `${missing} ${missing === 1 ? "Song fehlt" : "Songs fehlen"}. Antippen, um es selbst zu versuchen.` : "Bereit für YouTube Music.";
  }
}

// ---------- Suche ----------

async function findCands(source) {
  const q = `${source.artists[0] || ""} ${normalizeTitle(source.title)}`.trim();
  const rank = (list) => list.map((c) => ({ ...c, s: scoreOf(source, c) })).sort((a, b) => b.s - a.s);
  let cands = rank(await api("search", { q, filter: "songs" }));
  if (!cands.length || cands[0].s < THRESHOLD) {
    // manche Songs gibt es nur als Video (Live-Mitschnitte, Remixe, ältere Uploads)
    const videos = await api("search", { q, filter: "videos" });
    cands = rank([...cands, ...videos.filter((v) => !cands.some((c) => c.id === v.id))]);
  }
  return cands.filter((c) => c.s >= 0.3).slice(0, 4);
}

function setMode(mode) {
  document.body.dataset.mode = mode;
  $("start").hidden = mode !== "start";
  $("run").hidden = mode !== "run";
  if (mode === "start") { drop.set(null); drawStartWall(); renderRecent(); }
  scrollTo({ top: 0 });
}

async function loadPlaylist(link) {
  toast("");
  setMode("run");
  state.links = null;
  drop.set(null);
  $("plTitle").textContent = "Lese Playlist …";
  $("plCount").textContent = "";
  state.rows = [];
  $("tracks").innerHTML = "";
  renderCounts();
  $("statusText").textContent = "lese Spotify-Playlist …";
  const pl = await api("playlist", { url: link });
  if (!pl.tracks.length) throw new Error("Die Playlist ist leer oder enthält nur Podcasts.");
  state.playlist = pl;
  state.link = link;
  state.rows = pl.tracks.map((s) => ({ source: s, cands: [], pick: null, status: "pending", confirmed: false }));
  $("plTitle").textContent = pl.name;
  $("plCount").textContent = pl.tracks.length;
  document.title = `${pl.name} · Playlist Converter`;
  const notes = [];
  if (pl.truncated) notes.push("Spotify gibt ohne Anmeldung nur die <b>ersten 100 Songs</b> heraus.");
  if (pl.skipped) notes.push(`${pl.skipped} Einträge übersprungen (Podcasts oder lokale Dateien).`);
  if (notes.length) toast(notes.join("<br>"), "info", 8000);
  drawRunWall();
  renderList();
  await matchAll();
}

async function matchAll() {
  const cache = load(CACHE_KEY, {});
  state.running = true;
  state.stop = false;
  renderCounts();
  let next = 0;
  const total = state.rows.length;
  async function worker() {
    while (!state.stop) {
      const i = next++;
      if (i >= total) return;
      const r = state.rows[i];
      if (r.status === "done") continue;
      const key = r.source.id || `${r.source.artists[0]}|${r.source.title}`;
      if (cache[key]) {
        Object.assign(r, cache[key], { status: "done" });
      } else {
        r.status = "searching";
        updateRow(i);
        try {
          r.cands = await findCands(r.source);
          r.pick = r.cands[0] && r.cands[0].s >= THRESHOLD ? 0 : null;
          r.status = "done";
          cache[key] = { cands: r.cands, pick: r.pick, confirmed: false };
          save(CACHE_KEY, trimCache(cache));
        } catch (err) {
          r.status = "error";
          r.error = err.message;
          if (err.status === 429) state.stop = true;
        }
      }
      updateRow(i);
    }
  }
  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  } finally {
    state.running = false;
    state.rows.forEach((r) => { if (r.status === "searching") r.status = "pending"; });
    const failed = state.rows.filter((r) => r.status === "error");
    if (failed.length) toast(`${failed.length} Suchen sind fehlgeschlagen (${esc(failed[0].error)}). Antippen der Zeile versucht es erneut.`, "error", 9000);
    renderList();
    state.rows.forEach((_, i) => updateTile(i));
    remember();
    refreshLinks();
  }
}

function trimCache(cache) {
  const keys = Object.keys(cache);
  if (keys.length > 3000) keys.slice(0, keys.length - 3000).forEach((k) => delete cache[k]);
  return cache;
}

function storeRow(r) {
  const cache = load(CACHE_KEY, {});
  const key = r.source.id || `${r.source.artists[0]}|${r.source.title}`;
  cache[key] = { cands: r.cands, pick: r.pick, confirmed: r.confirmed };
  save(CACHE_KEY, cache);
}

// ---------- Zuletzt ----------

function remember() {
  const pl = state.playlist;
  if (!pl) return;
  const found = state.rows.filter((r) => picked(r));
  const entry = { link: state.link, name: pl.name, n: state.rows.length, found: found.length, cover: pl.cover || found[0] && picked(found[0]).cover, covers: found.slice(0, 32).map((r) => picked(r).cover).filter(Boolean) };
  const list = load(RECENT_KEY, []).filter((e) => e.link !== state.link);
  save(RECENT_KEY, [entry, ...list].slice(0, 4));
}

function renderRecent() {
  const list = load(RECENT_KEY, []);
  $("recent").innerHTML = list.slice(0, 2).map((e, i) => `<li><button type="button" data-recent="${i}">
    <span class="cov">${img(e.cover)}</span>
    <span class="txt"><b>${esc(e.name)}</b><small>Zuletzt · ${e.found} von ${e.n} Songs</small></span>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="color:var(--dim)"><path d="M9 6l6 6-6 6"/></svg></button></li>`).join("");
}

// ---------- Links und Randtropfen ----------

const PLAY = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>`;
let linkTimer = 0;

function refreshLinks() {
  clearTimeout(linkTimer);
  state.links = null;
  const done = state.rows.length && !state.running && state.rows.every((r) => r.status === "done" || r.status === "error");
  const ids = state.rows.map(picked).filter(Boolean).map((c) => c.id);
  if (!done || !ids.length) { drop.set(null); return; }
  const job = ++state.linkJob;
  linkTimer = setTimeout(async () => {
    try {
      const parts = [];
      for (let i = 0; i < ids.length; i += CHUNK) parts.push(ids.slice(i, i + CHUNK));
      const links = [];
      for (const p of parts) links.push(await api("list", { ids: p.join(",") }));
      if (job !== state.linkJob) return;
      state.links = links.map((l, i) => ({ ...l, n: parts[i].length }));
      state.next = 0;
      $("howtoParts").hidden = links.length < 2;
      showDrop();
    } catch (err) {
      if (job === state.linkJob) toast(esc(err.message), "error");
    }
  }, 250);
}

function showDrop() {
  const links = state.links;
  if (!links?.length) return drop.set(null);
  const i = state.next % links.length;
  const many = links.length > 1;
  const label = many ? `Teil ${i + 1} von ${links.length} öffnen` : "In YouTube Music öffnen";
  drop.set({
    html: `${PLAY}<span>${label}</span>${many ? `<small>${links[i].n} Songs</small>` : ""}`,
    label: `${label} (${links[i].n} Songs)`,
    href: links[i].url,
    again: !many,
    onTap: () => {
      navigator.clipboard?.writeText(state.playlist?.name || "").catch(() => {});
      if (many) { state.next = i + 1; showDrop(); }
    },
  });
}

// ---------- Treffer-Fenster ----------

function fillWindow(win, r, i) {
  let sel = r.pick ?? (r.cands.length ? 0 : null);
  const src = r.source;
  const opts = r.cands.map((c, k) => `<button class="opt" type="button" role="radio" aria-checked="${k === sel}" data-k="${k}" ${k === (sel ?? 0) ? "data-autofocus" : ""}>
      <span class="cov">${img(c.cover)}</span>
      <span class="txt"><b>${esc(c.title)}</b><small>${c.kind === "video" ? "Video" : "Song"} · ${esc(c.artists.join(", "))}${c.durationS ? ` · ${fmtTime(c.durationS)}` : ""}</small></span>
      <span class="score ${c.s >= SURE ? "good" : c.s >= THRESHOLD ? "warn" : "bad"}">${Math.round(c.s * 100)} %</span></button>`).join("");
  const q = encodeURIComponent(`${src.artists[0] || ""} ${src.title}`);
  win.innerHTML = `<div class="alt-src"><span class="cov">${img(picked(r)?.cover || r.cands[0]?.cover)}</span>
      <div><div class="kicker">SPOTIFY</div><h2 id="altTitle">${esc(src.title)}</h2><p>${esc(src.artists.join(", "))}${src.durationS ? ` · ${fmtTime(src.durationS)}` : ""}</p></div></div>
    ${r.status === "error" ? `<p class="alt-none">Die Suche ist fehlgeschlagen. <button class="chip" type="button" data-retry>Erneut suchen</button></p>` : ""}
    ${r.cands.length ? `<div class="opts" role="radiogroup" aria-label="Treffer in YouTube Music">${opts}</div>` : r.status !== "error" ? `<p class="alt-none">Kein passender Treffer gefunden. <a href="https://music.youtube.com/search?q=${q}" target="_blank" rel="noopener">In YouTube Music suchen</a></p>` : ""}
    <div class="alt-actions"><button class="skip" type="button" data-skip>Weglassen</button><button class="take" type="button" data-take ${r.cands.length ? "" : "disabled"}>Übernehmen</button></div>`;
  win.onclick = async (e) => {
    const opt = e.target.closest(".opt");
    if (opt) {
      sel = Number(opt.dataset.k);
      win.querySelectorAll(".opt").forEach((o) => o.setAttribute("aria-checked", String(o === opt)));
      return;
    }
    if (e.target.closest("[data-take]")) choose(i, sel);
    else if (e.target.closest("[data-skip]")) choose(i, null);
    else if (e.target.closest("[data-retry]")) { await glass.close(); retry(i); }
  };
}

async function choose(i, pick) {
  const r = state.rows[i];
  r.pick = pick;
  r.confirmed = true;
  storeRow(r);
  await glass.close();
  updateRow(i);
  remember();
  refreshLinks();
}

async function retry(i) {
  const r = state.rows[i];
  r.status = "searching";
  updateRow(i);
  try {
    r.cands = await findCands(r.source);
    r.pick = r.cands[0] && r.cands[0].s >= THRESHOLD ? 0 : null;
    r.status = "done";
    storeRow(r);
  } catch (err) {
    r.status = "error";
    r.error = err.message;
    toast(esc(err.message), "error");
  }
  updateRow(i);
  refreshLinks();
}

// ---------- Start ----------

const drop = new EdgeDrop($("dropHost"), { height: 60, gap: 16, bottom: 22 });
const glass = new GlassWindow($("altWin"), { layer: $("genie"), scrim: $("scrim") });
glide($("filter"));
disclose($("howto"));

function extractLink(text) {
  const m = String(text || "").match(/\S*playlist[/:][A-Za-z0-9]{22}\S*/);
  return m ? m[0] : null;
}

async function start(link) {
  if (state.running) { state.stop = true; await sleep(50); }
  $("loadBtn").disabled = true;
  history.pushState({ run: true }, "", `?url=${encodeURIComponent(link)}`);
  try {
    await loadPlaylist(link);
  } catch (err) {
    toast(esc(err.message), "error");
    if (!state.rows.length) { history.replaceState(null, "", "./"); setMode("start"); }
  } finally {
    $("loadBtn").disabled = false;
  }
}

$("loadForm").onsubmit = (e) => {
  e.preventDefault();
  const link = extractLink($("linkInput").value);
  if (!link) return toast("Das sieht nicht nach einem Spotify-Playlist-Link aus (open.spotify.com/playlist/…).", "error");
  $("linkInput").value = link;
  start(link);
};

$("pasteBtn").onclick = async () => {
  try {
    const link = extractLink(await navigator.clipboard.readText());
    if (link) { $("linkInput").value = link; start(link); }
    else toast("In der Zwischenablage ist kein Spotify-Playlist-Link.");
  } catch {
    $("linkInput").focus();
    toast("Einfügen nicht erlaubt – lange ins Feld tippen und „Einfügen“ wählen.");
  }
};

$("recent").onclick = (e) => {
  const b = e.target.closest("[data-recent]");
  if (b) start(load(RECENT_KEY, [])[Number(b.dataset.recent)].link);
};

$("backBtn").onclick = () => history.back();
addEventListener("popstate", () => {
  if (!new URLSearchParams(location.search).get("url")) { state.stop = true; glass.close(); setMode("start"); }
});

$("filter").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-filter]");
  if (!b) return;
  state.filter = b.dataset.filter;
  $("filter").querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  renderList();
});

$("tracks").addEventListener("click", (e) => {
  const b = e.target.closest(".row");
  if (!b || b.disabled) return;
  const i = Number(b.closest("li").dataset.i);
  glass.open(b, (win) => fillWindow(win, state.rows[i], i));
});
$("scrim").onclick = () => glass.close();
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("altWin").hidden) glass.close(); });

$("copyListBtn").onclick = async (e) => {
  const text = state.rows.map(picked).filter(Boolean).map((t) => `${t.artists.join(", ")} – ${t.title}\n${t.url}`).join("\n\n");
  try { await navigator.clipboard.writeText(text); e.target.textContent = "Kopiert ✓"; setTimeout(() => (e.target.textContent = "Songliste kopieren"), 1500); }
  catch { toast("Kopieren nicht erlaubt."); }
};

let resizeTimer = 0;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => (document.body.dataset.mode === "run" ? drawRunWall() : drawStartWall()), 150);
});

if (location.hostname.endsWith("github.io")) {
  toast(`Diese Adresse kann keine Server-Funktionen ausführen. Die App läuft unter <a href="https://playlist-converter-bio.vercel.app">playlist-converter-bio.vercel.app</a>.`, "error", 0);
}

// Link aus der Adresse (Teilen-Menü: …/?url=<Spotify-Link> oder ?text=…)
const params = new URLSearchParams(location.search);
const shared = extractLink(params.get("url") || params.get("text"));
setMode("start");
if (shared) { $("linkInput").value = shared; history.replaceState(null, "", "./"); start(shared); }
