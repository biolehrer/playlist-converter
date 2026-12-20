// Ein Fenster morpht aus dem Knopf, der es öffnet: Am Anfang hat es genau Lage, Größe und Ecken des Knopfs, dann wächst
// die Form fließend zum Fenster, und der Inhalt blendet beim Wachsen ein (wie Kacheln im Kontrollzentrum von iOS).
//
// Damit es auch auf schwächeren Geräten ohne Ruckeln läuft, bewegt sich fast nur, was die Grafikkarte allein kann
// (transform, opacity): Das Fenster selbst ist die Form und wird ungleichmäßig skaliert (vom Knopf zum Fenster), sein
// Inhalt steckt in einer inneren Ebene, die die Verzerrung wieder aufhebt und gleichmäßig wächst. Nur die Ecken
// (border-radius, elliptisch gegen die Verzerrung) zeichnet der Browser je Bild neu, und das ist bloß die leere Fläche
// des Fensters. Hier nur die Rechnung, ohne DOM; Popup.svelte erzeugt daraus Keyframes.

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Eckenradius aus CSS (`12px`, `50%`, `999px`) für ein Kästchen der Größe w × h */
export function cornerRadius(css: string, w: number, h: number): number {
  const v = parseFloat(css) || 0
  const r = css.trim().endsWith('%') ? (v / 100) * Math.min(w, h) : v
  return Math.max(0, Math.min(r, Math.min(w, h) / 2))
}

/** Ausgangslage: der Knopf, gemessen am fertigen Fenster */
export interface MorphStart {
  /** Breite und Höhe des Knopfs im Verhältnis zum Fenster */
  sx: number
  sy: number
  /** Versatz der Mitte (px, auf dem Bildschirm) */
  dx: number
  dy: number
  /** Eckenradius des Knopfs und des Fensters (px) */
  fromRadius: number
  toRadius: number
}

export function morphStart(from: Box, to: Box, fromRadius: number, toRadius: number): MorphStart {
  const min = 0.02
  return {
    sx: Math.max(min, from.width / to.width),
    sy: Math.max(min, from.height / to.height),
    dx: from.left + from.width / 2 - (to.left + to.width / 2),
    dy: from.top + from.height / 2 - (to.top + to.height / 2),
    fromRadius,
    toRadius,
  }
}

/** so deckend bleibt der Knopf, solange sein Fenster offen ist: er verschwindet nicht, er tritt zurück */
export const BUTTON_DIM = 0.6

const ramp = (x: number, from: number, to: number) => Math.min(1, Math.max(0, (x - from) / (to - from)))
const round = (x: number) => Math.round(x * 1e4) / 1e4 + 0

/**
 * Bild bei Fortschritt `p` (0 Knopf, 1 Fenster, darf bei einer Feder kurz über 1 hinaus):
 * - `x`, `y`, `sx`, `sy`: Verschiebung und Skalierung des Fensters (die Form)
 * - `rx`, `ry`: Eckenradius des Fensters in seinen eigenen px, so gewählt, dass er nach der Skalierung rund aussieht
 * - `cx`, `cy`: Skalierung der inneren Ebene, die die Verzerrung aufhebt: Der Inhalt wächst gleichmäßig mit der
 *   kleineren der beiden Seiten, passt also immer in die Form und wächst aus dem Knopf heraus (mit der größeren käme
 *   er bei einem breiten Knopf, etwa einer Listenzeile, übergroß herein und schrumpfte von außen ins Fenster)
 * - `content`: Deckkraft des Inhalts (blendet in der zweiten Hälfte ein), `skin`: Deckkraft der Haut in der Farbe des
 *   Knopfs (verblasst in der ersten)
 * - `shell`, `button`: Deckkraft des ganzen Fensters und des Knopfs: Der Knopf bleibt stehen und wird nur gedämpft
 *   (BUTTON_DIM), während das Fenster aus ihm wächst; ganz am Anfang blendet das Fenster ein, damit nichts aufflackert
 */
export function morphAt(p: number, s: MorphStart, dim = BUTTON_DIM) {
  const q = 1 - p
  const sx = s.sx + (1 - s.sx) * p
  const sy = s.sy + (1 - s.sy) * p
  const uniform = Math.min(sx, sy)
  const r = Math.max(0, s.fromRadius * q + s.toRadius * p)
  return {
    x: round(s.dx * q),
    y: round(s.dy * q),
    sx: round(sx),
    sy: round(sy),
    rx: round(r / sx),
    ry: round(r / sy),
    cx: round(uniform / sx),
    cy: round(uniform / sy),
    content: round(ramp(p, 0.3, 0.75)),
    skin: round(1 - ramp(p, 0, 0.45)),
    shell: round(ramp(p, 0, 0.18)),
    button: round(1 - (1 - dim) * ramp(p, 0, 0.3)),
  }
}

/**
 * Aus dem Knopf formen: Die Oberkante des Fensters hängt bündig am Knopf (beim Schließen ist sie zuerst dort, beim
 * Öffnen löst sie sich zuletzt), der Rest ist frei verformbar: Die Unterkante wird schneller schmal als sie
 * hochläuft, das Fenster wird also seitlich stark gequetscht und fließt wie aus einer Flasche aus dem Knopf. Die
 * Seiten laufen oben parallel zum Knopf und weiten sich weich zum Rumpf. Am Anfang und Ende genau Fenster und Knopf.
 * Die Form ist eine glatte Fläche (ein Pfad), der Inhalt bewegt sich als ein Stück darin.
 *
 * `closed`: 0 Fenster, 1 Knopf (darf bei einer Feder kurz darüber hinaus). Radien in px (Fenster, Knopf).
 */
/** over: wie stark das Fenster beim Überschwingen über seine Größe hinaus wächst */
export const FLASK = { top: 1.7, drop: 1.3, squeeze: 0.6, over: 0.3 }
/**
 * Für breite Zeilen, deren Fenster woanders steht (Listen): kein Flaschenhals, beide Kanten und Breiten laufen fast
 * gleichmäßig, die vordere Kante nur ein wenig voraus. So dehnt sich nichts, die Form gleitet als ein Stück.
 */
export const GLASS = { top: 1.15, drop: 1.05, squeeze: 1, over: 0.12 }
export type Flask = typeof FLASK
const easeOut = (x: number) => 1 - (1 - x) * (1 - x)
const smooth = (x: number) => x * x * (3 - 2 * x)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

export interface FunnelShape {
  top: number
  topWidth: number
  topX: number
  topRadius: number
  bottom: number
  bottomWidth: number
  bottomX: number
  bottomRadius: number
}

export function funnelShape(
  closed: number,
  win: Box,
  btn: Box,
  winRadius: number,
  btnRadius: number,
  /** die Unterkante darf an einer eigenen, weicheren Feder laufen */
  closedBottom = closed,
  flask: Flask = FLASK,
): FunnelShape {
  const c = Math.max(0, closed)
  const cc = clamp01(c)
  const atTop = easeOut(clamp01(cc * flask.top))
  const b = Math.max(0, closedBottom)
  const drop = clamp01(b) ** flask.drop + (b - clamp01(b))
  const squeeze = cc ** flask.squeeze
  const winX = win.left + win.width / 2
  const btnX = btn.left + btn.width / 2
  // schwingt die Feder über das Fenster hinaus (closed < 0), wird es kurz etwas breiter und länger, oben bleibt es hängen
  const wide = Math.max(0, -closed) * flask.over * win.width
  const long = Math.max(0, -closedBottom) * flask.over * win.height
  return {
    top: lerp(win.top, btn.top, atTop),
    topWidth: lerp(win.width, btn.width, atTop) + wide,
    topX: lerp(winX, btnX, atTop),
    topRadius: lerp(winRadius, btnRadius, atTop),
    bottom: lerp(win.top + win.height, btn.top + btn.height, drop) + long,
    bottomWidth: lerp(win.width, btn.width, squeeze) + wide,
    bottomX: lerp(winX, btnX, squeeze),
    bottomRadius: lerp(winRadius, btnRadius, cc),
  }
}

/**
 * Steht das Fenster über dem Knopf, hängt die Form unten am Knopf und fließt nach oben: dieselbe Rechnung, an der
 * Waagerechten gespiegelt
 */
export function funnelShapeFrom(
  closed: number,
  win: Box,
  btn: Box,
  winRadius: number,
  btnRadius: number,
  closedBottom = closed,
  flask: Flask = FLASK,
): FunnelShape {
  const up = win.top + win.height / 2 < btn.top + btn.height / 2
  if (!up) return funnelShape(closed, win, btn, winRadius, btnRadius, closedBottom, flask)
  const m = (b: Box): Box => ({ left: b.left, top: -(b.top + b.height), width: b.width, height: b.height })
  const f = funnelShape(closed, m(win), m(btn), winRadius, btnRadius, closedBottom, flask)
  return {
    top: -f.bottom,
    topWidth: f.bottomWidth,
    topX: f.bottomX,
    topRadius: f.bottomRadius,
    bottom: -f.top,
    bottomWidth: f.topWidth,
    bottomX: f.topX,
    bottomRadius: f.topRadius,
  }
}

/**
 * Trägheit der Form wie bei einem Tropfen: Solange sie schnell läuft, wird sie in Laufrichtung (senkrecht) länger und
 * quer dazu schmaler; hält sie an, federt sie kurz zurück (etwas gestaucht) und kommt zur Ruhe. `gain`: Dehnung je
 * px/ms, `max`: höchste Dehnung, `response`/`damping`: Feder, mit der die Dehnung dem Tempo folgt.
 */
export const INERTIA = { gain: 0.06, max: 0.15, response: 0.21, damping: 0.5 }
/** dieselbe Trägheit, aber gerade gedämpft: Die Form wird im Lauf länger und hält ohne Zurückfedern an */
export const INERTIA_STILL = { ...INERTIA, damping: 1 }

/** Dehnung je Schritt aus der Lage der Mitte je Schritt (`dt` ms Abstand); positiv länger, negativ gestaucht */
export function inertia(centers: number[], dt: number, o = INERTIA): number[] {
  const k = ((2 * Math.PI) / o.response) ** 2 / 1e6
  const c = (4 * Math.PI * o.damping) / o.response / 1e3
  let x = 0
  let v = 0
  return centers.map((y, i) => {
    const speed = i ? Math.abs(y - centers[i - 1]) / dt : 0
    const target = Math.min(o.max, o.gain * speed)
    v += (-k * (x - target) - c * v) * dt
    x += v * dt
    return Math.max(-o.max, Math.min(o.max, x))
  })
}

/** die Form um ihre Mitte gedehnt (`s` > 0 länger und schmaler, < 0 kürzer und breiter), Fläche etwa gleich */
export function stretchShape(f: FunnelShape, s: number): FunnelShape {
  if (!s) return f
  const mid = (f.top + f.bottom) / 2
  const half = ((f.bottom - f.top) / 2) * (1 + s)
  const q = 1 / Math.sqrt(1 + s)
  return { ...f, top: mid - half, bottom: mid + half, topWidth: f.topWidth * q, bottomWidth: f.bottomWidth * q }
}

/**
 * die Form um `d` px nach innen gerückt: Ein Rand der Breite 2·d auf diesem Umriss liegt dann wie ein CSS-Rand ganz
 * innerhalb der Form (ein SVG-Strich liegt halb außen, das Fenster wirkte bis zur Übergabe einen halben Pixel größer)
 */
export function insetShape(f: FunnelShape, d: number): FunnelShape {
  if (!d) return f
  return {
    ...f,
    top: f.top + d,
    bottom: f.bottom - d,
    topWidth: Math.max(0, f.topWidth - 2 * d),
    bottomWidth: Math.max(0, f.bottomWidth - 2 * d),
    topRadius: Math.max(0, f.topRadius - d),
    bottomRadius: Math.max(0, f.bottomRadius - d),
  }
}

/** wie weit die Form vom Fenster (0) zum Knopf (1) ist: die Kante oder Breite, die noch am weitesten weg ist */
export function shapeClosed(f: FunnelShape, win: Box, btn: Box) {
  const part = (now: number, from: number, to: number) => (Math.abs(to - from) < 0.5 ? 1 : (now - from) / (to - from))
  const done = Math.min(
    part(f.top, win.top, btn.top),
    part(f.bottom, win.top + win.height, btn.top + btn.height),
    part(f.topWidth, win.width, btn.width),
    part(f.bottomWidth, win.width, btn.width),
  )
  return Math.min(1, Math.max(0, done))
}

/**
 * Übergabe zwischen Form und echtem Knopf oder Fenster: So weit (px) dürfen Kanten und Breiten der Form höchstens
 * danebenliegen. Bei einem Pixel rückte das echte Fenster beim Erscheinen sichtbar nach
 */
export const HANDOFF_PX = 0.25

/** wie weit (px) die Form vom Kästchen `b` abweicht: die Kante oder Breite, die am weitesten danebenliegt */
function missOf(f: FunnelShape, b: Box) {
  return Math.max(
    Math.abs(f.top - b.top),
    Math.abs(f.bottom - (b.top + b.height)),
    Math.abs(f.topWidth - b.width),
    Math.abs(f.bottomWidth - b.width),
    Math.abs(f.topX - (b.left + b.width / 2)),
    Math.abs(f.bottomX - (b.left + b.width / 2)),
  )
}

/**
 * Wann die Form zum ersten Mal genau der Knopf ist (Index in `shapes`): Oben- und Unterkante, beide Breiten und die
 * Mitte liegen höchstens `tolerance` px daneben. Sonst das Bild, das ihm in der zweiten Hälfte am nächsten kommt.
 */
export function fitIndex(shapes: FunnelShape[], btn: Box, tolerance = HANDOFF_PX) {
  const first = shapes.findIndex((f) => missOf(f, btn) <= tolerance)
  if (first >= 0) return first
  let best = shapes.length - 1
  for (let k = Math.floor(shapes.length / 2); k < shapes.length; k++)
    if (missOf(shapes[k], btn) < missOf(shapes[best], btn)) best = k
  return best
}

/**
 * Ab wann die Form beim Öffnen ruht (Index in `shapes`): Von dort bis zum Ende liegt sie höchstens `tolerance` px neben
 * dem Fenster, auch nach dem Überschwingen. Spätestens das letzte Bild
 */
export function restIndex(shapes: FunnelShape[], win: Box, tolerance = HANDOFF_PX) {
  for (let k = shapes.length - 1; k >= 0; k--)
    if (missOf(shapes[k], win) > tolerance) return Math.min(shapes.length - 1, k + 1)
  return 0
}

/** halbe Breite und Mitte in der Höhe `t` (0 oben … 1 unten): oben parallel zum Knopf, weich zum Rumpf geweitet */
export function funnelProfile(f: FunnelShape, t: number) {
  const k = smooth(t)
  return { half: lerp(f.topWidth, f.bottomWidth, k) / 2, x: lerp(f.topX, f.bottomX, k) }
}

/** Umriss als SVG-Pfad, oben und unten mit runden Ecken */
export function funnelPath(f: FunnelShape, samples = 48): string {
  const h = Math.max(0.5, f.bottom - f.top)
  const left: string[] = []
  const right: string[] = []
  for (let k = 0; k <= samples; k++) {
    const y = (h * k) / samples
    const { half, x } = funnelProfile(f, k / samples)
    const upper = y < h / 2
    const r = Math.min(upper ? f.topRadius : f.bottomRadius, h / 2, half)
    const d = upper ? y : h - y
    const cut = d < r ? r - Math.sqrt(Math.max(0, r * r - (r - d) * (r - d))) : 0
    left.push(`${round(x - half + cut)},${round(f.top + y)}`)
    right.push(`${round(x + half - cut)},${round(f.top + y)}`)
  }
  return `M${left.join('L')}L${right.reverse().join('L')}Z`
}

/** wo der Inhalt sitzt: über die ganze Höhe, so breit wie die Form auf halber Höhe */
export function funnelContent(f: FunnelShape): Box {
  const mid = funnelProfile(f, 0.5)
  return { left: mid.x - mid.half, top: f.top, width: mid.half * 2, height: Math.max(1, f.bottom - f.top) }
}

/**
 * Nachlaufen: Ein Wert, der einem anderen mit Trägheit folgt (eine gedämpfte Feder), etwa der Inhalt eines Fensters,
 * der seiner Form hinterherläuft und am Ziel nachschwingt. `values` Bild für Bild im Abstand `frameMs`; das letzte
 * Bild ist genau der letzte Wert.
 */
export const FOLLOW = { period: 0.3, damping: 0.35 }
export function follow(values: number[], frameMs: number, { period, damping } = FOLLOW): number[] {
  const w = (2 * Math.PI) / period
  const sub = 8
  const dt = frameMs / 1000 / sub
  let x = values[0] ?? 0
  let v = 0
  return values.map((goal, i) => {
    if (i === values.length - 1) return goal
    for (let k = 0; k < sub; k++) {
      v += (w * w * (goal - x) - 2 * damping * w * v) * dt
      x += v * dt
    }
    return round(x)
  })
}
