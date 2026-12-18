import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeTitle, score, bestMatch, trackFromYouTube, parseIsoDuration, THRESHOLD,
} from "../js/matching.js";

const t = (title, artists, durationS = null) => ({ title, artists, durationS });

test("normalizeTitle entfernt Remaster-, feat.- und Video-Zusätze", () => {
  assert.equal(normalizeTitle("Bohemian Rhapsody - Remastered 2011"), "bohemian rhapsody");
  assert.equal(normalizeTitle("Shape of You (Official Music Video)"), "shape of you");
  assert.equal(normalizeTitle("Señorita (feat. Camila Cabello)"), "senorita");
  assert.equal(normalizeTitle("Song 2 - Radio Edit"), "song 2");
  assert.equal(normalizeTitle("Blinding Lights [Official Audio]"), "blinding lights");
});

test("normalizeTitle behält chinesische Schriftzeichen", () => {
  assert.equal(normalizeTitle("晴天 (Official MV)"), "晴天");
});

test("Remaster auf Spotify passt zum offiziellen YouTube-Video", () => {
  const src = t("Bohemian Rhapsody - Remastered 2011", ["Queen"], 355);
  const yt = trackFromYouTube({ title: "Queen – Bohemian Rhapsody (Official Video Remastered)", channel: "Queen Official", durationS: 359 });
  assert.ok(score(src, yt) > 0.85, `score ${score(src, yt)}`);
});

test("YouTube-Music-Song (Topic-Kanal) wird korrekt zerlegt und bevorzugt", () => {
  const yt = trackFromYouTube({ title: "Blinding Lights", channel: "The Weeknd - Topic", durationS: 200 });
  assert.deepEqual(yt.artists, ["The Weeknd"]);
  const src = t("Blinding Lights", ["The Weeknd"], 200);
  assert.ok(score(src, yt) >= 0.99);
});

test("bestMatch wählt Original statt Cover und Live-Version", () => {
  const src = t("Someone Like You", ["Adele"], 285);
  const cands = [
    trackFromYouTube({ title: "Someone Like You (Live at the Royal Albert Hall)", channel: "Adele", durationS: 323 }),
    trackFromYouTube({ title: "Someone Like You - Piano Cover", channel: "Random Piano Guy", durationS: 240 }),
    trackFromYouTube({ title: "Someone Like You", channel: "Adele - Topic", durationS: 286 }),
  ];
  const { match } = bestMatch(src, cands);
  assert.equal(match.artists[0], "Adele");
  assert.equal(match.durationS, 286);
});

test("Kein Treffer bei völlig anderem Song", () => {
  const src = t("Bohemian Rhapsody", ["Queen"], 355);
  const { match, score: s } = bestMatch(src, [t("Baby Shark Dance", ["Pinkfong"], 136)]);
  assert.equal(match, null);
  assert.ok(s < THRESHOLD);
});

test("YouTube → Spotify: Videotitel 'Artist - Titel' passt zum Spotify-Track", () => {
  const src = trackFromYouTube({ title: "Daft Punk - Get Lucky (Official Audio) ft. Pharrell Williams, Nile Rodgers", channel: "Daft Punk", durationS: 369 });
  const spot = t("Get Lucky (feat. Pharrell Williams & Nile Rodgers)", ["Daft Punk", "Pharrell Williams", "Nile Rodgers"], 369);
  assert.ok(score(src, spot) > 0.85, `score ${score(src, spot)}`);
});

test("Chinesischer Titel in 【】 im Videotitel wird erkannt", () => {
  const src = t("晴天", ["Jay Chou"], 269);
  const yt = trackFromYouTube({ title: "周杰倫 Jay Chou【晴天 Sunny Day】Official MV", channel: "周杰倫 Jay Chou", durationS: 270 });
  const { match } = bestMatch(src, [yt]);
  assert.ok(match, `score ${score(src, yt)}`);
});

test("Kurzer Titel als Teilwort ohne passenden Künstler wird nicht übernommen", () => {
  const src = t("Home", ["Michael Bublé"], 225);
  const yt = trackFromYouTube({ title: "Home Alone Theme - Somewhere in My Memory", channel: "Movie Themes", durationS: 160 });
  assert.equal(bestMatch(src, [yt]).match, null);
});

test("parseIsoDuration", () => {
  assert.equal(parseIsoDuration("PT3M25S"), 205);
  assert.equal(parseIsoDuration("PT1H2M"), 3720);
  assert.equal(parseIsoDuration("P0D"), null);
});
