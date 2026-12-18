# 🎧 Playlist Converter

Überträgt Playlists zwischen **Spotify** und **YouTube Music**, direkt im Browser, ohne Installation.

**👉 https://biolehrer.github.io/playlist-converter/**

1. Richtung wählen (Spotify → YouTube Music oder umgekehrt)
2. Beide Konten verbinden
3. Playlist-Link einfügen → **Laden**
4. Treffer prüfen: grün = sicher, gelb = wahrscheinlich, unsichere Vorschläge sind nicht angehakt
5. **Playlist anlegen** → landet als neue (private) Playlist in deinem Account

## Wie es funktioniert

Spotify und YouTube Music haben getrennte Kataloge, eine direkte Kopie ist daher nicht möglich. Die App liest Titel, Künstler und Länge jedes Songs aus, sucht ihn auf der anderen Plattform und bewertet die Treffer:

| Kriterium | Gewicht |
|---|---|
| Titel (ohne „Remastered“, „feat.“, „Official Video“ usw.) | 50 % |
| Künstler | 30 % |
| Länge (±3 s = voll, ab 30 s Abweichung = 0) | 20 % |

Ab 65 % wird automatisch übernommen. Offizielle YouTube-Music-Songs („Artist – Topic“-Kanäle) werden leicht bevorzugt, damit nicht das Musikvideo statt des Songs landet.

Alles läuft im Browser: Es gibt keinen Server, und Logins und Such-Cache bleiben im `localStorage` deines Browsers.

## Grenzen

- **YouTube-Tageslimit:** Die YouTube Data API erlaubt pro Google-Cloud-Projekt etwa **100 Song-Suchen am Tag**. Größere Playlists gehen über mehrere Tage. Gefundene Songs werden gespeichert, also am nächsten Tag einfach denselben Link erneut laden (das Limit setzt sich gegen 9 Uhr deutscher Zeit zurück). Bricht das Hinzufügen ab, bietet ein Banner das Fortsetzen an.
- **Spotify Personal-Tier:** Neben dir als Besitzer der Spotify-App können bis zu **5 weitere Personen** die App nutzen. Du trägst sie im Spotify-Dashboard unter *User Management* ein. Nur du brauchst Premium.
- **YouTube → Spotify:** Die Playlist muss öffentlich, „nicht gelistet“ oder deine eigene sein. „Mag ich“ (`LM`) kann die API nicht lesen.

## Einrichtung

Einmalig nötig, dauert etwa 10 Minuten. Die Client IDs sind **nicht geheim** und dürfen in `js/config.js` stehen. Dann müssen Freunde nichts eintragen.

### 1. Spotify-App

1. https://developer.spotify.com/dashboard → **Create app**
2. **Redirect URIs** (beide eintragen):
   - `https://biolehrer.github.io/playlist-converter/`
   - `http://127.0.0.1:8000/` (lokales Testen)
3. **APIs used:** *Web API* ankreuzen → Speichern
4. **Client ID** kopieren (das Client Secret wird nicht gebraucht, Login per PKCE)
5. Unter **User Management** dich selbst und ggf. Freunde mit ihrer Spotify-E-Mail eintragen

### 2. Google / YouTube

1. https://console.cloud.google.com → neues Projekt anlegen, z. B. „Playlist Converter“
2. **APIs & Dienste → Bibliothek → YouTube Data API v3 → Aktivieren**
3. **OAuth-Zustimmungsbildschirm** (Google Auth Platform): Typ *Extern*, App-Name eintragen, Status *Testen* lassen. Unter **Zielgruppe → Testnutzer** deine Google-Adresse (und die von Freunden) hinzufügen.
4. **Clients → Client erstellen → Webanwendung**
   - **Autorisierte JavaScript-Quellen:** `https://biolehrer.github.io` und `http://127.0.0.1:8000`
   - Redirect-URIs leer lassen
5. **Client ID** kopieren (`….apps.googleusercontent.com`)

Beim ersten Google-Login erscheint „Google hat diese App nicht überprüft“. Das ist im Testmodus normal: **Weiter** klicken.

### 3. IDs eintragen

Entweder in der App unter ⚙️ oder dauerhaft in [`js/config.js`](js/config.js).

## Lokal entwickeln

```bash
python3 -m http.server 8000 --bind 127.0.0.1
# → http://127.0.0.1:8000/

node --test tests/*.test.mjs   # Tests für die Matching-Logik
```

## Aufbau

```
index.html          Oberfläche
css/style.css       Styling (hell/dunkel, mobil zuerst)
js/app.js           Ablauf: laden → suchen → prüfen → übertragen
js/matching.js      Normalisierung und Bewertung von Treffern
js/spotify.js       Spotify Web API (Stand 12/2026: /items-Endpunkte, PKCE)
js/youtube.js       YouTube Data API v3 (Google Identity Services)
js/config.js        Client IDs
tests/              node:test-Tests
```
