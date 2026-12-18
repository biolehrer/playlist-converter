// Spotify Web API im Browser (Stand Dezember 2026, Personal-Tier).
// Login: Authorization Code mit PKCE – kein Client Secret nötig.
// Neue Endpunkte seit 2026: /playlists/{id}/items, /me/playlists, Suche max. 10 Treffer.

const AUTH_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1";
const SCOPES = "playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public";
const TOKEN_KEY = "plconv.spotify.token";
const SEARCH_LIMIT = 10;

export class SpotifyError extends Error {}

export function redirectUri() {
  return location.origin + location.pathname;
}

export function parsePlaylistId(value) {
  const m = value.match(/playlist[/:]([A-Za-z0-9]{10,})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9]{10,}$/.test(value.trim())) return value.trim();
  return null;
}

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export class Spotify {
  constructor(clientId) {
    this.clientId = clientId;
    try { this.token = JSON.parse(localStorage.getItem(TOKEN_KEY)); } catch { this.token = null; }
  }

  get loggedIn() { return !!this.token?.refresh_token || (this.token && Date.now() < this.token.expires_at); }

  logout() { this.token = null; localStorage.removeItem(TOKEN_KEY); }

  _save(tok) {
    if (!tok.refresh_token && this.token?.refresh_token) tok.refresh_token = this.token.refresh_token;
    tok.expires_at = Date.now() + (tok.expires_in - 60) * 1000;
    this.token = tok;
    localStorage.setItem(TOKEN_KEY, JSON.stringify(tok));
  }

  /** Leitet zum Spotify-Login weiter. */
  async login() {
    if (!this.clientId) throw new SpotifyError("Spotify Client ID fehlt (⚙️ Einstellungen).");
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(64)));
    const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    sessionStorage.setItem("plconv.spotify.pkce", JSON.stringify({ verifier, state }));
    const params = new URLSearchParams({
      client_id: this.clientId, response_type: "code", redirect_uri: redirectUri(),
      code_challenge_method: "S256", code_challenge: challenge, scope: SCOPES, state,
    });
    location.assign(`${AUTH_URL}?${params}`);
  }

  /** Nach der Rückkehr vom Login den Code gegen ein Token tauschen. */
  async handleRedirect() {
    const url = new URL(location.href);
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    if (!code && !error) return false;
    const pkce = JSON.parse(sessionStorage.getItem("plconv.spotify.pkce") || "null");
    sessionStorage.removeItem("plconv.spotify.pkce");
    history.replaceState(null, "", redirectUri());
    if (error) throw new SpotifyError(`Spotify-Login abgebrochen (${error}).`);
    if (!pkce || pkce.state !== url.searchParams.get("state")) throw new SpotifyError("Spotify-Login ungültig – bitte erneut verbinden.");
    const resp = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code", code, redirect_uri: redirectUri(),
        client_id: this.clientId, code_verifier: pkce.verifier,
      }),
    });
    if (!resp.ok) throw new SpotifyError(`Spotify-Token fehlgeschlagen: ${await resp.text()}`);
    this._save(await resp.json());
    return true;
  }

  async _accessToken() {
    if (!this.token) throw new SpotifyError("Bitte zuerst mit Spotify verbinden.");
    if (Date.now() < this.token.expires_at) return this.token.access_token;
    const resp = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: this.token.refresh_token, client_id: this.clientId }),
    });
    if (!resp.ok) { this.logout(); throw new SpotifyError("Spotify-Sitzung abgelaufen – bitte neu verbinden."); }
    this._save(await resp.json());
    return this.token.access_token;
  }

  async request(method, path, { params, body } = {}) {
    const url = new URL(path.startsWith("http") ? path : API + path);
    if (params) for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    for (let attempt = 0; attempt < 6; attempt++) {
      const resp = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${await this._accessToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (resp.status === 429) {
        const wait = Number(resp.headers.get("Retry-After") || 2) + 1;
        if (wait > 120) throw new SpotifyError("Spotify-Kontingent für heute erschöpft – später erneut versuchen.");
        await new Promise((r) => setTimeout(r, wait * 1000));
        continue;
      }
      if (resp.status === 401 && attempt === 0) { this.token.expires_at = 0; continue; }
      if (resp.status >= 500 && attempt < 3) { await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt)); continue; }
      if (resp.status === 403) throw new SpotifyError("Spotify verweigert den Zugriff (403). Ist dein Account in der Spotify-App unter „User Management“ eingetragen?");
      if (resp.status === 404) throw new SpotifyError("Playlist nicht gefunden – ist sie privat oder gehört sie jemand anderem?");
      if (!resp.ok) throw new SpotifyError(`Spotify-Fehler ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
      return resp.status === 204 ? null : resp.json();
    }
    throw new SpotifyError("Spotify antwortet nicht – bitte später erneut versuchen.");
  }

  static toTrack(o) {
    return {
      title: o.name,
      artists: (o.artists || []).map((a) => a.name),
      durationS: o.duration_ms ? Math.round(o.duration_ms / 1000) : null,
      id: o.uri,
      url: o.external_urls?.spotify,
    };
  }

  async getPlaylist(link, onProgress = () => {}) {
    const id = parsePlaylistId(link);
    if (!id) throw new SpotifyError("Das ist kein gültiger Spotify-Playlist-Link.");
    const meta = await this.request("GET", `/playlists/${id}`, { params: { fields: "name,description" } });
    const tracks = [];
    let skipped = 0;
    let page = await this.request("GET", `/playlists/${id}/items`, { params: { limit: 50 } });
    while (page) {
      for (const entry of page.items || []) {
        const o = entry.item || entry.track; // neues Feld "item", altes "track"
        if (!o || (o.type && o.type !== "track") || o.is_local) { skipped++; continue; }
        tracks.push(Spotify.toTrack(o));
      }
      onProgress(tracks.length, page.total);
      page = page.next ? await this.request("GET", page.next) : null;
    }
    return { name: meta.name || "Playlist", description: meta.description || "", tracks, skipped };
  }

  async search(track) {
    const artist = track.artists[0] || "";
    const clean = (s) => s.replace(/["]/g, "");
    const queries = artist
      ? [`track:${clean(track.title)} artist:${clean(artist)}`, `${clean(track.title)} ${clean(artist)}`]
      : [clean(track.title)];
    for (const q of queries) {
      const data = await this.request("GET", "/search", { params: { q, type: "track", limit: SEARCH_LIMIT } });
      const items = (data?.tracks?.items || []).filter(Boolean).map(Spotify.toTrack);
      if (items.length) return items;
    }
    return [];
  }

  async createPlaylist(name, description, uris, isPublic = false) {
    const pl = await this.request("POST", "/me/playlists", {
      body: { name, description: description.slice(0, 300), public: isPublic },
    });
    for (let i = 0; i < uris.length; i += 100) {
      await this.request("POST", `/playlists/${pl.id}/items`, { body: { uris: uris.slice(i, i + 100) } });
    }
    return pl.external_urls?.spotify || `https://open.spotify.com/playlist/${pl.id}`;
  }
}
