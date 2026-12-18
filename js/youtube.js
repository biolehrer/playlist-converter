// YouTube Data API v3 im Browser. Playlists, die hier angelegt werden,
// erscheinen auch in YouTube Music (gleiche Bibliothek).
//
// Kontingent (Standard je Google-Cloud-Projekt und Tag, Reset 0 Uhr Pazifikzeit ≈ 9 Uhr MEZ):
//   search.list ≈ 100 Aufrufe/Tag · playlistItems.insert 50 Einheiten · Lesen 1 Einheit

import { trackFromYouTube, parseIsoDuration } from "./matching.js";

const API = "https://www.googleapis.com/youtube/v3";
const SCOPE = "https://www.googleapis.com/auth/youtube";
const TOKEN_KEY = "plconv.youtube.token";

export class YouTubeError extends Error {}
export class QuotaError extends YouTubeError {}

export function parsePlaylistId(value) {
  const m = value.match(/[?&]list=([A-Za-z0-9_-]+)/) || value.match(/browse\/(VL[A-Za-z0-9_-]+)/);
  let id = m ? m[1] : /^[A-Za-z0-9_-]{12,}$/.test(value.trim()) ? value.trim() : null;
  if (id?.startsWith("VL")) id = id.slice(2);
  return id;
}

const decoder = document.createElement("textarea");
const decodeHtml = (s) => { decoder.innerHTML = s; return decoder.value; };

export class YouTube {
  constructor(clientId) {
    this.clientId = clientId;
    this.accessToken = null;
    this.expiresAt = 0;
    this.searches = 0; // Zähler für diese Sitzung
    // Token überlebt den Seiten-Neuladen nach dem Spotify-Login (nur dieser Tab, max. 1 h)
    try {
      const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY));
      if (t && t.clientId === clientId && Date.now() < t.expiresAt) Object.assign(this, { accessToken: t.accessToken, expiresAt: t.expiresAt });
    } catch {}
  }

  logout() {
    this.accessToken = null;
    this.expiresAt = 0;
    sessionStorage.removeItem(TOKEN_KEY);
  }

  get loggedIn() { return !!this.accessToken && Date.now() < this.expiresAt; }

  /** Öffnet das Google-Login-Popup. Muss direkt aus einem Klick heraus aufgerufen werden. */
  login() {
    if (!this.clientId) throw new YouTubeError("Google Client ID fehlt (⚙️ Einstellungen).");
    if (!window.google?.accounts?.oauth2) throw new YouTubeError("Google-Login konnte nicht geladen werden (Werbeblocker?).");
    return new Promise((resolve, reject) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: SCOPE,
        callback: (resp) => {
          if (resp.error) return reject(new YouTubeError(`Google-Login fehlgeschlagen: ${resp.error}`));
          this.accessToken = resp.access_token;
          this.expiresAt = Date.now() + (Number(resp.expires_in) - 60) * 1000;
          sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ clientId: this.clientId, accessToken: this.accessToken, expiresAt: this.expiresAt }));
          resolve();
        },
        error_callback: (err) => reject(new YouTubeError(`Google-Login abgebrochen (${err.type}).`)),
      });
      client.requestAccessToken();
    });
  }

  async request(method, path, { params = {}, body } = {}) {
    if (!this.loggedIn) throw new YouTubeError("YouTube-Sitzung abgelaufen – bitte neu verbinden.");
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    for (let attempt = 0; attempt < 4; attempt++) {
      const resp = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${this.accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (resp.ok) return resp.status === 204 ? null : resp.json();
      let reason = "", message = "";
      try { const e = (await resp.json()).error; reason = e?.errors?.[0]?.reason || ""; message = e?.message || ""; } catch {}
      if (reason === "quotaExceeded" || (reason === "rateLimitExceeded" && attempt === 3)) {
        throw new QuotaError("YouTube-Tageslimit erreicht. Es setzt sich um 0 Uhr Pazifikzeit (ca. 9 Uhr bei uns) zurück.");
      }
      if (resp.status >= 500 || reason === "rateLimitExceeded" || reason === "SERVICE_UNAVAILABLE") {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      if (resp.status === 401) { this.accessToken = null; throw new YouTubeError("YouTube-Sitzung abgelaufen – bitte neu verbinden."); }
      if (reason === "playlistNotFound") throw new YouTubeError("Playlist nicht gefunden – ist sie privat?");
      if (reason === "youtubeSignupRequired") throw new YouTubeError("Dein Google-Konto hat noch keinen YouTube-Kanal. Lege einmal auf youtube.com einen an.");
      throw new YouTubeError(`YouTube-Fehler ${resp.status}: ${message || reason}`);
    }
    throw new YouTubeError("YouTube antwortet nicht – bitte später erneut versuchen.");
  }

  /** Lädt Dauer und Kanal für bis zu 50 Videos (1 Einheit). */
  async videoDetails(ids) {
    const out = new Map();
    for (let i = 0; i < ids.length; i += 50) {
      const data = await this.request("GET", "/videos", { params: { part: "snippet,contentDetails", id: ids.slice(i, i + 50).join(","), maxResults: 50 } });
      for (const v of data.items || []) {
        out.set(v.id, { title: v.snippet.title, channel: v.snippet.channelTitle, durationS: parseIsoDuration(v.contentDetails.duration) });
      }
    }
    return out;
  }

  static toTrack(id, d) {
    return { ...trackFromYouTube({ ...d, id }), url: `https://music.youtube.com/watch?v=${id}`, raw: d.title, channel: d.channel };
  }

  async getPlaylist(link, onProgress = () => {}) {
    const id = parsePlaylistId(link);
    if (!id) throw new YouTubeError("Das ist kein gültiger YouTube-(Music-)Playlist-Link.");
    if (id === "LM" || id === "LL") throw new YouTubeError("„Mag ich“-Playlists kann die YouTube-API nicht auslesen. Kopiere die Songs in eine eigene Playlist.");
    const meta = await this.request("GET", "/playlists", { params: { part: "snippet", id } });
    if (!meta.items?.length) throw new YouTubeError("Playlist nicht gefunden – ist sie privat und gehört jemand anderem?");
    const ids = [];
    let pageToken = "";
    do {
      const page = await this.request("GET", "/playlistItems", { params: { part: "contentDetails", playlistId: id, maxResults: 50, ...(pageToken && { pageToken }) } });
      for (const it of page.items || []) ids.push(it.contentDetails.videoId);
      onProgress(ids.length, page.pageInfo?.totalResults);
      pageToken = page.nextPageToken || "";
    } while (pageToken);
    const details = await this.videoDetails(ids);
    const tracks = ids.filter((v) => details.has(v)).map((v) => YouTube.toTrack(v, details.get(v)));
    return { name: meta.items[0].snippet.title, description: meta.items[0].snippet.description || "", tracks, skipped: ids.length - tracks.length };
  }

  async search(track) {
    const q = `${track.artists[0] || ""} ${track.title}`.trim();
    this.searches++;
    const data = await this.request("GET", "/search", { params: { part: "snippet", type: "video", maxResults: 5, q } });
    const ids = (data.items || []).map((i) => i.id.videoId).filter(Boolean);
    if (!ids.length) return [];
    const details = await this.videoDetails(ids);
    return ids.filter((v) => details.has(v)).map((v) => {
      const d = details.get(v);
      return YouTube.toTrack(v, { ...d, title: decodeHtml(d.title) });
    });
  }

  async createPlaylist(name, description) {
    const pl = await this.request("POST", "/playlists", {
      params: { part: "snippet,status" },
      body: { snippet: { title: name.slice(0, 150), description: description.slice(0, 4900) }, status: { privacyStatus: "private" } },
    });
    return pl.id;
  }

  async addToPlaylist(playlistId, videoId) {
    await this.request("POST", "/playlistItems", {
      params: { part: "snippet" },
      body: { snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } },
    });
  }
}
