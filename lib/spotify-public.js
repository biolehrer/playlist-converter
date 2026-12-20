// Liest öffentliche Spotify-Playlists ohne Login.
//
// Standard: Spotifys Embed-Seite (open.spotify.com/embed/playlist/…). Die enthält die
// Playlist als JSON, aber nur die ersten 100 Songs.
// Optional: Sind SPOTIFY_CLIENT_ID und SPOTIFY_CLIENT_SECRET gesetzt, wird zuerst die
// offizielle Web API mit einem App-Token (Client Credentials) versucht – dann ohne 100er-Grenze.
// Schlägt das fehl, geht es automatisch über die Embed-Seite weiter.

const EMBED_LIMIT = 100;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export class HttpError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

export function parsePlaylistId(value = "") {
  const m = String(value).match(/playlist[/:]([A-Za-z0-9]{22})/);
  if (m) return m[1];
  const v = String(value).trim();
  return /^[A-Za-z0-9]{22}$/.test(v) ? v : null;
}

function decodeBase64Utf8(b64) {
  const bin = atob(b64.trim());
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function decodeEntities(s) {
  return s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

/** Holt das Playlist-Objekt ("entity") aus dem HTML der Embed-Seite. Spotify nutzte drei Varianten. */
export function parseEmbedHtml(html) {
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  for (const [, attrs, body] of scripts) {
    try {
      if (/(id|type)="resource"/.test(attrs)) return JSON.parse(decodeBase64Utf8(body));
      if (/(id|type)="initial-state"/.test(attrs)) return JSON.parse(decodeBase64Utf8(body)).data.entity;
      if (/id="__NEXT_DATA__"/.test(attrs)) {
        const entity = JSON.parse(decodeEntities(body)).props?.pageProps?.state?.data?.entity;
        if (entity) return entity;
      }
    } catch { /* nächste Variante probieren */ }
  }
  throw new HttpError("Spotify-Seite hat ein unbekanntes Format – bitte als Issue melden.", 502);
}

function trackFromEmbed(t) {
  const artists = Array.isArray(t.artists) && t.artists.length
    ? t.artists.map((a) => a.name).filter(Boolean)
    : String(t.subtitle || "").split(/,\s*/).map((s) => s.trim()).filter(Boolean);
  const id = t.uri || null;
  return {
    title: t.title || t.name || "",
    artists,
    durationS: t.duration ? Math.round(t.duration / 1000) : null,
    id,
    url: id ? `https://open.spotify.com/track/${id.split(":").pop()}` : null,
  };
}

export async function fromEmbed(playlistId, fetchFn = fetch) {
  const resp = await fetchFn(`https://open.spotify.com/embed/playlist/${playlistId}`, {
    headers: { "user-agent": UA, "accept-language": "de,en;q=0.8" },
  });
  if (resp.status === 404) throw new HttpError("Playlist nicht gefunden – ist sie öffentlich?", 404);
  if (!resp.ok) throw new HttpError(`Spotify antwortet mit ${resp.status}.`, 502);
  const entity = parseEmbedHtml(await resp.text());
  const list = entity.trackList || [];
  const tracks = list.filter((t) => !String(t.uri || "").startsWith("spotify:episode")).map(trackFromEmbed).filter((t) => t.title);
  const art = entity.coverArt?.sources || entity.images || []
  return {
    name: entity.name || entity.title || "Spotify-Playlist",
    cover: [...art].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || null,
    tracks,
    skipped: list.length - tracks.length,
    truncated: list.length >= EMBED_LIMIT,
    source: "embed",
  };
}

export async function fromApi(playlistId, { clientId, clientSecret }, fetchFn = fetch) {
  const tok = await fetchFn("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
    },
    body: "grant_type=client_credentials",
  });
  if (!tok.ok) throw new HttpError("Spotify-App-Token fehlgeschlagen", 502);
  const { access_token } = await tok.json();
  const get = async (url) => {
    const r = await fetchFn(url, { headers: { authorization: `Bearer ${access_token}` } });
    if (!r.ok) throw new HttpError(`Spotify API ${r.status}`, r.status);
    return r.json();
  };
  const meta = await get(`https://api.spotify.com/v1/playlists/${playlistId}?fields=name,images`);
  const tracks = [];
  let skipped = 0;
  let next = `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=50`;
  while (next && tracks.length < 2000) {
    const page = await get(next);
    for (const entry of page.items || []) {
      const o = entry.item || entry.track;
      if (!o || (o.type && o.type !== "track") || o.is_local) { skipped++; continue; }
      tracks.push({
        title: o.name,
        artists: (o.artists || []).map((a) => a.name),
        durationS: o.duration_ms ? Math.round(o.duration_ms / 1000) : null,
        id: o.uri,
        url: o.external_urls?.spotify || null,
      });
    }
    next = page.next;
  }
  return { name: meta.name || "Spotify-Playlist", cover: meta.images?.[0]?.url || null, tracks, skipped, truncated: false, source: "api" };
}

export async function getPlaylist(link, { fetch: fetchFn = fetch, env = {} } = {}) {
  const id = parsePlaylistId(link);
  if (!id) throw new HttpError("Das ist kein gültiger Spotify-Playlist-Link.", 400);
  if (env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET) {
    try {
      return await fromApi(id, { clientId: env.SPOTIFY_CLIENT_ID, clientSecret: env.SPOTIFY_CLIENT_SECRET }, fetchFn);
    } catch { /* z. B. Playlist der API nicht zugänglich → Embed */ }
  }
  return fromEmbed(id, fetchFn);
}
