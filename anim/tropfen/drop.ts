// Ein Knopf, der sich wie ein Wassertropfen aus dem Rand der Rolle bildet („Zurück zu Momo“). Rand und Pille sind
// Abstandsfelder, die weich ineinanderfließen (wie Quecksilber): Erst wölbt sich der Rand breit und flach, daraus
// wächst der Tropfen, zieht einen Hals, der reißt, und streckt sich zur Pille mit Text. Weil es eine einzige Form ist,
// gibt es keine Nähte zwischen Wölbung, Hals und Tropfen. Hier nur die Form und die Feder; Darstellung in
// components/PullDrop.svelte (am Finger) und EdgeDrop.svelte (Knopf).

/** Lage der Pille, wenn sie ganz gelöst ist (px): Breite, Höhe, Abstand zum Rand */
export interface DropSize {
  width: number
  height: number
  gap: number
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const ramp = (x: number, a: number, b: number) => clamp01((x - a) / (b - a))
const smooth = (x: number) => x * x * (3 - 2 * x)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Abschnitte des Wegs (Anteil 0 bis 1, 1 = weit genug zum Loslassen) */
export const DROP = {
  /** bis hier wächst der Tropfen zur vollen Höhe */
  swell: 0.4,
  /** von hier bis `free` wandert er aus dem Rand an seinen Platz */
  leave: 0.2,
  free: 0.74,
  /** von `stretch` bis `long` zieht er sich zur Pille in die Länge */
  stretch: 0.4,
  long: 0.94,
  /** so weit fließen Rand und Tropfen ineinander (Anteil der Höhe des Knopfs, als Radius): breite, flache Wölbung */
  melt: 3.4,
  /** von hier bis `dry` wird das Ineinanderfließen schwächer, der Hals dünner, bis er reißt */
  thin: 0.4,
  dry: 0.8,
  /** so tief sitzt der Tropfen am Anfang im Rand (Anteil seines Radius) */
  sunk: 1.2,
}

export interface DropShape {
  /** halbe Höhe der Pille, Lage ihres randnahen Endes (Abstand zum Rand), Länge ihres geraden Teils */
  r: number
  near: number
  straight: number
  /** wie weit Rand und Pille ineinanderfließen (px) */
  melt: number
}

/** `melt` wie `DROP.melt`: kleiner für Knöpfe nah an der Unterkante, damit die Wölbung nicht über sie hinausragt */
export function dropShape(p: number, size: DropSize, melt = DROP.melt): DropShape {
  const R = size.height / 2
  const grown = smooth(ramp(p, 0, DROP.swell))
  const r = R * grown
  return {
    r,
    near: lerp(-DROP.sunk * r, size.gap, smooth(ramp(p, DROP.leave, DROP.free))),
    straight: Math.max(0, size.width - size.height) * smooth(ramp(p, DROP.stretch, DROP.long)),
    melt: R * melt * grown * (1 - smooth(ramp(p, DROP.thin, DROP.dry))),
  }
}

/**
 * Die Pille in die Länge ziehen (`extra` px, negativ staucht) und verschieben (`shift` px vom Rand weg), ohne dass sie
 * an Fläche gewinnt oder verliert: länger heißt dünner. Für Trägheit beim schnellen Ziehen und das Nachwabbeln.
 */
export function dropStretch(s: DropShape, extra: number, shift = 0): DropShape {
  if (s.r <= 0 || (extra === 0 && shift === 0)) return s
  const area = Math.PI * s.r * s.r + 2 * s.r * s.straight
  // nie kürzer als ein Kreis
  const straight = Math.max(0, s.straight + extra)
  const r = (-2 * straight + Math.sqrt(4 * straight * straight + 4 * Math.PI * area)) / (2 * Math.PI)
  const center = s.near + s.r + s.straight / 2
  return { ...s, r, straight, near: center - r - straight / 2 + shift }
}

/** hängt die Pille noch über einen Hals am Rand? */
export function dropAttached(s: DropShape): boolean {
  if (s.r <= 0) return false
  if (s.near <= START) return true
  for (let i = 0; i <= 12; i++) if (dropField(s, START + ((s.near + s.r - START) * i) / 12, 0) > 0) return false
  return true
}

/** polynomisches weiches Minimum zweier Abstandsfelder: vereinigt sie mit runden Kehlen */
function smin(a: number, b: number, k: number) {
  if (k <= 0) return Math.min(a, b)
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - (h * h * k) / 4
}

/** Abstandsfeld der Form (negativ innen) im Abstand `d` vom Rand und `y` von der Mittellinie */
export function dropField(s: DropShape, d: number, y: number) {
  const a = s.near + s.r
  const b = a + s.straight
  const c = Math.min(b, Math.max(a, d))
  const pill = Math.hypot(d - c, y) - s.r
  // der Rand ist eine Fläche: Abstand ist der Weg dorthin
  return smin(d, pill, s.melt)
}

/** halbe Höhe der Form im Abstand `d` vom Rand (das Feld wächst mit |y|, darum genügt Halbieren) */
export function dropHalf(s: DropShape, d: number): number {
  if (s.r <= 0 || dropField(s, d, 0) > 0) return 0
  let lo = 0
  let hi = 4 * (s.r + s.melt) + 1
  for (let i = 0; i < 26; i++) {
    const m = (lo + hi) / 2
    if (dropField(s, d, m) <= 0) lo = m
    else hi = m
  }
  return lo
}

/** Ende der Form (Abstand vom Rand); das Ineinanderfließen kann sie etwas über die Pille hinaus wölben */
export const dropEnd = (s: DropShape) => s.near + 2 * s.r + s.straight + s.melt / 4

const r2 = (x: number) => Math.round(x * 100) / 100 + 0
/** so nah am Rand beginnt der Umriss; davor ist alles Rand */
const START = 0.3

/**
 * Umriss als SVG-Pfad. `edge` ist die x-Lage des Rands, `side` 1, wenn die Form nach links in die Fläche wächst
 * (rechter Rand), sonst -1; `cy` die Mitte.
 */
export function dropPath(s: DropShape, edge: number, side: 1 | -1, cy: number): string {
  const end = dropEnd(s)
  if (s.r <= 0 || end <= START) return ''
  // dicht am Rand (dort läuft die Wölbung flach aus) und an den runden Enden der Pille
  const ds = new Set<number>()
  const n = 90
  for (let i = 0; i <= n; i++) ds.add(START + (end - START) * (i / n) ** 1.6)
  const a = s.near + s.r
  const b = a + s.straight
  for (let i = 0; i <= 16; i++) {
    const c = Math.cos((Math.PI / 2) * (i / 16))
    ds.add(a - s.r * c)
    ds.add(b + s.r * c)
  }
  const list = [...ds].filter((d) => d >= START && d <= end).sort((x, y) => x - y)
  const half = list.map((d) => dropHalf(s, d))
  const x = (d: number) => r2(edge - side * d)
  const top = list.map((d, i) => `${x(d)},${r2(cy - half[i])}`)
  const bottom = list.map((d, i) => `${x(d)},${r2(cy + half[i])}`).reverse()
  // am Rand ein Stück über ihn hinaus, damit die Wölbung nahtlos aus dem Rand kommt
  const out = r2(edge + side * 4)
  return `M${out},${r2(cy - half[0])}L${top.join('L')}L${bottom.join('L')}L${out},${r2(cy + half[0])}Z`
}

/** ein Schritt einer Feder (Antwortzeit s, Nachschwingen 0 bis 1) zum Ziel; gibt Lage und Tempo zurück */
export function springStep(x: number, v: number, target: number, dt: number, response = 0.38, bounce = 0.22) {
  const k = ((2 * Math.PI) / response) ** 2
  const c = (4 * Math.PI * (1 - bounce)) / response
  const steps = Math.max(1, Math.ceil(dt / 0.004))
  const h = dt / steps
  for (let i = 0; i < steps; i++) {
    v += (k * (target - x) - c * v) * h
    x += v * h
  }
  return { x, v }
}
