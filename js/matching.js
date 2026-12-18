// Bewertet, wie gut ein Suchtreffer zum Original-Song passt.
// Ein Track ist überall: { title, artists: [..], durationS, id, url? }

// Ein Zusatz gilt als Rauschen, wenn er NUR aus diesen Wörtern (und Jahreszahlen) besteht,
// z. B. "Official Video Remastered", "2011 Remaster", "Official MV", "Radio Edit".
const NOISE_TOKENS = new Set([
  "official", "music", "video", "audio", "lyric", "lyrics", "visualizer", "visualiser",
  "mv", "m", "v", "hd", "hq", "4k", "remaster", "remastered", "remastering", "digital",
  "version", "single", "album", "radio", "edit", "explicit", "clean", "mono", "stereo",
  "original", "the", "full", "officiel", "4k60", "1080p",
]);
const NOISE = {
  test(text) {
    const tokens = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    return tokens.length > 0 && tokens.every((w) => NOISE_TOKENS.has(w) || /^\d{4}$/.test(w));
  },
};
const BRACKETS = /[([【「]([^)\]】」]*)[)\]】」]/g;
const FEAT_START = /^(feat\.?|ft\.?|featuring|with|prod\.?)\s/i;
const FEAT_TAIL = /\s+(feat\.?|ft\.?|featuring)\s+.*$/i;
const DASH_SUFFIX = /\s+[-–—]\s+(.*)$/;
const NON_WORD = /[^\p{L}\p{N}\s]/gu;

const stripAccents = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "");
const squash = (s) => s.replace(/\s+/g, " ").trim();

export function normalizeTitle(title = "") {
  let t = title.replace(BRACKETS, (whole, inner) =>
    NOISE.test(inner.trim()) || FEAT_START.test(inner.trim()) ? " " : whole,
  );
  const m = t.match(DASH_SUFFIX);
  if (m && (NOISE.test(m[1]) || /remaster|version|edit\b|mix\b/i.test(m[1]))) {
    t = t.slice(0, m.index);
  }
  t = t.replace(FEAT_TAIL, "");
  t = stripAccents(t).toLowerCase().replace(NON_WORD, " ");
  return squash(t);
}

export function normalizeArtist(artist = "") {
  let a = stripAccents(artist).toLowerCase();
  a = a.replace(/\s*-\s*topic$/, "").replace(/vevo$/, "").replace(/\bofficial\b/g, "");
  return squash(a.replace(NON_WORD, " "));
}

// Ratcliff/Obershelp-Ähnlichkeit (wie Pythons difflib.SequenceMatcher.ratio)
function matchingChars(a, b) {
  if (!a.length || !b.length) return 0;
  let best = 0, ai = 0, bi = 0;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) { best = cur[j]; ai = i - best; bi = j - best; }
      }
    }
    prev = cur;
  }
  if (!best) return 0;
  return best +
    matchingChars(a.slice(0, ai), b.slice(0, bi)) +
    matchingChars(a.slice(ai + best), b.slice(bi + best));
}

export function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  return (2 * matchingChars(a, b)) / (a.length + b.length);
}

export function titleScore(source, cand) {
  const src = normalizeTitle(source.title);
  const c = normalizeTitle(cand.title);
  let s = similarity(src, c);
  // YouTube-Videos heißen oft "Artist - Title" → Artist-Präfix abziehen
  for (const artist of [...cand.artists, ...source.artists]) {
    const p = normalizeArtist(artist);
    if (p && c.startsWith(p + " ")) s = Math.max(s, similarity(src, c.slice(p.length + 1)));
  }
  if (src && c && (src.includes(c) || c.includes(src))) {
    const shorter = Math.min(src.length, c.length), longer = Math.max(src.length, c.length);
    s = Math.max(s, 0.1 + (0.9 * shorter) / longer);
    // Ganzer Titel steckt als eigenes Wort im Videotitel, z. B. "周杰倫 Jay Chou【晴天 Sunny Day】Official MV"
    const wholeWord = new RegExp(`(^|\\s)${src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`);
    if (c.includes(src) && wholeWord.test(c)) s = Math.max(s, 0.75);
  }
  return s;
}

export function artistScore(source, cand) {
  const src = source.artists.map(normalizeArtist).filter(Boolean);
  const c = cand.artists.map(normalizeArtist).filter(Boolean);
  if (!src.length) return 0.5;
  const candTitle = normalizeTitle(cand.title);
  let best = 0;
  for (const s of src) {
    for (const x of c) best = Math.max(best, similarity(s, x), x.includes(s) || s.includes(x) ? 0.9 : 0);
    if (s && candTitle.includes(s)) best = Math.max(best, 0.9);
  }
  return best;
}

export function durationScore(source, cand) {
  if (!source.durationS || !cand.durationS) return null;
  const diff = Math.abs(source.durationS - cand.durationS);
  if (diff <= 3) return 1;
  if (diff >= 30) return 0;
  return 1 - (diff - 3) / 27;
}

/** Gesamtpunktzahl 0..1: Titel 50 %, Künstler 30 %, Länge 20 %. */
export function score(source, cand) {
  const parts = [[titleScore(source, cand), 0.5], [artistScore(source, cand), 0.3]];
  const d = durationScore(source, cand);
  if (d !== null) parts.push([d, 0.2]);
  const w = parts.reduce((a, [, x]) => a + x, 0);
  let total = parts.reduce((a, [s, x]) => a + s * x, 0) / w;
  if (cand.preferred) total = Math.min(1, total + 0.04); // z. B. offizielle YouTube-Music-Songs
  return total;
}

export const THRESHOLD = 0.65; // ab hier automatisch übernommen
export const MIN_SUGGEST = 0.4; // darunter gar nicht erst als Vorschlag zeigen

export function bestMatch(source, candidates, threshold = THRESHOLD) {
  let best = null, bestScore = 0;
  for (const c of candidates) {
    const s = score(source, c);
    if (s > bestScore) { best = c; bestScore = s; }
  }
  if (bestScore < MIN_SUGGEST) best = null;
  return { match: bestScore >= threshold ? best : null, best, score: bestScore };
}

/** YouTube-Video → Track. "Artist - Topic"-Kanäle sind YouTube-Music-Songs. */
export function trackFromYouTube({ title, channel = "", durationS = null, id = null }) {
  if (/\s-\sTopic$/.test(channel)) {
    return { title, artists: [channel.replace(/\s-\sTopic$/, "")], durationS, id, preferred: true };
  }
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) return { title: m[2], artists: [m[1], channel].filter(Boolean), durationS, id };
  return { title, artists: channel ? [channel] : [], durationS, id };
}

/** ISO-8601-Dauer (PT3M25S) → Sekunden */
export function parseIsoDuration(iso = "") {
  const m = iso.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return null;
  const [, d, h, mi, s] = m.map((x) => Number(x || 0));
  const total = d * 86400 + h * 3600 + mi * 60 + s;
  return total || null;
}
