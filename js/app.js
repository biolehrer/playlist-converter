import { loadSettings, saveSettings } from "./config.js";
import { Spotify, SpotifyError, parsePlaylistId as spotifyId, redirectUri } from "./spotify.js";
import { YouTube, QuotaError, parsePlaylistId as youtubeId } from "./youtube.js";
import { bestMatch, THRESHOLD } from "./matching.js";

const $ = (id) => document.getElementById(id);
const CACHE_KEY = "plconv.cache";
const RESUME_KEY = "plconv.resume";
const PENDING_KEY = "plconv.pending";

let settings = loadSettings();
let spotify = new Spotify(settings.spotifyClientId);
let youtube = new YouTube(settings.googleClientId);

const state = {
  dir: localStorage.getItem("plconv.dir") || "s2y",
  playlist: null,
  rows: [], // { source, match, best, score, status, checked }
  running: false,
  stop: false,
};

// ---------- Hilfen ----------

const esc = (s = "") => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtTime = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");
const source = () => (state.dir === "s2y" ? spotify : youtube);
const target = () => (state.dir === "s2y" ? youtube : spotify);
const targetName = () => (state.dir === "s2y" ? "YouTube Music" : "Spotify");

function loadCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { return {}; } }
function saveCache(c) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch { /* voll → egal */ } }

function banner(html, kind = "info") {
  const b = $("banner");
  if (!html) { b.hidden = true; return; }
  b.className = `banner ${kind}`;
  b.innerHTML = html;
  b.hidden = false;
}

function showError(err) {
  console.error(err);
  banner(esc(err.message || String(err)), err instanceof QuotaError ? "warn" : "error");
}

// ---------- Darstellung ----------

function renderAccounts() {
  const set = (btn, ok, name) => {
    btn.classList.toggle("ok", ok);
    btn.querySelector(".lbl").textContent = ok ? `${name} verbunden` : `${name} verbinden`;
  };
  set($("spotifyBtn"), spotify.loggedIn, "Spotify");
  set($("youtubeBtn"), youtube.loggedIn, "YouTube");
}

function renderDirection() {
  document.querySelector(`input[name=dir][value=${state.dir}]`).checked = true;
  $("linkInput").placeholder = state.dir === "s2y"
    ? "https://open.spotify.com/playlist/…"
    : "https://music.youtube.com/playlist?list=…";
  $("quotaHint").textContent = state.dir === "s2y"
    ? "YouTube erlaubt etwa 100 Song-Suchen pro Tag. Größere Playlists gehen über mehrere Tage – Fortschritt wird gespeichert."
    : "Die Playlist muss öffentlich, „nicht gelistet“ oder deine eigene sein.";
  $("transferBtn").textContent = `Playlist in ${targetName()} anlegen`;
}

function rowHtml(r, i) {
  const s = r.source;
  const cand = r.match || r.best;
  let right;
  if (r.status === "pending") right = `<span class="muted">wartet …</span>`;
  else if (r.status === "searching") right = `<span class="muted">sucht …</span>`;
  else if (r.status === "error") right = `<span class="bad">Fehler</span>`;
  else if (!cand) right = `<span class="bad">nicht gefunden</span>`;
  else {
    const title = cand.raw || cand.title;
    const who = cand.channel || cand.artists.join(", ");
    right = `<a href="${esc(cand.url || "#")}" target="_blank" rel="noopener">${esc(title)}</a>
      <small>${esc(who)} ${fmtTime(cand.durationS)}</small>`;
  }
  const pct = r.score ? Math.round(r.score * 100) : 0;
  const cls = !cand ? "none" : r.match ? (r.score >= 0.85 ? "good" : "ok") : "weak";
  const badge = r.status === "done" && cand ? `<span class="badge ${cls}" title="Übereinstimmung">${pct}%</span>` : "";
  return `<li class="track ${r.status} ${cls}" data-i="${i}">
    <input type="checkbox" ${r.checked ? "checked" : ""} ${cand ? "" : "disabled"} aria-label="übernehmen">
    <div class="src"><b>${esc(s.title)}</b><small>${esc(s.artists.join(", "))} ${fmtTime(s.durationS)}</small></div>
    <div class="dst">${right}</div>${badge}</li>`;
}

function renderTracks() {
  const only = $("onlyProblems").checked;
  $("tracks").innerHTML = state.rows
    .map((r, i) => (only && r.match && r.score >= 0.85 ? "" : rowHtml(r, i)))
    .join("");
  renderSummary();
}

function updateRow(i) {
  const li = $("tracks").querySelector(`li[data-i="${i}"]`);
  if (li) li.outerHTML = rowHtml(state.rows[i], i);
  renderSummary();
}

function renderSummary() {
  const done = state.rows.filter((r) => r.status === "done" || r.status === "error").length;
  const found = state.rows.filter((r) => r.match).length;
  const unsure = state.rows.filter((r) => !r.match && r.best && r.status === "done").length;
  const chosen = state.rows.filter((r) => r.checked).length;
  $("summary").textContent = `${found} gefunden · ${unsure} unsicher · ${chosen} ausgewählt`;
  $("progressBar").style.width = state.rows.length ? `${(100 * done) / state.rows.length}%` : "0";
  $("transferCard").hidden = !(done > 0 && !state.running);
  $("transferBtn").disabled = chosen === 0;
}

// ---------- Ablauf ----------

async function loadPlaylist(link) {
  banner("");
  const src = source();
  if (!src.loggedIn) throw new Error(`Bitte zuerst ${state.dir === "s2y" ? "Spotify" : "YouTube"} verbinden.`);
  if (!target().loggedIn) throw new Error(`Bitte zuerst ${targetName() === "Spotify" ? "Spotify" : "YouTube"} verbinden.`);
  $("resultCard").hidden = false;
  $("transferCard").hidden = true;
  $("tracks").innerHTML = "";
  $("transferStatus").textContent = "";
  $("status").textContent = "Lese Playlist …";
  const pl = await src.getPlaylist(link, (n, total) => {
    $("status").textContent = `Lese Playlist … ${n}${total ? ` / ${total}` : ""}`;
  });
  state.playlist = pl;
  state.rows = pl.tracks.map((s) => ({ source: s, match: null, best: null, score: 0, status: "pending", checked: false }));
  $("plName").textContent = `${pl.name} (${pl.tracks.length} Songs)`;
  $("nameInput").value = `${pl.name} (von ${state.dir === "s2y" ? "Spotify" : "YouTube Music"})`;
  if (pl.skipped) banner(`${pl.skipped} Einträge übersprungen (Podcasts, lokale Dateien oder gelöschte Videos).`);
  renderTracks();
  await matchAll();
}

async function matchAll() {
  const cache = loadCache();
  state.running = true;
  state.stop = false;
  $("stopBtn").hidden = false;
  $("transferCard").hidden = true;
  let searched = 0;
  try {
    for (let i = 0; i < state.rows.length; i++) {
      if (state.stop) break;
      const r = state.rows[i];
      if (r.status === "done") continue;
      const key = `${state.dir}|${r.source.id}`;
      if (cache[key]) {
        Object.assign(r, cache[key], { status: "done" });
        r.checked = !!r.match;
        updateRow(i);
        continue;
      }
      r.status = "searching";
      updateRow(i);
      $("status").textContent = `Suche in ${targetName()} … ${i + 1} / ${state.rows.length}`;
      try {
        const cands = await target().search(r.source);
        searched++;
        const { match, best, score } = bestMatch(r.source, cands);
        Object.assign(r, { match, best, score, status: "done", checked: !!match });
        cache[key] = { match, best, score };
        saveCache(cache);
      } catch (err) {
        if (err instanceof QuotaError) { r.status = "pending"; updateRow(i); throw err; }
        r.status = "error";
        console.warn(err);
      }
      updateRow(i);
    }
    const open = state.rows.filter((r) => r.status === "pending").length;
    $("status").textContent = open
      ? `Angehalten – ${open} Songs noch nicht gesucht. „Laden“ setzt fort.`
      : `Fertig. Prüfe gelb/rot markierte Treffer und hake an, was übernommen werden soll.`;
  } catch (err) {
    const open = state.rows.filter((r) => r.status === "pending").length;
    $("status").textContent = `${open} Songs noch offen – morgen mit demselben Link fortsetzen, Gefundenes ist gespeichert.`;
    showError(err);
  } finally {
    state.running = false;
    $("stopBtn").hidden = true;
    renderSummary();
  }
}

async function transfer() {
  const chosen = state.rows.filter((r) => r.checked).map((r) => r.match || r.best);
  const name = $("nameInput").value.trim() || state.playlist.name;
  const desc = `Übertragen mit Playlist Converter aus „${state.playlist.name}“.`;
  $("transferBtn").disabled = true;
  banner("");
  try {
    if (state.dir === "y2s") {
      $("transferStatus").textContent = `Lege Playlist mit ${chosen.length} Songs an …`;
      const url = await spotify.createPlaylist(name, desc, chosen.map((t) => t.id));
      $("transferStatus").innerHTML = `✅ Fertig: <a href="${esc(url)}" target="_blank" rel="noopener">${esc(name)} in Spotify öffnen</a>`;
    } else {
      const playlistId = await youtube.createPlaylist(name, desc);
      await addVideos({ playlistId, name, remaining: chosen.map((t) => t.id), added: 0 });
    }
  } catch (err) {
    showError(err);
    if (!(err instanceof QuotaError)) $("transferStatus").textContent = "";
  } finally {
    $("transferBtn").disabled = false;
  }
}

/** Fügt Videos einzeln hinzu; bei erreichtem Tageslimit wird der Rest zum Fortsetzen gemerkt. */
async function addVideos(job) {
  const total = job.added + job.remaining.length;
  localStorage.setItem(RESUME_KEY, JSON.stringify(job));
  while (job.remaining.length) {
    $("transferStatus").textContent = `Füge hinzu … ${job.added + 1} / ${total}`;
    try {
      await youtube.addToPlaylist(job.playlistId, job.remaining[0]);
    } catch (err) {
      if (err instanceof QuotaError) {
        localStorage.setItem(RESUME_KEY, JSON.stringify(job));
        $("transferStatus").textContent = `${job.added} von ${total} hinzugefügt.`;
        throw new QuotaError(`${err.message} Die restlichen ${job.remaining.length} Songs kannst du danach über das Banner oben hinzufügen.`);
      }
      if (!/videoNotFound|forbidden|404|403/.test(err.message)) throw err;
      console.warn("übersprungen", job.remaining[0], err); // gesperrtes / gelöschtes Video
    }
    job.remaining.shift();
    job.added++;
    localStorage.setItem(RESUME_KEY, JSON.stringify(job));
  }
  localStorage.removeItem(RESUME_KEY);
  const url = `https://music.youtube.com/playlist?list=${job.playlistId}`;
  $("transferStatus").innerHTML = `✅ Fertig: <a href="${esc(url)}" target="_blank" rel="noopener">${esc(job.name)} in YouTube Music öffnen</a> (privat)`;
  banner("");
}

function showResume() {
  let job;
  try { job = JSON.parse(localStorage.getItem(RESUME_KEY)); } catch {}
  if (!job?.remaining?.length) return;
  banner(`Bei „${esc(job.name)}“ fehlen noch ${job.remaining.length} Songs.
    <button id="resumeBtn" class="primary small" type="button">Jetzt hinzufügen</button>
    <button id="dropResumeBtn" class="ghost small" type="button">Verwerfen</button>`, "warn");
  $("resumeBtn").onclick = async () => {
    try {
      if (!youtube.loggedIn) await youtube.login();
      renderAccounts();
      $("transferCard").hidden = false;
      await addVideos(job);
    } catch (err) { showError(err); }
  };
  $("dropResumeBtn").onclick = () => { localStorage.removeItem(RESUME_KEY); banner(""); };
}

// ---------- Ereignisse ----------

document.querySelectorAll("input[name=dir]").forEach((el) =>
  el.addEventListener("change", () => {
    state.dir = el.value;
    localStorage.setItem("plconv.dir", state.dir);
    $("linkInput").value = "";
    $("resultCard").hidden = $("transferCard").hidden = true;
    renderDirection();
  }),
);

$("spotifyBtn").onclick = async () => {
  if (spotify.loggedIn) { if (confirm("Von Spotify abmelden?")) { spotify.logout(); renderAccounts(); } return; }
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ dir: state.dir, link: $("linkInput").value }));
    await spotify.login();
  } catch (err) { showError(err); }
};

$("youtubeBtn").onclick = async () => {
  if (youtube.loggedIn) { if (confirm("Von YouTube abmelden?")) { youtube.logout(); renderAccounts(); } return; }
  try { await youtube.login(); banner(""); } catch (err) { showError(err); }
  renderAccounts();
};

$("loadForm").onsubmit = async (e) => {
  e.preventDefault();
  if (state.running) return;
  const link = $("linkInput").value.trim();
  const ok = state.dir === "s2y" ? spotifyId(link) : youtubeId(link);
  if (!ok) { showError(new Error(`Das sieht nicht nach einem ${state.dir === "s2y" ? "Spotify" : "YouTube-Music"}-Playlist-Link aus.`)); return; }
  $("loadBtn").disabled = true;
  try {
    // Gleicher Link wie vorher → nur fortsetzen statt neu lesen
    if (state.playlist && state.lastLink === link && state.rows.some((r) => r.status === "pending")) await matchAll();
    else { state.lastLink = link; await loadPlaylist(link); }
  } catch (err) {
    showError(err);
    if (!state.rows.length) $("resultCard").hidden = true;
  } finally {
    $("loadBtn").disabled = false;
  }
};

$("stopBtn").onclick = () => { state.stop = true; };
$("onlyProblems").onchange = renderTracks;
$("transferBtn").onclick = transfer;

$("tracks").addEventListener("change", (e) => {
  const li = e.target.closest("li[data-i]");
  if (!li) return;
  state.rows[Number(li.dataset.i)].checked = e.target.checked;
  renderSummary();
});

$("settingsBtn").onclick = () => {
  $("spotifyIdInput").value = settings.spotifyClientId;
  $("googleIdInput").value = settings.googleClientId;
  $("redirectInfo").textContent = `Spotify: ${redirectUri()} · Google: ${location.origin}`;
  $("settings").showModal();
};

$("settings").addEventListener("close", () => {
  if ($("settings").returnValue !== "save") return;
  settings = { spotifyClientId: $("spotifyIdInput").value.trim(), googleClientId: $("googleIdInput").value.trim() };
  saveSettings(settings);
  spotify = new Spotify(settings.spotifyClientId);
  youtube = new YouTube(settings.googleClientId);
  renderAccounts();
  banner("Einstellungen gespeichert.");
});

$("logoutBtn").onclick = () => {
  spotify.logout();
  youtube.logout();
  localStorage.removeItem(CACHE_KEY);
  renderAccounts();
  $("settings").close();
  banner("Abgemeldet, Such-Cache geleert.");
};

// ---------- Start ----------

(async function init() {
  try {
    if (await spotify.handleRedirect()) {
      const pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null");
      sessionStorage.removeItem(PENDING_KEY);
      if (pending) { state.dir = pending.dir; $("linkInput").value = pending.link || ""; }
    }
  } catch (err) { showError(err); }
  renderDirection();
  renderAccounts();
  if (!settings.spotifyClientId || !settings.googleClientId) {
    banner(`Einmalige Einrichtung nötig: Trage unter ⚙️ deine Spotify- und Google-Client-IDs ein.
      <a href="https://github.com/biolehrer/playlist-converter#einrichtung" target="_blank" rel="noopener">Anleitung</a>`, "info");
  } else {
    showResume();
  }
})();

export { THRESHOLD }; // für Debugging in der Konsole
