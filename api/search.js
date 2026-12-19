// GET /api/search?q=<Suche>&filter=songs|videos
import { search } from "../lib/ytmusic-public.js";
import { reply } from "../lib/http.js";

export async function GET(request) {
  const p = new URL(request.url).searchParams;
  return reply(() => search(p.get("q"), { filter: p.get("filter") || "songs" }), 86400);
}
