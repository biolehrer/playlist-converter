"""Gemeinsame Datenmodelle für beide Plattformen."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class Track:
    """Ein Song, plattformunabhängig beschrieben."""

    title: str
    artists: list[str] = field(default_factory=list)
    album: str | None = None
    duration_s: int | None = None
    # Plattform-ID: Spotify-URI (spotify:track:…) oder YouTube-videoId
    id: str | None = None

    @property
    def main_artist(self) -> str:
        return self.artists[0] if self.artists else ""

    def label(self) -> str:
        artists = ", ".join(self.artists) or "?"
        return f"{artists} – {self.title}"


@dataclass
class Playlist:
    name: str
    description: str = ""
    tracks: list[Track] = field(default_factory=list)


@dataclass
class MatchResult:
    source: Track
    match: Track | None
    score: float

    @property
    def found(self) -> bool:
        return self.match is not None
