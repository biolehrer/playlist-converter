// GET /api/list?ids=<videoId,videoId,…> (max. 50) → Playlist-Link für YouTube Music
import { makeListLink } from "../lib/ytmusic-public.js";
import { reply } from "../lib/http.js";

export async function GET(request) {
  const ids = (new URL(request.url).searchParams.get("ids") || "").split(",").filter(Boolean);
  return reply(() => makeListLink(ids), 0);
}
