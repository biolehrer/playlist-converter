// Tests der Server-Logik mit nachgebauten Antworten (kein Netzwerk nötig).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePlaylistId, parseEmbedHtml, getPlaylist } from "../lib/spotify-public.js";
import { parseSearchResponse, search, makeListLink, coverOf, PARAMS } from "../lib/ytmusic-public.js";

const PID = "37i9dQZF1DXcBWIGoYBM5M";
const entity = {
  name: "Today’s Top Hits",
  trackList: [
    { uri: "spotify:track:0VjIjW4GlUZAMYd2vXMi3b", title: "Blinding Lights", subtitle: "The Weeknd", duration: 200040 },
    { uri: "spotify:track:abc", title: "Señorita", subtitle: "Shawn Mendes, Camila Cabello", duration: 190799 },
    { uri: "spotify:episode:xyz", title: "Ein Podcast", subtitle: "Show", duration: 3600000 },
  ],
};
const b64 = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
const nextHtml = (obj) => `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: obj } } } } })}</script></body></html>`;

const fakeFetch = (routes) => async (url, opts = {}) => {
  for (const [pattern, handler] of routes) if (String(url).includes(pattern)) return handler(url, opts);
  throw new Error(`unerwartete Anfrage ${url}`);
};

test("parsePlaylistId: Link, URI, ID, Unsinn", () => {
  assert.equal(parsePlaylistId(`https://open.spotify.com/playlist/${PID}?si=123`), PID);
  assert.equal(parsePlaylistId(`https://open.spotify.com/intl-de/playlist/${PID}`), PID);
  assert.equal(parsePlaylistId(`spotify:playlist:${PID}`), PID);
  assert.equal(parsePlaylistId(PID), PID);
  assert.equal(parsePlaylistId("https://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b"), null);
});

test("parseEmbedHtml: alle drei Seitenvarianten", () => {
  assert.equal(parseEmbedHtml(nextHtml(entity)).name, entity.name);
  assert.equal(parseEmbedHtml(`<html><body><script id="resource" type="text/plain">${b64(entity)}</script></body></html>`).name, entity.name);
  assert.equal(parseEmbedHtml(`<html><body><script id="initial-state" type="text/plain">${b64({ data: { entity } })}</script></body></html>`).trackList.length, 3);
  assert.throws(() => parseEmbedHtml("<html><body>nix</body></html>"), /unbekanntes Format/);
});

test("getPlaylist über Embed: Künstler getrennt, Podcast übersprungen, Dauer in s", async () => {
  const pl = await getPlaylist(`https://open.spotify.com/playlist/${PID}`, {
    fetch: fakeFetch([["/embed/playlist/", async () => new Response(nextHtml(entity))]]),
  });
  assert.equal(pl.tracks.length, 2);
  assert.equal(pl.skipped, 1);
  assert.deepEqual(pl.tracks[1].artists, ["Shawn Mendes", "Camila Cabello"]);
  assert.equal(pl.tracks[0].durationS, 200);
  assert.equal(pl.truncated, false);
  assert.equal(pl.source, "embed");
});

test("getPlaylist: 100 Songs im Embed → truncated", async () => {
  const many = { name: "Groß", trackList: Array.from({ length: 100 }, (_, i) => ({ uri: `spotify:track:${i}`, title: `Song ${i}`, subtitle: "X", duration: 1000 })) };
  const pl = await getPlaylist(PID, { fetch: fakeFetch([["/embed/", async () => new Response(nextHtml(many))]]) });
  assert.equal(pl.truncated, true);
});

test("getPlaylist: mit App-Zugang über API, bei Fehler zurück auf Embed", async () => {
  const env = { SPOTIFY_CLIENT_ID: "id", SPOTIFY_CLIENT_SECRET: "secret" };
  const apiOk = fakeFetch([
    ["/api/token", async () => Response.json({ access_token: "t" })],
    ["/items", async () => Response.json({ items: [{ item: { type: "track", name: "A", artists: [{ name: "B" }], duration_ms: 1000, uri: "spotify:track:a" } }], next: null })],
    [`/playlists/${PID}?fields`, async () => Response.json({ name: "Über API" })],
  ]);
  const viaApi = await getPlaylist(PID, { fetch: apiOk, env });
  assert.equal(viaApi.source, "api");
  assert.equal(viaApi.name, "Über API");

  const apiForbidden = fakeFetch([
    ["/api/token", async () => Response.json({ access_token: "t" })],
    ["api.spotify.com", async () => new Response("{}", { status: 403 })],
    ["/embed/", async () => new Response(nextHtml(entity))],
  ]);
  assert.equal((await getPlaylist(PID, { fetch: apiForbidden, env })).source, "embed");
});

test("getPlaylist: ungültiger Link → 400, private Playlist → 404", async () => {
  await assert.rejects(getPlaylist("hallo"), (e) => e.status === 400);
  await assert.rejects(getPlaylist(PID, { fetch: fakeFetch([["/embed/", async () => new Response("", { status: 404 })]]) }), (e) => e.status === 404);
});

// ---- YouTube Music ----

const run = (text, browseId) => (browseId ? { text, navigationEndpoint: { browseEndpoint: { browseId } } } : { text });
const DOT = { text: " • " };
const item = (videoId, title, col2, type = "MUSIC_VIDEO_TYPE_ATV") => ({
  musicResponsiveListItemRenderer: {
    overlay: { musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: { playNavigationEndpoint: { watchEndpoint: {
      videoId, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: type } },
    } } } } } },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: title, navigationEndpoint: { watchEndpoint: { videoId } } }] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: col2 } } },
    ],
    playlistItemData: { videoId },
  },
});
const searchJson = {
  contents: { tabbedSearchResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [
    { musicShelfRenderer: { contents: [
      item("4NRXx6U8ABQ", "Blinding Lights", [run("The Weeknd", "UC1"), DOT, run("After Hours", "MPREb_x"), DOT, run("3:20")]),
      item("fHI8X4OXluQ", "Blinding Lights (Official Video)", [run("Video"), DOT, run("The Weeknd", "UC1"), DOT, run("1,2 Mrd. Aufrufe"), DOT, run("4:22")], "MUSIC_VIDEO_TYPE_OMV"),
      item("dup00000001", "Señorita", [run("Shawn Mendes", "UC2"), DOT, run("&"), DOT, run("Camila Cabello", "UC3"), DOT, run("3:11")]),
      { musicResponsiveListItemRenderer: { flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: "The Weeknd", navigationEndpoint: { browseEndpoint: { browseId: "UC1" } } }] } } }] } },
    ] } },
  ] } } } }] } },
};

test("parseSearchResponse: Songs, Videos, Künstler/Alben/Dauer, Künstler-Zeilen ignoriert", () => {
  const r = parseSearchResponse(searchJson);
  assert.equal(r.length, 3);
  assert.deepEqual(r[0], {
    title: "Blinding Lights", artists: ["The Weeknd"], album: "After Hours", durationS: 200,
    cover: "https://i.ytimg.com/vi/4NRXx6U8ABQ/mqdefault.jpg",
    id: "4NRXx6U8ABQ", url: "https://music.youtube.com/watch?v=4NRXx6U8ABQ", preferred: true, kind: "song",
  });
  assert.deepEqual(r[1].artists, ["The Weeknd"]); // "Video" und Aufrufe übersprungen
  assert.equal(r[1].durationS, 262);
  assert.equal(r[1].preferred, false);
  assert.deepEqual(r[2].artists, ["Shawn Mendes", "Camila Cabello"]); // "&" ist Trenner, kein Künstler
});

test("search: sendet WEB_REMIX-Kontext mit Song-Filter", async () => {
  let sent;
  const res = await search("The Weeknd Blinding Lights", {
    fetch: async (url, opts) => { sent = { url, body: JSON.parse(opts.body) }; return Response.json(searchJson); },
  });
  assert.match(sent.url, /music\.youtube\.com\/youtubei\/v1\/search/);
  assert.equal(sent.body.context.client.clientName, "WEB_REMIX");
  assert.match(sent.body.context.client.clientVersion, /^1\.\d{8}\.01\.00$/);
  assert.equal(sent.body.params, PARAMS.songs);
  assert.equal(res[0].id, "4NRXx6U8ABQ");
  await assert.rejects(search(""), (e) => e.status === 400);
});

test("makeListLink: liest TLGG-Liste aus der Weiterleitung", async () => {
  const ids = ["4NRXx6U8ABQ", "fHI8X4OXluQ"];
  const ok = await makeListLink(ids, {
    fetch: async (url, opts) => {
      assert.match(url, /watch_videos\?video_ids=4NRXx6U8ABQ,fHI8X4OXluQ/);
      assert.equal(opts.redirect, "manual");
      return new Response(null, { status: 303, headers: { location: "https://www.youtube.com/watch?v=4NRXx6U8ABQ&list=TLGGabc123XYZ_-" } });
    },
  });
  assert.equal(ok.url, "https://music.youtube.com/watch?v=4NRXx6U8ABQ&list=TLGGabc123XYZ_-");
  const fb = await makeListLink(ids, { fetch: async () => { throw new Error("offline"); } });
  assert.equal(fb.listId, null);
  assert.match(fb.url, /watch_videos/);
  await assert.rejects(makeListLink(Array.from({ length: 51 }, (_, i) => `a${String(i).padStart(10, "0")}`)), /Maximal 50/);
  await assert.rejects(makeListLink(["<script>"]), (e) => e.status === 400);
});

test("coverOf: YouTube-Music-Bild hochskaliert, sonst Videobild", () => {
  const r = { thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: "https://lh3.googleusercontent.com/abc=w60-h60-l90-rj" }] } } } };
  assert.equal(coverOf(r, "x"), "https://lh3.googleusercontent.com/abc=w240-h240-l90-rj");
  assert.equal(coverOf({}, "4NRXx6U8ABQ"), "https://i.ytimg.com/vi/4NRXx6U8ABQ/mqdefault.jpg");
});

test("Embed liefert das Playlist-Cover (größtes Bild)", async () => {
  const e = { ...entity, coverArt: { sources: [{ url: "klein", width: 60 }, { url: "gross", width: 640 }] } };
  const pl = await getPlaylist(PID, { fetch: fakeFetch([["/embed/", async () => new Response(nextHtml(e))]]) });
  assert.equal(pl.cover, "gross");
});
