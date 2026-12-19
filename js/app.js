import { bestMatch, normalizeTitle, THRESHOLD } from "./matching.js";

const $ = (id) => document.getElementById(id);
const CACHE_KEY = "plconv.cache.v2";
const CHUNK = 50; // YouTube nimmt max. 50 Songs pro Link
const CONCURRENCY = 3;

const state = { playlist: null, rows: [], running: false, stop: false, link: "" };

// ---------- Hilfen ----------

const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtTime = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { return {}; } }
function saveCache(c) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); }
  catch { localStorage.removeItem(CACHE_KEY); } // Speicher voll → Cache verwerfen
}

function banner(html, kind = "info") {
  const b = $("banner");
  if (!html) { b.hidden = true; return; }
  b.className = `banner ${kind}`;
  b.innerHTML = html;
  b.hidden = false;
}

async function api(path, params) {
  const url = `/api/${path}?${new URLSearchParams(params)}`;
  for (let attempt = 0; ; attempt++) {
    let resp;
    try { resp = await fetch(url); }
    catch { throw new Error("Keine Verbindung zum Server."); }
    const data = await resp.json().catch(() => null);
    if (resp.ok && data) return data;
    if (!data) {
      // Kein JSON → die Server-Funktionen fehlen (z. B. GitHub Pages statt Vercel)
      throw new Error(resp.status === 404
        ? "Die Server-Funktionen fehlen. Diese Seite muss über Vercel laufen, nicht über GitHub Pages (siehe README)."
        : `Serverfehler ${resp.status}`);
    }
    if ((resp.status === 429 || resp.status >= 500) && attempt < 3) { await sleep(2000 * (attempt + 1)); continue; }
    const err = new Error(data.error || `Fehler ${resp.status}`);
    err.status = resp.status;
    throw err;
  }
}

// ---------- Darstellung ----------

function rowHtml(r, i) {
  const s = r.source;
  const cand = r.match || r.best;
  let right;
  if (r.status === "pending") right = `<span class="muted">wartet …</span>`;
  else if (r.status === "searching") right = `<span class="muted">sucht …</span>`;
  else if (r.status === "error") right = `<span class="bad">Suche fehlgeschlagen</span>`;
  else if (!cand) right = `<span class="bad">nicht gefunden</span>`;
  else {
    const tag = cand.kind === "video" ? ` <span class="tag">Video</span>` : "";
    right = `<a href="${esc(cand.url)}" target="_blank" rel="noopener">${esc(cand.title)}</a>
      <small>${esc(cand.artists.join(", "))} ${fmtTime(cand.durationS)}${tag}</small>`;
  }
  const pct = Math.round((r.score || 0) * 100);
  const cls = !cand ? "none" : r.match ? (r.score >= 0.85 ? "good" : "ok") : "weak";
  const badge = r.status === "done" && cand ? `<span class="badge ${cls}" title="Übereinstimmung">${pct}%</span>` : "";
  return `<li class="track ${r.status} ${cls}" data-i="${i}">
    <input type="checkbox" ${r.checked ? "checked" : ""} ${cand ? "" : "disabled"} aria-label="übernehmen">
    <div class="src"><b>${esc(s.title)}</b><small>${esc(s.artists.join(", "))} ${fmtTime(s.durationS)}</small></div>
    <div class="dst">${right}</div>${badge}</li>`;
}

function renderTracks() {
  const only = $("onlyProblems").checked;
  $("tracks").innerHTML = state.rows.map((r, i) => (only && r.match && r.score >= 0.85 ? "" : rowHtml(r, i))).join("");
  renderSummary();
}

function updateRow(i) {
  const li = $("tracks").querySelector(`li[data-i="${i}"]`);
  if (li) li.outerHTML = rowHtml(state.rows[i], i);
  renderSummary();
}

function chosen() {
  return state.rows.filter((r) => r.checked).map((r) => r.match || r.best);
}

function renderSummary() {
  const done = state.rows.filter((r) => r.status === "done" || r.status === "error").length;
  const found = state.rows.filter((r) => r.match).length;
  const unsure = state.rows.filter((r) => !r.match && r.best).length;
  const n = chosen().length;
  $("summary").textContent = `${found} gefunden · ${unsure} unsicher · ${n} ausgewählt`;
  $("progressBar").style.width = state.rows.length ? `${(100 * done) / state.rows.length}%` : "0";
  $("saveCard").hidden = !(done > 0 && !state.running);
  $("makeLinksBtn").disabled = n === 0;
  const parts = Math.ceil(n / CHUNK);
  $("makeLinksBtn").textContent = parts > 1 ? `${parts} Links erstellen (je max. ${CHUNK} Songs)` : "Link erstellen";
  $("multiHint").hidden = parts < 2;
}

function invalidateLinks() { $("parts").innerHTML = ""; $("makeLinksBtn").hidden = false; }

// ---------- Ablauf ----------

async function findMatch(source) {
  const q = `${source.artists[0] || ""} ${normalizeTitle(source.title)}`.trim();
  let cands = await api("search", { q, filter: "songs" });
  let result = bestMatch(source, cands);
  if (!result.match) {
    // Manche Songs gibt es nur als Video (Live-Mitschnitte, Remixe, ältere Uploads)
    const videos = await api("search", { q, filter: "videos" });
    cands = [...cands, ...videos.filter((v) => !cands.some((c) => c.id === v.id))];
    result = bestMatch(source, cands);
  }
  return result;
}

async function loadPlaylist(link) {
  banner("");
  invalidateLinks();
  $("resultCard").hidden = false;
  $("saveCard").hidden = true;
  $("tracks").innerHTML = "";
  $("plName").textContent = "Playlist";
  $("status").textContent = "Lese Spotify-Playlist …";
  $("progressBar").style.width = "0";
  const pl = await api("playlist", { url: link });
  if (!pl.tracks.length) throw new Error("Die Playlist ist leer oder enthält nur Podcasts.");
  state.playlist = pl;
  state.link = link;
  state.rows = pl.tracks.map((s) => ({ source: s, match: null, best: null, score: 0, status: "pending", checked: false }));
  $("plName").textContent = `${pl.name} (${pl.tracks.length} Songs)`;
  $("nameInput").value = pl.name;
  const notes = [];
  if (pl.truncated) notes.push("Spotify gibt ohne Anmeldung nur die <b>ersten 100 Songs</b> heraus – längere Playlists werden abgeschnitten.");
  if (pl.skipped) notes.push(`${pl.skipped} Einträge übersprungen (Podcasts oder lokale Dateien).`);
  if (notes.length) banner(notes.join("<br>"), pl.truncated ? "warn" : "info");
  renderTracks();
  await matchAll();
}

async function matchAll() {
  const cache = loadCache();
  state.running = true;
  state.stop = false;
  $("stopBtn").hidden = false;
  $("saveCard").hidden = true;
  let next = 0, finished = 0;
  const total = state.rows.length;

  async function worker() {
    while (!state.stop) {
      const i = next++;
      if (i >= total) return;
      const r = state.rows[i];
      if (r.status === "done") { finished++; continue; }
      const key = r.source.id || `${r.source.artists[0]}|${r.source.title}`;
      if (cache[key]) {
        Object.assign(r, cache[key], { status: "done", checked: !!cache[key].match });
      } else {
        r.status = "searching";
        updateRow(i);
        try {
          const { match, best, score } = await findMatch(r.source);
          Object.assign(r, { match, best, score, status: "done", checked: !!match });
          cache[key] = { match, best, score };
          saveCache(cache);
        } catch (err) {
          r.status = "error";
          r.error = err.message;
          if (err.status === 429) state.stop = true;
        }
      }
      finished++;
      updateRow(i);
      $("status").textContent = `Suche in YouTube Music … ${finished} / ${total}`;
    }
  }

  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    const failed = state.rows.filter((r) => r.status === "error");
    const open = state.rows.filter((r) => r.status === "pending" || r.status === "searching");
    open.forEach((r) => { r.status = "pending"; });
    if (failed.length) {
      banner(`${failed.length} Suchen sind fehlgeschlagen (${esc(failed[0].error)}). „Laden“ versucht sie erneut.`, "warn");
    }
    $("status").textContent = open.length || failed.length
      ? `Angehalten – ${open.length + failed.length} Songs offen. „Laden“ setzt fort.`
      : "Fertig. Prüfe gelb und rot markierte Treffer – anhaken, was mit soll.";
  } finally {
    state.running = false;
    $("stopBtn").hidden = true;
    renderTracks();
  }
}

async function makeLinks() {
  const tracks = chosen();
  const parts = [];
  for (let i = 0; i < tracks.length; i += CHUNK) parts.push(tracks.slice(i, i + CHUNK));
  $("makeLinksBtn").disabled = true;
  $("parts").innerHTML = `<p class="status">Erstelle ${parts.length > 1 ? "Links" : "Link"} …</p>`;
  try {
    const links = [];
    for (const part of parts) links.push(await api("list", { ids: part.map((t) => t.id).join(",") }));
    let from = 1;
    $("parts").innerHTML = links.map((l, i) => {
      const to = from + parts[i].length - 1;
      const label = parts.length > 1 ? `Teil ${i + 1} öffnen · Songs ${from}–${to}` : `In YouTube Music öffnen · ${parts[i].length} Songs`;
      from = to + 1;
      const alt = l.listId ? `<a class="alt" href="${esc(l.fallback)}" target="_blank" rel="noopener">über youtube.com</a>` : "";
      return `<div class="part"><a class="primary wide btnlink" href="${esc(l.url)}" target="_blank" rel="noopener">▶ ${esc(label)}</a>${alt}</div>`;
    }).join("");
    $("makeLinksBtn").hidden = true;
  } catch (err) {
    $("parts").innerHTML = "";
    banner(esc(err.message), "error");
  } finally {
    $("makeLinksBtn").disabled = false;
  }
}

async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    const old = btn.textContent;
    btn.textContent = "Kopiert ✓";
    setTimeout(() => { btn.textContent = old; }, 1500);
  } catch {
    banner("Kopieren nicht erlaubt – bitte manuell markieren.", "warn");
  }
}

// ---------- Ereignisse ----------

$("loadForm").onsubmit = async (e) => {
  e.preventDefault();
  if (state.running) return;
  // Auch eingefügten Teilen-Text wie "Hör mal: https://open.spotify.com/playlist/…" akzeptieren
  const raw = $("linkInput").value.trim();
  const link = (raw.match(/\S*playlist[/:][A-Za-z0-9]{22}\S*/) || [raw])[0];
  $("linkInput").value = link;
  if (!/playlist[/:][A-Za-z0-9]{22}/.test(link)) {
    banner("Das sieht nicht nach einem Spotify-Playlist-Link aus (open.spotify.com/playlist/…).", "error");
    return;
  }
  $("loadBtn").disabled = true;
  try {
    const resume = state.link === link && state.rows.some((r) => r.status !== "done");
    if (resume) {
      state.rows.forEach((r) => { if (r.status === "error") r.status = "pending"; });
      banner("");
      await matchAll();
    } else {
      await loadPlaylist(link);
    }
  } catch (err) {
    banner(esc(err.message), "error");
    if (!state.rows.length) $("resultCard").hidden = true;
    $("status").textContent = "";
  } finally {
    $("loadBtn").disabled = false;
  }
};

$("stopBtn").onclick = () => { state.stop = true; };
$("onlyProblems").onchange = renderTracks;
$("makeLinksBtn").onclick = makeLinks;
$("copyNameBtn").onclick = (e) => copy($("nameInput").value, e.currentTarget);
$("copyListBtn").onclick = (e) => copy(
  chosen().map((t) => `${t.artists.join(", ")} – ${t.title}\n${t.url}`).join("\n\n"),
  e.currentTarget,
);

$("tracks").addEventListener("change", (e) => {
  const li = e.target.closest("li[data-i]");
  if (!li) return;
  state.rows[Number(li.dataset.i)].checked = e.target.checked;
  invalidateLinks();
  renderSummary();
});

if (location.hostname.endsWith("github.io")) {
  banner(`Diese Adresse kann keine Server-Funktionen ausführen, deshalb funktioniert die Suche hier nicht.
    Die App läuft über Vercel – Anleitung im <a href="https://github.com/biolehrer/playlist-converter#hosting-auf-vercel-kostenlos" target="_blank" rel="noopener">README</a>.`, "warn");
}

// Link aus der Adresse übernehmen (z. B. per Teilen-Menü: …/?url=<Spotify-Link>)
const shared = new URLSearchParams(location.search).get("url") || new URLSearchParams(location.search).get("text");
if (shared) {
  const m = shared.match(/https:\/\/open\.spotify\.com\/\S*playlist\/[A-Za-z0-9]{22}\S*/);
  if (m) { $("linkInput").value = m[0]; $("loadForm").requestSubmit(); }
}

export { THRESHOLD };
