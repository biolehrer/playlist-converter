// YouTube Music ohne Login: Suche über die interne API (wie ytmusicapi) und
// Playlist-Link über youtube.com/watch_videos (max. 50 Videos pro Link).
// Beides ist inoffiziell und kann sich ändern.

import { HttpError } from "./spotify-public.js";

const API = "https://music.youtube.com/youtubei/v1/search?alt=json";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0";
// Filter-Parameter aus ytmusicapi (parsers/search.py)
export const PARAMS = {
  songs: "EgWKAQIIAWoMEA4QChADEAQQCRAF",
  videos: "EgWKAQIQAWoMEA4QChADEAQQCRAF",
};
export const MAX_IDS = 50;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function clientVersion(d = new Date()) {
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
  return `1.${ymd}.01.00`;
}

const SEP = /^\s*([•·,&]|and|und)\s*$/i; // Trenner zwischen Feldern und zwischen Künstlern
const DURATION = /^(\d+:)*\d+:\d{2}$/;
const TYPE_WORDS = new Set(["song", "video", "lied", "titel", "single", "ep", "album", "episode"]);

function toSeconds(text) {
  return text.split(":").reduce((acc, p) => acc * 60 + Number(p), 0);
}

function runsOf(col) {
  return col?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
}

function watchEndpoint(r) {
  return r?.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint
    || runsOf(r?.flexColumns?.[0])[0]?.navigationEndpoint?.watchEndpoint
    || null;
}

/** Albumbild in brauchbarer Größe: YouTube-Music-Bilder lassen sich über die Endung skalieren, sonst das Videobild */
export function coverOf(r, videoId) {
  const list = r?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || []
  const url = list.length ? list[list.length - 1].url : ""
  if (/googleusercontent\.com|ggpht\.com/.test(url)) return url.replace(/=w\d+-h\d+[^/]*$/, "=w240-h240-l90-rj")
  if (url) return url
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`
}

/** Ein Suchergebnis (musicResponsiveListItemRenderer) → Track oder null. */
export function parseItem(r) {
  const we = watchEndpoint(r);
  const videoId = r.playlistItemData?.videoId || we?.videoId;
  if (!videoId) return null; // Künstler, Alben, Playlists
  const title = runsOf(r.flexColumns?.[0]).map((x) => x.text).join("");
  const videoType = we?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || "";
  const runs = r.flexColumns.slice(1).flatMap(runsOf).filter((x) => !SEP.test(x.text));
  const artists = [];
  let album = null, durationS = null;
  runs.forEach((run, i) => {
    const text = run.text.trim();
    const browseId = run.navigationEndpoint?.browseEndpoint?.browseId || "";
    if (browseId.startsWith("MPRE") || browseId.includes("release_detail")) album = text;
    else if (browseId) artists.push(text);
    else if (DURATION.test(text)) durationS = toSeconds(text);
    else if (/^\d{4}$/.test(text) || /\d.*(views|aufrufe|plays|wiedergaben)/i.test(text)) { /* Jahr / Aufrufe */ }
    else if (i === 0 && TYPE_WORDS.has(text.toLowerCase())) { /* "Song • …" */ }
    else if (text) artists.push(text);
  });
  return {
    title,
    artists,
    album,
    durationS,
    cover: coverOf(r, videoId),
    id: videoId,
    url: `https://music.youtube.com/watch?v=${videoId}`,
    preferred: videoType === "MUSIC_VIDEO_TYPE_ATV", // offizieller Song statt Musikvideo
    kind: videoType === "MUSIC_VIDEO_TYPE_ATV" ? "song" : "video",
  };
}

/** Sucht alle Ergebnis-Zeilen in der verschachtelten Antwort. */
export function parseSearchResponse(json) {
  const out = [];
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.musicResponsiveListItemRenderer) {
      const t = parseItem(node.musicResponsiveListItemRenderer);
      if (t && !seen.has(t.id)) { seen.add(t.id); out.push(t); }
      return;
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(json?.contents);
  return out;
}

export async function search(query, { filter = "songs", fetch: fetchFn = fetch, limit = 6 } = {}) {
  const q = String(query || "").trim().slice(0, 200);
  if (!q) throw new HttpError("Leere Suche", 400);
  if (!PARAMS[filter]) throw new HttpError("Unbekannter Filter", 400);
  const resp = await fetchFn(API, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": UA,
      origin: "https://music.youtube.com",
      referer: "https://music.youtube.com/",
      cookie: "SOCS=CAI", // Cookie-Abfrage (EU) überspringen
    },
    body: JSON.stringify({
      context: { client: { clientName: "WEB_REMIX", clientVersion: clientVersion(), hl: "de", gl: "DE" }, user: {} },
      query: q,
      params: PARAMS[filter],
    }),
  });
  if (resp.status === 429) throw new HttpError("YouTube Music bremst gerade – kurz warten.", 429);
  if (!resp.ok) throw new HttpError(`YouTube Music antwortet mit ${resp.status}.`, 502);
  return parseSearchResponse(await resp.json()).slice(0, limit);
}

/**
 * Baut aus bis zu 50 Video-IDs einen Playlist-Link. youtube.com/watch_videos leitet auf
 * watch?v=…&list=TLGG… weiter; diese Liste lässt sich in YouTube Music öffnen und speichern.
 */
export async function makeListLink(ids, { fetch: fetchFn = fetch } = {}) {
  const clean = [...new Set(ids)].filter((id) => VIDEO_ID.test(id));
  if (!clean.length) throw new HttpError("Keine gültigen Video-IDs", 400);
  if (clean.length > MAX_IDS) throw new HttpError(`Maximal ${MAX_IDS} Songs pro Link`, 400);
  const fallback = `https://www.youtube.com/watch_videos?video_ids=${clean.join(",")}`;
  try {
    const resp = await fetchFn(fallback, {
      redirect: "manual",
      headers: { "user-agent": UA, cookie: "SOCS=CAI", "accept-language": "de,en;q=0.8" },
    });
    const location = resp.headers.get("location") || "";
    const listId = location.match(/[?&]list=([A-Za-z0-9_-]+)/)?.[1];
    if (listId) {
      return { listId, url: `https://music.youtube.com/watch?v=${clean[0]}&list=${listId}`, fallback, count: clean.length };
    }
  } catch { /* Fallback unten */ }
  return { listId: null, url: fallback, fallback, count: clean.length };
}
