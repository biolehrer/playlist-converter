"""Bewertet, wie gut ein Suchtreffer zum Original-Song passt."""

from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

from .models import Track

# Zusätze, die auf einer Plattform im Titel stehen, auf der anderen aber nicht
_NOISE_WORDS = (
    r"remaster(ed)?(\s*\d{4})?|\d{4}\s*remaster(ed)?|official(\s+music)?\s+video|"
    r"official\s+audio|lyric(s)?\s+video|lyrics?|audio|video|hd|hq|4k|"
    r"radio\s+edit|single\s+version|album\s+version|explicit|clean|mono|stereo"
)
_BRACKETS = re.compile(r"[\(\[]([^\)\]]*)[\)\]]")
_FEAT = re.compile(r"\s+(feat\.?|ft\.?|featuring|with)\s+.*$", re.IGNORECASE)
_DASH_SUFFIX = re.compile(r"\s+-\s+(.*)$")
_NOISE = re.compile(rf"^\s*({_NOISE_WORDS})\s*$", re.IGNORECASE)
_NON_WORD = re.compile(r"[^\w\s]", re.UNICODE)
_SPACES = re.compile(r"\s+")


def _strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def normalize_title(title: str) -> str:
    """Macht Titel vergleichbar: klein, ohne Remaster-/feat.-/Video-Zusätze.

    Nicht-lateinische Schrift (z. B. 汉字) bleibt erhalten.
    """
    t = title

    # Klammerinhalte entfernen, wenn es nur Rauschen oder "feat. X" ist
    def _bracket(m: re.Match[str]) -> str:
        inner = m.group(1).strip()
        if _NOISE.match(inner) or re.match(r"(feat\.?|ft\.?|featuring|with)\s", inner, re.I):
            return " "
        return m.group(0)

    t = _BRACKETS.sub(_bracket, t)

    # "Song - Remastered 2011" / "Song - Radio Edit"
    m = _DASH_SUFFIX.search(t)
    if m and (_NOISE.match(m.group(1)) or re.search(r"remaster|version|edit|mix\b", m.group(1), re.I)):
        t = t[: m.start()]

    t = _FEAT.sub("", t)
    t = _strip_accents(t).lower()
    t = _NON_WORD.sub(" ", t)
    return _SPACES.sub(" ", t).strip()


def normalize_artist(artist: str) -> str:
    a = _strip_accents(artist).lower()
    a = re.sub(r"\s*-\s*topic$", "", a)  # YouTube-Autokanäle "Artist - Topic"
    a = _NON_WORD.sub(" ", a)
    return _SPACES.sub(" ", a).strip()


def similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    return SequenceMatcher(None, a, b).ratio()


def title_score(source: Track, candidate: Track) -> float:
    src = normalize_title(source.title)
    cand = normalize_title(candidate.title)
    score = similarity(src, cand)
    # YouTube-Videos heißen oft "Artist - Title": Artist-Präfix abziehen
    for artist in candidate.artists + source.artists:
        prefix = normalize_artist(artist)
        if prefix and cand.startswith(prefix + " "):
            score = max(score, similarity(src, cand[len(prefix) + 1 :]))
    if src and cand and (src in cand or cand in src):
        score = max(score, 0.9 * min(len(src), len(cand)) / max(len(src), len(cand)) + 0.1)
    return score


def artist_score(source: Track, candidate: Track) -> float:
    src = [normalize_artist(a) for a in source.artists if a]
    cand = [normalize_artist(a) for a in candidate.artists if a]
    if not src:
        return 0.5  # nichts zu vergleichen → neutral
    best = 0.0
    for s in src:
        for c in cand:
            best = max(best, similarity(s, c))
        # Artist steckt manchmal nur im Videotitel
        if s and s in normalize_title(candidate.title):
            best = max(best, 0.9)
    return best


def duration_score(source: Track, candidate: Track) -> float | None:
    if not source.duration_s or not candidate.duration_s:
        return None
    diff = abs(source.duration_s - candidate.duration_s)
    if diff <= 3:
        return 1.0
    if diff >= 30:
        return 0.0
    return 1.0 - (diff - 3) / 27


def score(source: Track, candidate: Track) -> float:
    """Gesamtpunktzahl 0..1 (Titel 50 %, Artist 30 %, Länge 20 %)."""
    parts = [(title_score(source, candidate), 0.5), (artist_score(source, candidate), 0.3)]
    dur = duration_score(source, candidate)
    if dur is not None:
        parts.append((dur, 0.2))
    total_weight = sum(w for _, w in parts)
    return sum(s * w for s, w in parts) / total_weight


def best_match(source: Track, candidates: list[Track], threshold: float = 0.65) -> tuple[Track | None, float]:
    best: Track | None = None
    best_score = 0.0
    for cand in candidates:
        s = score(source, cand)
        if s > best_score:
            best, best_score = cand, s
    if best_score < threshold:
        return None, best_score
    return best, best_score
