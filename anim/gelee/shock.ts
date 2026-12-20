// Stoßwelle im Tropfen (lib/liquid.ts): Prallt er an die Wand, läuft ein Wulst einmal durch ihn hindurch, von der
// Wandseite nach innen. An der Wand ist er am dicksten, auf dem Weg wird er schwächer und verebbt an der Innenseite.
// Gezeichnet als SVG-Umriss im Tropfen selbst (gleiche Farbe), nur solange die Welle läuft; sonst zeigt der Tropfen
// seine gewöhnliche Fläche.
import { still } from './motion'
import { hapticBump } from './haptics'

export const SHOCK = {
  /** so lange (s) braucht der Wulst von der Wand bis zur Innenseite */
  travel: 0.24,
  /** so schnell (s) verebbt er unterwegs */
  fade: 0.15,
  /** so schnell (s) baut er sich an der Wand auf */
  rise: 0.03,
  /** Breite des Wulsts (Anteil der Länge des Tropfens) */
  width: 0.26,
  /** so viel dicker (Anteil der Höhe) ist der Tropfen höchstens im Wulst */
  amp: 0.5,
  /**
   * ab dieser halben Dicke (px) wächst der Wulst nicht mehr mit: Ein breiter Tropfen (Menüleiste links) wölbte sich
   * sonst weit über die Leiste hinaus
   */
  thick: 32,
  /** ab diesem Tempo (px/s) ist der Stoß voll */
  full: 1400,
}

/** Stärke eines Stoßes (0 bis 1) aus dem Tempo, mit dem er an die Wand kommt */
export function shockStrength(v: number): number {
  return Math.min(1, Math.abs(v) / SHOCK.full)
}

/** Wie lange (s) die Welle läuft */
export const shockDuration = () => SHOCK.travel * 1.4

/**
 * Dicke an der Stelle `u` (0 an der Wandseite, 1 innen) zur Zeit `age` (s), als Anteil der Höhe obendrauf
 * (0 = Ruhe). Der Wulst wandert mit gleichem Tempo nach innen, baut sich an der Wand kurz auf und verebbt dabei.
 */
export function shockAt(u: number, age: number, strength: number): number {
  if (age < 0 || strength <= 0 || age > shockDuration()) return 0
  const c = age / SHOCK.travel
  const rise = Math.min(1, age / SHOCK.rise)
  const amp = SHOCK.amp * strength * rise * Math.exp(-age / SHOCK.fade)
  const g = (u - c) / SHOCK.width
  return amp * Math.exp(-g * g)
}

/**
 * Umriss eines Tropfens `w` × `h` mit Eckenradius `r`, durch den die Welle von der Seite `side` (+1 rechts,
 * −1 links) läuft: oben und unten wölbt er sich, wo der Wulst gerade ist. SVG-Pfad in seinen eigenen Koordinaten.
 * `vertical`: Der Tropfen steht senkrecht (`w` ist dann seine Höhe, `h` seine Breite, `side` +1 unten), die Welle läuft
 * von oben oder unten, und er wölbt sich links und rechts.
 */
export function shockPath(
  w: number,
  h: number,
  r: number,
  side: number,
  age: number,
  strength: number,
  vertical = false,
): string {
  r = Math.max(0, Math.min(r, h / 2, w / 2))
  // Stützstellen: in den Ecken nach Winkel (rund), dazwischen gleichmäßig
  const xs: number[] = []
  const CAP = 8
  const MID = 18
  for (let i = 0; i <= CAP; i++) xs.push(r * (1 - Math.cos((i / CAP) * (Math.PI / 2))))
  for (let i = 1; i < MID; i++) xs.push(r + ((w - 2 * r) * i) / MID)
  for (let i = CAP; i >= 0; i--) xs.push(w - r * (1 - Math.cos((i / CAP) * (Math.PI / 2))))
  const half = h / 2
  const k = Math.min(1, SHOCK.thick / Math.max(half, 1e-6))
  const top: string[] = []
  const bottom: string[] = []
  for (const x of xs) {
    const edge = Math.min(x, w - x)
    // wie weit die Ecke den Rand hier einzieht
    const inset = edge < r ? r - Math.sqrt(Math.max(0, r * r - (r - edge) ** 2)) : 0
    const u = side > 0 ? 1 - x / w : x / w
    const reach = (half - inset) * (1 + k * shockAt(u, age, strength))
    const at = x.toFixed(2)
    const near = (half - reach).toFixed(2)
    const far = (half + reach).toFixed(2)
    top.push(vertical ? `${near} ${at}` : `${at} ${near}`)
    bottom.push(vertical ? `${far} ${at}` : `${at} ${far}`)
  }
  return `M${top.join('L')}L${bottom.reverse().join('L')}Z`
}

/**
 * Schatten eines Elements (berechnetes box-shadow) als filter: drop-shadow, damit er der Form des Wulsts folgt.
 * Ringe ohne Unschärfe (nur Ausdehnung) fallen weg; drop-shadow kennt keine Ausdehnung.
 */
export function dropShadowOf(boxShadow: string): string {
  if (!boxShadow || boxShadow === 'none') return ''
  const parts = boxShadow.split(/,(?![^(]*\))/)
  return parts
    .map((p) => {
      if (/inset/.test(p)) return ''
      const color = p.match(/(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]+|transparent/i)?.[0] ?? ''
      const nums = p.replace(color, '').trim().split(/\s+/).filter(Boolean)
      const [x = '0', y = '0', blur = '0'] = nums
      if (parseFloat(x) === 0 && parseFloat(y) === 0 && parseFloat(blur) === 0) return ''
      // drop-shadow zeichnet dieselbe Unschärfe etwa doppelt so weich wie box-shadow
      return `drop-shadow(${x} ${y} ${parseFloat(blur) / 2}px ${color})`
    })
    .filter(Boolean)
    .join(' ')
}

/**
 * Welle für ein Element (die Markierung einer Leiste, den Knopf des Schriftgrößen-Reglers): `hit(side, v)` startet sie.
 * Das SVG liegt im Element und wird mit ihm verschoben und verformt. Solange die Welle läuft, trägt es auch den Schatten
 * des Elements (der folgt so dem Wulst), und das Element selbst hat keinen. `boost` verstärkt den Wulst bei kleinen
 * Elementen; `feel`: beim Anprall vibrieren.
 */
export function shockWave(host: HTMLElement, boost = 1, feel = true) {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('shock')
  const path = document.createElementNS(NS, 'path')
  svg.append(path)
  host.append(svg)
  let raf = 0
  let wave: { t0: number; side: number; strength: number; w: number; h: number; r: number; vertical: boolean } | null =
    null

  /** Schatten zurück ans Element, ohne dass er neu eingeblendet wird */
  const restoreShadow = () => {
    if (!host.style.boxShadow) return
    host.style.transition = 'none'
    host.style.boxShadow = ''
    void host.offsetWidth
    host.style.transition = ''
  }
  const end = () => {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
    wave = null
    svg.style.display = 'none'
    restoreShadow()
  }
  const frame = () => {
    raf = 0
    if (!wave) return
    const age = (performance.now() - wave.t0) / 1000
    if (age > shockDuration()) return end()
    path.setAttribute('d', shockPath(wave.w, wave.h, wave.r, wave.side, age, wave.strength, wave.vertical))
    raf = requestAnimationFrame(frame)
  }
  end()

  return {
    /** Anprall an der Seite `side` (+1 rechts oder unten) mit Tempo `v`; `vertical`: Der Tropfen läuft senkrecht */
    hit(side: number, v: number, vertical = false) {
      const strength = shockStrength(v) * boost
      if (feel) hapticBump(shockStrength(v))
      const w = host.offsetWidth
      const h = host.offsetHeight
      if (still() || strength < 0.1 || !w || !h) return
      restoreShadow()
      const style = getComputedStyle(host)
      const r = parseFloat(style.borderTopLeftRadius) || 0
      // der Schatten wandert ans SVG und folgt dem Wulst
      svg.style.filter = dropShadowOf(style.boxShadow)
      if (svg.style.filter) {
        host.style.transition = 'none'
        host.style.boxShadow = 'none'
      }
      // entlang der Bewegung gemessen: senkrecht ist die Länge die Höhe
      wave = { t0: performance.now(), side, strength, w: vertical ? h : w, h: vertical ? w : h, r, vertical }
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
      svg.setAttribute('width', `${w}`)
      svg.setAttribute('height', `${h}`)
      path.setAttribute('fill', style.backgroundColor)
      path.setAttribute('d', shockPath(wave.w, wave.h, r, side, 0, strength, vertical))
      svg.style.display = ''
      if (!raf) raf = requestAnimationFrame(frame)
    },
    stop() {
      end()
      svg.remove()
    },
  }
}
