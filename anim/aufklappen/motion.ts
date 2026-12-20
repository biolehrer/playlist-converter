// Eine Bewegungssprache für die ganze App: drei Federn und feste Dauern. Dieselben Werte stehen als CSS-Variablen in
// app.css („Bewegung“); hier die Gegenstücke für Svelte-Übergänge und Web Animations.
//   ruhig (calm)    Seiten, Fenster, Rückmeldung: ohne Überschwingen
//   straff (snappy) Schalter, Auswahl, Markierungen: kaum spürbares Nachfedern
//   verspielt (bouncy) nur kleine Bestätigungen (richtige Antwort, Haken): federt sichtbar nach
// Kommen dauert länger als Gehen: herein mit Feder, hinaus zügig und beschleunigend. Bei „Bewegung reduzieren“ wird aus
// jeder Bewegung ein kurzes Überblenden (`still`).
import type { EasingFunction, TransitionConfig } from 'svelte/transition'

/**
 * Feder nach Apples Maß: `response` (s) ist die gefühlte Dauer, `bounce` 0 (kein Überschwingen) bis 1. Gibt den Weg
 * 0 → 1 über der Zeit in Sekunden zurück; wie lange sie braucht, bis sie ruht, sagt `settle`.
 */
export function springAt(response: number, bounce: number): (t: number) => number {
  const w = (2 * Math.PI) / response
  const z = 1 - bounce
  if (z < 1) {
    const wd = w * Math.sqrt(1 - z * z)
    return (t) => 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t))
  }
  return (t) => 1 - Math.exp(-w * t) * (1 + w * t)
}

/** Zeit (s), ab der die Feder bis auf `eps` ruht */
export function settle(response: number, bounce: number, eps = 0.006): number {
  const x = springAt(response, bounce)
  let last = 0
  for (let t = 0; t < 5; t += 0.001) if (Math.abs(x(t) - 1) > eps) last = t
  return Math.ceil(last * 100) / 100
}

export interface Spring {
  /** Dauer bis zur Ruhe (ms) */
  ms: number
  /** Verlauf über 0…1 der Dauer, endet genau bei 1 */
  ease: EasingFunction
}

/** ab diesem Anteil der Dauer schwindet der Rest der Feder, bis sie am Ende ruht (spring) */
const SETTLE_FROM = 0.6

/**
 * Feder als Dauer und Verlauf (für Bewegungen, deren Feder vom Weg abhängt, etwa beim Satzbau). Nach `settle` ist eine
 * Feder nur fast am Ziel (bis auf `eps`): Abgeschnitten sprang sie im letzten Bild um diesen Rest, ein sichtbares
 * Nachrücken großer Fenster. Deshalb schwindet ihre Abweichung im letzten Teil weich auf null; sie kommt mit Tempo 0
 * genau am Ziel an
 */
export function spring(response: number, bounce: number): Spring {
  const s = settle(response, bounce)
  const x = springAt(response, bounce)
  const fade = (p: number) => {
    const u = Math.min(1, Math.max(0, (p - SETTLE_FROM) / (1 - SETTLE_FROM)))
    return 1 - u * u * (3 - 2 * u)
  }
  return { ms: Math.round(s * 1000), ease: (p) => (p >= 1 ? 1 : 1 - (1 - x(p * s)) * fade(p)) }
}

/** Seiten, Fenster, Rückmeldung (in app.css: --spring-calm, --dur-calm) */
export const CALM = spring(0.4, 0)
/** Schalter, Auswahl, Markierungen (--spring-snappy, --dur-snappy) */
export const SNAPPY = spring(0.3, 0.25)
/** kleine Bestätigungen (--spring-bouncy, --dur-bouncy) */
export const BOUNCY = spring(0.38, 0.35)

/** Fenster läuft zurück in seinen Knopf (Popup.svelte, lib/morph.ts): schneller als herein, ohne Überschwingen */
export const EXIT_MORPH = spring(0.3, 0)

/** Gehen: zügig, wird schneller (--ease-exit, --dur-exit) */
export const EXIT_MS = 180
export const exitEase: EasingFunction = (p) => 0.4 * p + 0.6 * p * p

/** Überblenden bei „Bewegung reduzieren“ */
export const FADE_MS = 150

/** „Bewegung reduzieren“ an? */
export function still(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Für Svelte: Ein Übergang „hinaus“ läuft rückwärts (t von 1 nach 0). Damit Gehen beschleunigt statt bremst, wird die
 * Kurve dafür gespiegelt.
 */
export function outEase(ease: EasingFunction): EasingFunction {
  return (p) => 1 - ease(1 - p)
}

/** Grundtransform des Elements (etwa translate(-50%, -50%) bei mittigen Fenstern), damit die Bewegung sie nicht ersetzt */
function baseTransform(node: Element): string {
  const t = getComputedStyle(node).transform
  return t === 'none' ? '' : t
}

export interface MoveParams {
  /** Versatz am Anfang (herein) bzw. Ende (hinaus) in px oder als CSS-Länge */
  x?: number | string
  y?: number | string
  /** Größe am Anfang bzw. Ende */
  scale?: number
  /** Deckkraft am Anfang bzw. Ende (Standard 0) */
  opacity?: number
  /** Feder fürs Hereinkommen (Standard ruhig) */
  spring?: Spring
  delay?: number
}

const len = (v: number | string) => (typeof v === 'number' ? `${v}px` : v)

function move(node: Element, p: MoveParams, ms: number, easing: EasingFunction): TransitionConfig {
  const { x = 0, y = 0, scale = 1, opacity = 0, delay = 0 } = p
  if (still()) return { duration: FADE_MS, delay, css: (t) => `opacity: ${opacity + (1 - opacity) * t}` }
  const base = baseTransform(node)
  return {
    duration: ms,
    delay,
    easing,
    css: (t, u) =>
      `transform: ${base} translate(calc(${len(x)} * ${u}), calc(${len(y)} * ${u})) scale(${1 - (1 - scale) * u}); ` +
      `opacity: ${opacity + (1 - opacity) * Math.min(1, t * 2.5)}`,
  }
}

/** Herein mit Feder: `in:enter={{ y: 24 }}` */
export function enter(node: Element, p: MoveParams = {}): TransitionConfig {
  const s = p.spring ?? CALM
  return move(node, p, s.ms, s.ease)
}

/** Hinaus, zügig: `out:leave={{ y: 24 }}` */
export function leave(node: Element, p: MoveParams = {}): TransitionConfig {
  const { opacity = 0, delay = 0 } = p
  if (still()) return { duration: FADE_MS, delay, css: (t) => `opacity: ${opacity + (1 - opacity) * t}` }
  const base = baseTransform(node)
  const { x = 0, y = 0, scale = 1 } = p
  return {
    duration: EXIT_MS,
    delay,
    easing: outEase(exitEase),
    css: (t, u) =>
      `transform: ${base} translate(calc(${len(x)} * ${u}), calc(${len(y)} * ${u})) scale(${1 - (1 - scale) * u}); ` +
      `opacity: ${opacity + (1 - opacity) * t}`,
  }
}

/** Abdunkelung hinter Fenstern: weich herein, zügig hinaus */
export function veil(_node: Element, { out = false }: { out?: boolean } = {}): TransitionConfig {
  return { duration: out ? EXIT_MS : 220, easing: out ? outEase(exitEase) : (p) => 1 - (1 - p) * (1 - p), css: (t) => `opacity: ${t}` }
}

/** Die Feder als CSS-Kurve für Web Animations: linear() mit Stützpunkten, wo der Browser es kennt, sonst eine Annäherung */
export function cssEase(s: Spring, points = 24): string {
  const lin = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('transition-timing-function', 'linear(0, 1)')
  if (!lin) return s === CALM ? 'cubic-bezier(0.2, 0.8, 0.2, 1)' : 'cubic-bezier(0.2, 0.9, 0.3, 1.1)'
  return `linear(${Array.from({ length: points + 1 }, (_, i) => +s.ease(i / points).toFixed(3)).join(', ')})`
}
