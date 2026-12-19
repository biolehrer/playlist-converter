// Gemeinsame JSON-Antwort für die API-Funktionen.
export async function reply(fn, cacheSeconds = 0) {
  try {
    const data = await fn();
    return Response.json(data, {
      headers: cacheSeconds ? { "cache-control": `public, s-maxage=${cacheSeconds}, max-age=60` } : { "cache-control": "no-store" },
    });
  } catch (err) {
    const status = Number(err.status) || 502;
    return Response.json({ error: err.message || "Unbekannter Fehler" }, { status, headers: { "cache-control": "no-store" } });
  }
}
