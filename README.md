# Playlist Converter

Überträgt Playlists zwischen **Spotify** und **YouTube Music**: Link einfügen, Playlist wird ausgelesen, jeder Song auf der anderen Plattform gesucht und als neue Playlist in deinem eigenen Account angelegt.

> 🚧 In Arbeit – noch nicht lauffähig.

## Wie es funktioniert

Spotify und YouTube Music haben getrennte Kataloge, eine direkte Kopie ist daher nicht möglich. Stattdessen:

1. **Auslesen** – Titel, Künstler und Länge jedes Songs über die API der Quell-Plattform holen.
2. **Zuordnen** – auf der Ziel-Plattform nach „Titel + Künstler“ suchen und den besten Treffer per Punktwert wählen (Titel 50 %, Künstler 30 %, Länge 20 %). Remaster-, „feat.“- und „Official Video“-Zusätze werden vorher herausgefiltert.
3. **Anlegen** – neue Playlist im eigenen Account erstellen, nicht gefundene Songs am Ende auflisten.

## Technik

- Python ≥ 3.10
- Spotify: Web API (Stand 2026, Endpunkte `/playlists/{id}/items` und `/me/playlists`), Login per OAuth PKCE – benötigt eine eigene App im Spotify Developer Dashboard (App-Besitzer braucht Premium)
- YouTube Music: [`ytmusicapi`](https://github.com/sigma67/ytmusicapi) (inoffiziell), Login über Browser-Header (`browser.json`)

## Projektstruktur

```
src/playlist_converter/
  models.py     # Track, Playlist, MatchResult
  matching.py   # Normalisierung und Bewertung von Suchtreffern
```
