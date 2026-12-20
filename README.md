# 🎧 Playlist Converter

Überträgt Spotify-Playlists nach **YouTube Music**, ohne Anmeldung und ohne API-Schlüssel.

**👉 https://playlist-converter-bio.vercel.app**

1. Link einer öffentlichen Spotify-Playlist einfügen → **Laden**
2. Treffer prüfen: grün = sicher, gelb = wahrscheinlich, rot = nicht gefunden
3. **Link erstellen** → in YouTube Music öffnen → Warteschlange **speichern**

## Wie es funktioniert

| Schritt | Weg | Login |
|---|---|---|
| Playlist lesen | Spotifys Embed-Seite (`open.spotify.com/embed/playlist/…`) | – |
| Songs suchen | interne Suche von YouTube Music (wie [`ytmusicapi`](https://github.com/sigma67/ytmusicapi)) | – |
| Playlist anlegen | `youtube.com/watch_videos?video_ids=…` → temporäre Liste, die du in YouTube Music speicherst | nur in deiner YouTube-Music-App |

Die Treffer werden bewertet nach Titel (50 %, ohne „Remastered“, „feat.“, „Official Video“ …), Künstler (30 %) und Länge (20 %). Ab 65 % sind sie automatisch angehakt. Offizielle Songs werden gegenüber Musikvideos leicht bevorzugt. Findet die Song-Suche nichts, sucht die App zusätzlich unter den Videos.

Bereits gesuchte Songs merkt sich der Browser (`localStorage`). Ein erneutes Laden derselben Playlist ist also sofort fertig.

## Oberfläche

Liquid Glass über einer Wand aus Albumcovern: Jeder gefundene Song setzt sein Cover an seinen Platz in der Wand, so sieht man den Fortschritt ohne Ladebalken. Ein Tipp auf eine Zeile zeigt alle Treffer; ein falscher lässt sich tauschen oder weglassen.

Die Animationen stammen aus dem [Animations-Archiv](https://github.com/biolehrer/animation_archive) (Momozì 2) und liegen unverändert in `anim/`:

| Wo | Animation |
|---|---|
| Filter Alle / Unsicher / Fehlt | Gelee-Leiste |
| Knopf „In YouTube Music öffnen“ | Randtropfen (bildet sich aus dem Rand, Welle beim Tippen; bei mehreren Teilen fließt er zurück und kommt als nächster Teil wieder) |
| Treffer-Fenster | Fließendes Fenster, Variante Glasstück |
| „So speicherst du’s“ | Weiches Aufklappen |

`npm run build:anim` bündelt sie nach `js/anim.js`. Die Svelte-Teile (Darstellung des Randtropfens, Ablauf des Fensters) sind in `js/edge-drop.js` und `js/glass-window.js` nachgebaut. Bei „Bewegung reduzieren“ springen alle Animationen direkt ans Ziel.

## Grenzen

- **Max. 100 Songs:** Spotifys Embed-Seite liefert nur die ersten 100. Für längere Playlists kannst du optional einen Spotify-App-Zugang hinterlegen (siehe unten).
- **Max. 50 Songs pro Link:** Größere Playlists werden auf mehrere Links verteilt. Speichere alle Teile in dieselbe Playlist.
- **Nur öffentliche Playlists:** Private Spotify-Playlists sind ohne Login nicht lesbar.
- **Inoffiziell:** Suche und Playlist-Link nutzen keine offiziellen Schnittstellen. Ändert YouTube oder Spotify etwas, kann es brechen. Dann bitte ein Issue aufmachen.

## Hosting auf Vercel (kostenlos)

GitHub Pages kann keine Server-Funktionen ausführen. Die App braucht aber drei kleine, weil der Browser Spotify und YouTube nicht direkt abfragen darf. Vercel hostet Seite und Funktionen zusammen, auch aus einem privaten Repo.

1. https://vercel.com → **Sign Up** → *Continue with GitHub*
2. **Add New… → Project** → `playlist-converter` importieren
3. Framework Preset: **Other**, alles andere leer lassen → **Deploy**
4. Fertig. Die Adresse lautet etwa `playlist-converter-xyz.vercel.app`. Jeder Push auf `main` aktualisiert sie automatisch.

### Optional: mehr als 100 Songs

Mit einer Spotify-App (developer.spotify.com, Besitzer braucht Premium) in Vercel unter **Settings → Environment Variables** eintragen:

```
SPOTIFY_CLIENT_ID=…
SPOTIFY_CLIENT_SECRET=…
```

Dann liest der Server Playlists über die offizielle API mit einem App-Token. Für die Nutzer ändert sich nichts, sie melden sich weiterhin nicht an. Klappt das bei einer Playlist nicht, nimmt er automatisch wieder die Embed-Seite.

## Lokal entwickeln

```bash
npm run dev    # → http://127.0.0.1:8000/  (Seite + /api wie auf Vercel)
npm test       # Matching- und Server-Tests, ohne Netzwerk
```

## Aufbau

```
index.html, css/, js/app.js   Oberfläche: laden → suchen → prüfen → Links
js/edge-drop.js               Randtropfen (Vanilla-Port)
js/glass-window.js            Fließendes Fenster, Glasstück (Vanilla-Port)
js/anim.js, anim/             Animations-Archiv, gebündelt / Quellen
js/matching.js                Bewertung der Treffer (auch für Tests)
api/playlist.js               GET /api/playlist?url=…   Spotify-Playlist lesen
api/search.js                 GET /api/search?q=…&filter=songs|videos
api/list.js                   GET /api/list?ids=…       YouTube-Music-Link (≤ 50)
lib/                          Logik der API-Funktionen
dev-server.mjs                lokaler Server
```
