// GET /api/playlist?url=<Spotify-Playlist-Link>
import { getPlaylist } from "../lib/spotify-public.js";
import { reply } from "../lib/http.js";

export async function GET(request) {
  const url = new URL(request.url).searchParams.get("url") || "";
  return reply(() => getPlaylist(url, { env: globalThis.process?.env || {} }), 300);
}
