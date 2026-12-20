// Menüleiste am Handy wischen: Die Seiten der drei Reiter liegen nebeneinander wie Blätter auf einem Streifen, und der
// Streifen gleitet mit dem Tropfen der Leiste (lib/glide.ts, `track`). Steht der Tropfen zwischen zwei Reitern, sieht man
// von beiden Seiten je einen Teil; nach dem Loslassen folgen die Seiten dem Tropfen bis an seinen Platz, mit seinem
// Schwung. Ein Tipp auf einen Reiter schiebt sie genauso hinüber (`slide`).
//
// Hebt sich der Tropfen, heben sich auch die Seiten: Sie werden etwas kleiner, bekommen runde Ecken und Schatten, und
// zwischen ihnen öffnet sich ein Spalt über einem dunkleren Grund. Der Inhalt unter der Kopfzeile zieht ein wenig
// hinterher (Feder) und wippt beim Ankommen nach.
//
// Gewischt wird auf einer Bühne: einer festen Fläche über der Seite mit einem Blatt je Reiter, darin ein Abbild seiner
// Seite (Kopien der Elemente, die nichts mehr tun). Sie entsteht, sobald ein Finger die Leiste berührt (`prime`), erst
// fast unsichtbar und mit allen Blättern übereinander, damit der Browser alles schon zeichnet. Beim Wischen ändert sich
// auf ihr nur, wo die Blätter stehen und wie groß sie sind (transform und opacity fertig gezeichneter Ebenen): Nichts
// wird eingefügt, neu gemalt oder aufgebaut. Chrome am Handy zeigte neue oder neu zu malende Flächen sonst manchmal ein,
// zwei Bilder lang leer (im Dunkelmodus „schwarz“), vor allem bei schnellem Wischen. Die echte Seite ist so lange
// unsichtbar. Fahren die Seiten von selbst (nach einem Tipp oder dem Loslassen), rechnet der Pager ihre Bahn voraus
// und lässt sie den Browser als Animation abspielen (`glidePath`): Die läuft auch weiter, während die App die neue
// Seite aufbaut. So wechselt der Reiter schon im Auslaufen der Fahrt, unter der Bühne, und die neue Seite nimmt
// Berührungen an, sobald sie steht. Gezeichnet wird sie, wenn die Fahrt endet, unter der Bühne (die dabei einen Hauch
// durchsichtig ist, sonst gälte die Seite darunter als verdeckt und würde nicht gezeichnet); die Bühne geht, sobald
// das geschehen ist und die Eingangsanimationen der Seite durch sind, oder gleich, wenn man in die Seite greift.
// Danach liegt sie noch kurz fast unsichtbar bereit, fürs nächste Wischen.
//
// Abbilder: Die offene Seite wird bei der Berührung frisch abgebildet. Beim Verlassen eines Reiters bleibt sein Abbild
// gemerkt (`remember`; nach dem Wischen ist es sein Blatt), und Reiter, die noch nie offen waren, baut die Leiste kurz
// nach dem Start unsichtbar einmal auf (`preload`). Fehlt ein Abbild doch, bleibt sein Blatt leer.
import { springStep } from './spring'
import { LIQUID } from './liquid'

/** so weit (Seitenbreiten) dürfen die Seiten über die erste und letzte hinaus mitgehen, wenn der Tropfen überläuft */
export const PAGER_OVER = 0.06
/** so lange (ms) wartet ein Wechsel höchstens darauf, dass der Router die neue Seite zeigt */
const SWITCH_MS = 1200
/**
 * so lange (ms) nach dem Loslassen wartet der Wechsel: Wer gleich weiter wischt, soll nicht in den Aufbau der Seite
 * geraten (der die App am Handy kurz anhält). Nach einem Tipp wartet er nur auf das Auslaufen der Fahrt (`TAIL`).
 */
const SWITCH_IDLE = 300
/** so lange (ms) liegt neuer Inhalt der Bühne mindestens unsichtbar bereit, bevor sie die Seite ersetzt */
const PRIME_LEAD = 90
/**
 * so nah (Seitenbreiten) am Ziel läuft eine Fahrt der Seiten aus: Ab dann baut die App die neue Seite auf, sobald der
 * Tropfen gelandet ist (das kommt nach einem Tipp kurz danach). Das hält sie am Handy kurz an; die Seiten fahren im
 * Browser weiter, der Tropfen steht schon. Gezeichnet wird die neue Seite erst, wenn die Seiten stehen (oder man sie
 * berührt): Zeichnen kostet sonst Bilder der Fahrt.
 */
const TAIL = 0.05
/**
 * Nach dem Wechsel bleibt die Bühne über der neuen Seite: mindestens so viele Bilder und ms (bis sie gezeichnet ist),
 * höchstens `max` ms, solange ihre Eingangsanimationen laufen (etwa der Strich unter der gewählten Station; das
 * Abbild zeigt sie schon am Ende)
 */
export const COVER = { frames: 3, min: 120, max: 600 }
/** so lange (ms) bleibt die Bühne nach dem Wischen oder einer Berührung bereit liegen */
const PRIMED_MS = 2500
/** Deckkraft der bereitliegenden Bühne: nicht 0, sonst zeichnet Chrome sie nicht vor */
const PRIMED = '0.002'
/** Deckkraft, solange die echte Seite unter der Bühne gezeichnet wird: nicht 1, sonst gälte sie als verdeckt */
const SEE_THROUGH = '0.999'
/** Grund zwischen angehobenen Seiten */
const GROUND = 'color-mix(in srgb, var(--bg), #000 5%)'

/**
 * Angehobene Seiten: so viel kleiner, Spalt und Ecken (px); Inhalt zieht nach (Anteil des Abstands zur Kopfzeile,
 * höchstens `lagMax` px) mit einer Feder, die beim Ankommen einmal nachwippt; Feder des Anhebens
 */
export const SHEET = {
  shrink: 0.035,
  gap: 10,
  radius: 12,
  lag: 0.14,
  lagMax: 40,
  follow: { response: 0.34, bounce: 0.45 },
  lift: { response: 0.45, bounce: 0 },
}

/**
 * Lage `at` (px) als Bruchteil der Plätze mit den Mitten `x`: 0 auf dem ersten, 1,5 mitten zwischen dem zweiten und
 * dritten. Über die Enden hinaus geht es mit dem Abstand der letzten beiden weiter.
 */
export function tabFraction(x: number[], at: number): number {
  const n = x.length
  if (n < 2) return 0
  if (at <= x[0]) return (at - x[0]) / (x[1] - x[0] || 1)
  for (let i = 0; i < n - 1; i++) if (at <= x[i + 1]) return i + (at - x[i]) / (x[i + 1] - x[i] || 1)
  return n - 1 + (at - x[n - 1]) / (x[n - 1] - x[n - 2] || 1)
}

/**
 * Lage der Seiten, wenn sie um `lift` (0 bis 1) angehoben sind: Maßstab, Abstand von Seite zu Seite (px), Ecken (px) und
 * wie weit der Inhalt hinter der Kopfzeile zurückbleibt (px), wenn die nachziehende Lage `trail` ist
 */
export function sheetAt(width: number, f: number, trail: number, lift: number) {
  const scale = 1 - SHEET.shrink * lift
  const pitch = width * scale + SHEET.gap * lift
  const lag = Math.max(-SHEET.lagMax, Math.min(SHEET.lagMax, (f - trail) * pitch * SHEET.lag))
  return { scale, pitch, radius: SHEET.radius * lift, lag }
}

/** Tipp auf einen Reiter: Die Seiten gleiten mit dieser Feder hinüber und heben sich dabei so weit (0 bis 1) */
export const TAP = { response: 0.42, bounce: 0.08, lift: 0.6 }

/** Feder als Antwortzeit (s) und Nachschwingen (0 bis 1) */
export type Spring = { response: number; bounce: number }
/** Stand der Seiten: Lage `f` (Bruchteil der Reiter), nachziehender Inhalt `trail`, Anheben `lift`, je mit Tempo je s */
export type Pose = { f: number; v: number; trail: number; vtrail: number; lift: number; vlift: number }
/** Takt (s) der vorausberechneten Bahn einer Fahrt */
export const GLIDE_FRAME = 1 / 60

/** steht alles am Ziel `goal`, so nah, dass man den letzten Schritt nicht sieht? */
export function settled(p: Pose, goal: number): boolean {
  return (
    Math.abs(goal - p.f) < 0.0005 &&
    Math.abs(p.v) < 0.01 &&
    Math.abs(goal - p.trail) < 0.002 &&
    Math.abs(p.vtrail) < 0.02 &&
    Math.abs(p.lift) < 0.002 &&
    Math.abs(p.vlift) < 0.02
  )
}

/**
 * Bahn einer Fahrt der Seiten von `from` zum Reiter `goal`, ein Stand je `GLIDE_FRAME` bis alles steht (höchstens
 * 3 s); der letzte ist genau das Ziel. Die Lage folgt der Feder `spring`; unterwegs sind die Seiten bis `lift`
 * angehoben und setzen sich auf dem letzten Stück, der Inhalt zieht nach wie beim Wischen.
 */
export function glidePath(from: Pose, goal: number, spring: Spring, lift: number): Pose[] {
  const path = [{ ...from }]
  let p = { ...from }
  for (let i = 0; i < 3 / GLIDE_FRAME && !settled(p, goal); i++) {
    const a = springStep(p.f, p.v, goal, GLIDE_FRAME, spring.response, spring.bounce)
    const t = springStep(p.trail, p.vtrail, a.x, GLIDE_FRAME, SHEET.follow.response, SHEET.follow.bounce)
    const aim = Math.abs(goal - a.x) > 0.35 ? lift : 0
    const l = springStep(p.lift, p.vlift, aim, GLIDE_FRAME, SHEET.lift.response, SHEET.lift.bounce)
    p = { f: a.x, v: a.v, trail: t.x, vtrail: t.v, lift: l.x, vlift: l.v }
    path.push(p)
  }
  path[path.length - 1] = { f: goal, v: 0, trail: goal, vtrail: 0, lift: 0, vlift: 0 }
  if (path.length < 2) path.push({ ...path[0] })
  return path
}

/** Stand der Bahn `path` nach `ms`, zwischen zwei Ständen gemittelt (so spielt der Browser sie ab) */
export function poseAt(path: Pose[], ms: number): Pose {
  const at = Math.max(0, ms / (GLIDE_FRAME * 1000))
  const i = Math.min(path.length - 1, Math.floor(at))
  const a = path[i]
  const b = path[Math.min(path.length - 1, i + 1)]
  const t = Math.min(1, at - i)
  const out = { ...a }
  for (const k of Object.keys(a) as (keyof Pose)[]) out[k] = a[k] + (b[k] - a[k]) * t
  return out
}

/** Dauer (ms) einer Bahn */
export const glideMs = (path: Pose[]) => (path.length - 1) * GLIDE_FRAME * 1000

/**
 * Ecken eines Blatts: Kantenlänge (px im Blatt) der Masken, die beim Anheben aus den Ecken wachsen (Maßstab = Anheben).
 * So misst die Rundung am voll angehobenen, verkleinerten Blatt `SHEET.radius`.
 */
export const CORNER = SHEET.radius / (1 - SHEET.shrink)
/** Größe (px) der runden Fläche in einer Maske, deren Schatten den des Blatts an der Ecke nachbildet */
const CORNER_BOX = 120
/**
 * so weit (px) ragen die Masken über den Rand des Blatts hinaus: Am Rand mischt der Browser beim Verschieben und
 * Verkleinern ein Pixel aus Blatt und Grund, ohne Überstand schimmerte dort die helle Fläche des Blatts als feine Linie
 */
const CORNER_EDGE = 1

/**
 * Liegt ein Element der Seite vorn, über dem nachziehenden Inhalt? Die Kopfzeile (`lead`) und alles, was über ihr liegt
 * (`z` größer als ihr z-index `leadZ`, etwa Fenster). `z` null: kein eigener z-index.
 */
export function inFront(lead: boolean, z: number | null, leadZ: number): boolean {
  return lead || (z !== null && z > leadZ)
}

/** Bildschirm beim Aufnehmen eines Abbilds: Breite, Höhe, Schriftgröße der Wurzel */
export type ScreenKey = { w: number; h: number; font: string }

/**
 * Passt ein Abbild vom Bildschirm `then` zum Bildschirm `now`? Frisch nur, wenn alles gleich ist; bei gleicher Breite
 * ist es noch brauchbar (besser als ein leeres Blatt); bei anderer Breite stünde alles schief.
 */
export function shotFit(then: ScreenKey, now: ScreenKey): 'fresh' | 'stale' | 'off' {
  if (then.w !== now.w) return 'off'
  return then.h === now.h && then.font === now.font ? 'fresh' : 'stale'
}

/** Darf die Bühne nach dem Wechsel gehen? `frames` und `ms` seit dem Wechsel, `animating`: in der Seite läuft noch etwas */
export function coverDone(frames: number, ms: number, animating: boolean): boolean {
  if (frames < COVER.frames || ms < COVER.min) return false
  return !animating || ms >= COVER.max
}

export interface TabPager {
  /**
   * Lage des Tropfens als Bruchteil der Reiter und wie weit er angehoben ist, `held`: am Finger (sonst landet er nach
   * dem Loslassen); null: er steht, die Seiten setzen sich
   */
  track(at: number | null, lift?: number, held?: boolean): void
  /** losgelassen über Reiter `index` (oder nach dem Wischen auf ihn getippt) */
  release(index: number): void
  /** Finger auf der Leiste: Bühne mit frischem Abbild schon bereitlegen, damit sie gezeichnet ist, wenn gewischt wird */
  prime(): void
  /** Tipp auf Reiter `index`: Die Seiten gleiten von selbst hinüber; false, wenn das nicht geht (keine App-Fläche) */
  slide(index: number): boolean
  /** läuft gerade ein Wischen? Dann wechselt der Reiter ohne Überblenden */
  active(): boolean
  /** Abbild der Seite merken, die gerade offen ist (vor dem Wechsel zu einem anderen Reiter) */
  remember(): void
  /**
   * Reiter `index` unsichtbar aufbauen und sein Abbild merken, wenn keins bereitliegt oder es frisch sein soll
   * (`fresh`, nicht bei gescrollt verlassenen Seiten). `render` baut die Seite in `host` und gibt zurück, wie sie
   * wieder abgebaut wird.
   */
  preload(index: number, render: (host: HTMLElement) => () => void, fresh?: boolean): Promise<void>
  stop(): void
}

/** Kinder der App-Fläche, die zur Seite gehören (nicht Leiste, Momo, Ton-Hinweis, Update-Zeile, Bühne) */
const VIEWS = ':scope > :not(nav.tabbar, .momo-layer, .tip, .update, [data-pager], [inert])'
/** führt (zieht nicht nach) */
const LEAD = '.header'

/** Kopie eines Elements der Seite: liegt sie vorn (siehe `inFront`), und wie weit war darin gescrollt */
type Part = { el: HTMLElement; front: boolean; scrolled: { i: number; left: number; top: number }[] }
/**
 * Abbild einer Seite. `top`: war nicht gescrollt (nur solche frischt `preload` auf, eine gescrollte käme dort zurück,
 * wo sie war). `live`: von der echten Seite, unter `at` (Adresse und Scroll-Lage), zur Zeit `taken`
 */
type Shot = { parts: Part[]; key: ScreenKey; top: boolean; live: boolean; at: string; taken: number }

/**
 * Abbilder je Reiter, über die Lebenszeit einer Leiste hinaus (die Leiste verschwindet in Lektionen und Übungsrunden)
 */
const shots = new Map<number, Shot>()
const screenKey = (): ScreenKey => ({
  w: innerWidth,
  h: innerHeight,
  font: getComputedStyle(document.documentElement).fontSize,
})
const here = () => `${location.hash}@${Math.round(scrollY)}`

function shoot(els: HTMLElement[], live: boolean): Shot {
  return { parts: snapshot(els), key: screenKey(), top: scrollY < 2, live, at: here(), taken: performance.now() }
}

/** z-index eines Elements, null ohne eigenen */
function zOf(el: HTMLElement): number | null {
  const z = getComputedStyle(el).zIndex
  return z === 'auto' ? null : Number(z) || 0
}

/** Stile, die an der echten Seite nur für den Augenblick gesetzt sind (Federn, Übergänge, Verstecken), nicht in Kopien */
const LIVE_STYLE = ['translate', 'scale', 'clipPath', 'transformOrigin', 'visibility', 'opacity', 'willChange'] as const

/** Kopien der Elemente `els`, die nichts mehr tun, an der Stelle des Bildschirms, an der die Elemente stehen */
function snapshot(els: HTMLElement[]): Part[] {
  const leads = els.filter((el) => el.matches(LEAD)).map((el) => zOf(el) ?? 0)
  const leadZ = leads.length ? Math.max(...leads) : Infinity
  return els.map((el) => {
    const at = rectOf(el)
    const z = zOf(el)
    const g = el.cloneNode(true) as HTMLElement
    // Ids in SVG bleiben: Verläufe, Masken und <use> (Momo, Landschaft) verweisen darauf, und ist die echte Seite
    // fort, fände die Kopie sie sonst nicht mehr
    for (const x of [g, ...g.querySelectorAll('[id]')]) if (!x.closest('svg')) x.removeAttribute('id')
    g.dataset.ghost = ''
    g.inert = true
    for (const p of LIVE_STYLE) g.style[p] = ''
    Object.assign(g.style, {
      position: 'absolute',
      left: `${at.left}px`,
      top: `${at.top}px`,
      width: `${at.right - at.left}px`,
      height: `${at.bottom - at.top}px`,
      margin: '0',
      boxSizing: 'border-box',
      zIndex: String(z ?? 0),
      pointerEvents: 'none',
    })
    // Kopien merken sich nicht, wie weit gescrollt war (die Rolle stünde am Anfang statt bei Momo)
    const from = [el, ...el.querySelectorAll('*')]
    const scrolled = from.flatMap((x, i) =>
      x.scrollLeft || x.scrollTop ? [{ i, left: x.scrollLeft, top: x.scrollTop }] : [],
    )
    return { el: g, front: inFront(el.matches(LEAD), z, leadZ), scrolled }
  })
}

/** Lage ohne eine eigene Verschiebung (Federn am Seitenrand, lib/edge-bounce.ts) */
function rectOf(el: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const t = el.style.translate
  const s = el.style.scale
  el.style.translate = ''
  el.style.scale = ''
  const r = el.getBoundingClientRect()
  el.style.translate = t
  el.style.scale = s
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

/** ein Blatt auf der Bühne: Fläche, nachziehender Inhalt, Vorderes (Kopfzeile), Ecken, Schatten darunter */
type Sheet = {
  index: number
  el: HTMLElement
  back: HTMLElement
  front: HTMLElement
  corners: HTMLElement[]
  shadow: HTMLElement
  shot: Shot | null
}
/** `size`: Länge (px) der Bühne entlang der Fahrt; `vertical`: Die Seiten liegen untereinander (Leiste links) */
type Stage = { el: HTMLElement; tint: HTMLElement; sheets: Sheet[]; key: ScreenKey; size: number; vertical: boolean }

/** Ecken: an welchen Kanten sie sitzen */
const CORNERS = [
  { x: 'left', y: 'top' },
  { x: 'right', y: 'top' },
  { x: 'left', y: 'bottom' },
  { x: 'right', y: 'bottom' },
] as const

/** Fläche über dem ganzen Blatt (oder der ganzen Bühne) */
function layer(parent: HTMLElement, style: Partial<CSSStyleDeclaration>): HTMLElement {
  const el = document.createElement('div')
  Object.assign(el.style, { position: 'absolute', inset: '0' }, style)
  parent.append(el)
  return el
}

/**
 * Bühne bauen: Grund, darüber die Schatten aller Blätter (so fallen sie nur auf den Grund, nie auf ein Nachbarblatt),
 * darüber die Blätter. Jedes Teil, das sich bewegt, ist eine eigene Ebene mit fester Auflösung (will-change), damit
 * Verschieben und Verkleinern nichts neu zeichnet. `vertical`: Die Seiten liegen untereinander, die Bühne neben der
 * Leiste links (über der Fläche der Seiten, `padding-left` der App).
 */
function build(app: HTMLElement, count: number, vertical: boolean): Stage {
  // Breite der Leiste links, neben der die Seiten liegen
  const nav = vertical ? parseFloat(getComputedStyle(app).paddingLeft) || 0 : 0
  const el = document.createElement('div')
  el.dataset.pager = ''
  el.setAttribute('aria-hidden', 'true')
  Object.assign(el.style, {
    position: 'fixed',
    inset: '0',
    left: `${nav}px`,
    zIndex: '9',
    overflow: 'hidden',
    contain: 'strict',
    background: 'var(--bg)',
    opacity: PRIMED,
    pointerEvents: 'none',
    touchAction: 'none',
  })
  const tint = layer(el, { background: GROUND, opacity: '0', willChange: 'opacity' })
  const shadows = Array.from({ length: count }, () =>
    layer(el, { borderRadius: `${CORNER}px`, boxShadow: 'var(--shadow-float)', willChange: 'transform, opacity' }),
  )
  const sheets = shadows.map((shadow, index): Sheet => {
    // das Blatt bewegt sich als Ganzes; darin die Fläche, die den nachziehenden Inhalt beschneidet, und die Ecken
    const s = layer(el, { willChange: 'transform' })
    const page = layer(s, { overflow: 'hidden', background: 'var(--bg)' })
    // die Abbilder liegen an ihrer Stelle auf dem Bildschirm: Ihre Flächen beginnen am linken Rand, auch neben der Leiste
    const back = layer(page, { overflow: 'hidden', willChange: 'transform', left: `${-nav}px` })
    const front = layer(page, { overflow: 'hidden', willChange: 'transform', left: `${-nav}px` })
    // Maske einer Ecke: außerhalb einer runden Fläche Grund samt dem Schatten, den das Blatt dort wirft (ohne ihn wirkte
    // die Ecke im Dunkeln eckig, Grund und Seite sind fast gleich dunkel), innen durchsichtig. Sie wächst aus der Ecke.
    const out = `${-CORNER_EDGE}px`
    const at = (side: string) => `${side === 'left' || side === 'top' ? CORNER_EDGE : CORNER}px`
    const corners = CORNERS.map((c) => {
      const m = document.createElement('div')
      Object.assign(m.style, {
        position: 'absolute',
        [c.x]: out,
        [c.y]: out,
        width: `${CORNER + CORNER_EDGE}px`,
        height: `${CORNER + CORNER_EDGE}px`,
        overflow: 'hidden',
        transformOrigin: `${at(c.x)} ${at(c.y)}`,
        willChange: 'transform',
      })
      const round = document.createElement('div')
      Object.assign(round.style, {
        position: 'absolute',
        [c.x]: `${CORNER_EDGE}px`,
        [c.y]: `${CORNER_EDGE}px`,
        width: `${CORNER_BOX}px`,
        height: `${CORNER_BOX}px`,
        borderRadius: `${CORNER}px`,
        boxShadow: `var(--shadow-float), 0 0 0 ${CORNER_BOX}px ${GROUND}`,
      })
      m.append(round)
      s.append(m)
      return m
    })
    return { index, el: s, back, front, corners, shadow, shot: null }
  })
  app.append(el)
  const size = (vertical ? el.clientHeight : el.clientWidth) || (vertical ? innerHeight : innerWidth)
  return { el, tint, sheets, key: screenKey(), size, vertical }
}

/** zuletzt gesetzte Werte je Element: nur Änderungen schreiben (jedes Schreiben kostet den Browser einen Abgleich) */
const written = new WeakMap<HTMLElement, Map<string, string>>()
function put(el: HTMLElement, prop: 'transform' | 'opacity', value: string) {
  let m = written.get(el)
  if (!m) written.set(el, (m = new Map()))
  if (m.get(prop) === value) return
  m.set(prop, value)
  el.style[prop] = value
}

/** Abbild `shot` in sein Blatt legen; true, wenn sich der Inhalt geändert hat */
function fill(s: Sheet, shot: Shot | null): boolean {
  if (s.shot === shot) return false
  s.shot = shot
  const parts = shot?.parts ?? []
  s.back.replaceChildren(...parts.filter((p) => !p.front).map((p) => p.el))
  s.front.replaceChildren(...parts.filter((p) => p.front).map((p) => p.el))
  for (const p of parts) {
    if (!p.scrolled.length) continue
    const to = [p.el, ...p.el.querySelectorAll('*')]
    for (const q of p.scrolled) {
      to[q.i].scrollLeft = q.left
      to[q.i].scrollTop = q.top
    }
  }
  return true
}

/** Stile der Bühne für einen Stand: Grund, Schatten, Ecken, nachziehender Inhalt und je Blatt Lage und Maßstab */
type Looks = { tint: string; shadow: string; corner: string; lag: string; sheets: string[] }
function looks(stage: Stage, p: Pick<Pose, 'f' | 'trail' | 'lift'>): Looks {
  const k = sheetAt(stage.size, p.f, p.trail, p.lift)
  // entlang der Fahrt verschoben: nebeneinander waagrecht, untereinander senkrecht
  const move = (px: string) => (stage.vertical ? `translate3d(0, ${px}px, 0)` : `translate3d(${px}px, 0, 0)`)
  return {
    tint: p.lift < 0.002 ? '0' : p.lift.toFixed(3),
    // fast 0 statt 0: Schatten und Ecken bleiben gezeichnet
    shadow: Math.max(0.002, Math.min(1, p.lift * 3)).toFixed(3),
    corner: `scale(${Math.max(0.001, Math.min(1, p.lift)).toFixed(3)})`,
    lag: move((k.lag / k.scale).toFixed(1)),
    sheets: stage.sheets.map(
      (s) => `${move(String(Math.round((s.index - p.f) * k.pitch * 10) / 10))} scale(${k.scale.toFixed(4)})`,
    ),
  }
}

/** Bahn `path` als Animationen der Bühne, die der Browser selbst abspielt (nur transform und opacity) */
function play(stage: Stage, path: Pose[]): Animation[] {
  const frames = path.map((p) => looks(stage, p))
  const timing: KeyframeAnimationOptions = { duration: glideMs(path), easing: 'linear', fill: 'forwards' }
  const run = (el: HTMLElement, key: (l: Looks) => Keyframe) => el.animate(frames.map(key), timing)
  const anims = [run(stage.tint, (l) => ({ opacity: l.tint }))]
  for (const s of stage.sheets) {
    anims.push(run(s.el, (l) => ({ transform: l.sheets[s.index] })))
    anims.push(run(s.shadow, (l) => ({ transform: l.sheets[s.index], opacity: l.shadow })))
    anims.push(run(s.back, (l) => ({ transform: l.lag })))
    for (const c of s.corners) anims.push(run(c, (l) => ({ transform: l.corner })))
  }
  return anims
}

const idle = (fn: () => void): number =>
  typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 400 }) : Number(setTimeout(fn, 200))
const unidle = (id: number) => (typeof cancelIdleCallback === 'function' ? cancelIdleCallback(id) : clearTimeout(id))

/**
 * `current`: Reiter, den der Router gerade zeigt; `go`: zu einem Reiter wechseln, erfüllt, sobald die neue Seite steht;
 * `flying`: ist der Tropfen der Leiste noch unterwegs? Er bewegt sich mit der App und stünde still, solange sie die neue
 * Seite aufbaut. `vertical`: Stehen die Reiter untereinander (Leiste links)? Dann liegen auch die Seiten untereinander.
 */
export function tabPager(
  count: number,
  current: () => number,
  go: (index: number) => Promise<void>,
  flying: () => boolean = () => false,
  vertical: () => boolean = () => false,
): TabPager {
  let stage: Stage | null = null
  /** seit wann (ms) der Inhalt der Bühne so ist, wie er ist: Neues braucht ein paar Bilder, bis es gezeichnet ist */
  let built = 0
  /** läuft ein Wischen (auch das Gleiten danach und das Abdecken des Wechsels)? Ersetzt die Bühne die Seite? */
  let on = false
  let shown = false
  /** Stand der Seiten (siehe `Pose`), Ziel des Anhebens, Reiter der echten Seite, Ziel */
  let f = 0
  let v = 0
  let trail = 0
  let vtrail = 0
  let lift = 0
  let vlift = 0
  let liftGoal = 0
  let real = 0
  let goal: number | null = null
  /** Wechsel des Routers zu Reiter `to`, seit `since` (ms); fertig, sobald der Router ihn zeigt */
  let switching: { to: number; since: number } | null = null
  /**
   * die neue Seite wird unter der Bühne gezeichnet, seit `since` (ms), seit `frames` Bildern; `waits`: ihre
   * Eingangsanimationen (was erst danach beginnt, etwa Momos Hüpfer, soll man sehen)
   */
  let cover: { since: number; frames: number; waits: Animation[] | null; hurry: boolean } | null = null
  /** Finger fort: Die Seiten setzen sich (folgen dem landenden Tropfen oder fahren von selbst) */
  let ending = false
  /**
   * Die Seiten fahren von selbst zum Ziel (Tipp, Loslassen): mit welcher Feder, wie weit angehoben, und wie lange (ms)
   * nach der letzten Berührung der Reiter frühestens wechselt
   */
  let sliding: { spring: Spring; lift: number; idle: number } | null = null
  /** die Fahrt, die der Browser gerade abspielt, seit `since` (ms) */
  let glide: { path: Pose[]; anims: Animation[]; since: number } | null = null
  let frame = 0
  let last = 0
  /** letzte Berührung (Wischen, Loslassen, Tipp) */
  let touched = 0
  /** zuletzt gemeldete Lage am Finger (für das Tempo beim Loslassen) */
  let held = { f: 0, t: 0 }
  /** räumt die Bühne weg, wenn eine Weile nicht gewischt wurde */
  let unprime: ReturnType<typeof setTimeout> | undefined
  let refresh = 0
  /** Elemente der echten Seite, die unter der Bühne unsichtbar sind, mit ihrer vorigen Deckkraft */
  const hidden = new Map<HTMLElement, string>()

  const shell = () => document.querySelector<HTMLElement>('.shell')
  const views = () => {
    const app = shell()
    return app ? [...app.querySelectorAll<HTMLElement>(VIEWS)] : []
  }
  const pose = (): Pose => ({ f, v, trail, vtrail, lift, vlift })
  const setPose = (p: Pose) => ({ f, v, trail, vtrail, lift, vlift } = p)

  function discard() {
    stage?.el.remove()
    stage = null
  }

  /**
   * Solange die Bühne die Seite ersetzt (bis die Seiten stehen und die echte Seite gezeichnet ist), trägt das Dokument
   * `data-paging`:
   * Was auf einer Seite dauernd läuft (das Atmen im Lernpfad), steht dann in seiner Anfangslage wie auf ihrem Abbild
   * und beginnt erst danach von vorn, statt beim Ankommen mitten aus der Bewegung zu springen.
   */
  function paging(yes: boolean) {
    if (yes) document.documentElement.dataset.paging = ''
    else delete document.documentElement.dataset.paging
  }

  /** Bühne bereitlegen, mit frischem Abbild der offenen Seite und den gemerkten der anderen */
  function ready() {
    const app = shell()
    if (!app) return
    const key = screenKey()
    const down = vertical()
    if (
      stage &&
      (stage.el.parentElement !== app ||
        shotFit(stage.key, key) === 'off' ||
        stage.key.h !== key.h ||
        stage.vertical !== down)
    )
      discard()
    if (!stage) {
      stage = build(app, count, down)
      built = performance.now()
    }
    const i = current()
    const have = shots.get(i)
    const old =
      !have ||
      !have.live ||
      have.at !== here() ||
      performance.now() - have.taken > PRIMED_MS ||
      shotFit(have.key, key) !== 'fresh'
    if (i >= 0 && old) shots.set(i, shoot(views(), true))
    for (const s of stage.sheets) {
      const shot = shots.get(s.index) ?? null
      if (fill(s, shot && shotFit(shot.key, key) !== 'off' ? shot : null)) built = performance.now()
    }
    if (!on) rest()
  }

  /** bereitliegend: fast unsichtbar, alle Blätter samt Schatten und Ecken übereinander an ihrem Platz */
  function rest() {
    if (!stage) return
    put(stage.el, 'opacity', PRIMED)
    stage.el.style.pointerEvents = 'none'
    put(stage.tint, 'opacity', '0')
    for (const s of stage.sheets) {
      put(s.el, 'transform', 'none')
      put(s.shadow, 'transform', 'none')
      put(s.shadow, 'opacity', '1')
      put(s.back, 'transform', 'none')
      for (const c of s.corners) put(c, 'transform', 'none')
    }
  }

  /** die Bühne ersetzt die echte Seite */
  function reveal() {
    shown = true
    hideViews()
    paging(true)
    if (!stage) return
    put(stage.el, 'opacity', '1')
    // fängt Tipps ab: Die echte Seite darunter ist noch die alte
    stage.el.style.pointerEvents = 'auto'
  }

  function hideViews() {
    for (const el of views()) {
      if (hidden.has(el)) continue
      hidden.set(el, el.style.opacity)
      el.style.opacity = '0'
    }
  }
  function unhide() {
    for (const [el, opacity] of hidden) el.style.opacity = opacity
    hidden.clear()
  }

  /**
   * greift man in die neue Seite, solange die Bühne sie noch abdeckt, geht die Bühne, sobald die Seite gezeichnet ist
   * (läuft sie noch aus, auch vorher; ihr letztes Stück entfällt)
   */
  const interrupt = (e: Event) => {
    const t = e.target
    if (t instanceof Element && t.closest('nav.tabbar')) return
    if (!cover) uncover(performance.now())
    cover!.hurry = true
    wake()
  }
  function listen(yes: boolean) {
    const opts = { capture: true, passive: true }
    for (const type of ['pointerdown', 'wheel', 'keydown'] as const) {
      if (yes) window.addEventListener(type, interrupt, opts)
      else window.removeEventListener(type, interrupt, opts)
    }
  }

  /** die neue Seite steht unter der Bühne, noch unsichtbar: Berührungen gehen schon an sie */
  function handover() {
    if (stage) stage.el.style.pointerEvents = 'none'
    listen(true)
  }

  /** die neue Seite zeigt sich unter der fast deckenden Bühne, damit sie gezeichnet wird */
  function uncover(now: number) {
    unhide()
    if (stage) put(stage.el, 'opacity', SEE_THROUGH)
    handover()
    cover = { since: now, frames: 0, waits: null, hurry: false }
  }

  /** es wird wieder gewischt, während die Seiten sich setzen: Die Bühne deckt wieder */
  function resume() {
    cover = null
    listen(false)
    if (!shown) return
    hideViews()
    if (!stage) return
    put(stage.el, 'opacity', '1')
    stage.el.style.pointerEvents = 'auto'
  }

  /** Animationen der echten Seite, die gerade laufen und enden (nicht die immer laufenden wie das Atmen) */
  function entering(): Animation[] {
    const list = views()
    if (!list.length || typeof document.getAnimations !== 'function') return []
    return document.getAnimations().filter((a) => {
      if (a.playState !== 'running' || !(a.effect instanceof KeyframeEffect)) return false
      const t = a.effect.target
      if (!t || !list.some((v) => v.contains(t))) return false
      const end = a.effect.getComputedTiming().endTime
      return typeof end === 'number' && Number.isFinite(end)
    })
  }

  function layout() {
    if (!stage) return
    const l = looks(stage, { f, trail, lift })
    put(stage.tint, 'opacity', l.tint)
    for (const s of stage.sheets) {
      put(s.el, 'transform', l.sheets[s.index])
      put(s.shadow, 'transform', l.sheets[s.index])
      put(s.shadow, 'opacity', l.shadow)
      put(s.back, 'transform', l.lag)
      for (const c of s.corners) put(c, 'transform', l.corner)
    }
  }

  /** wie weit (ms) die Fahrt ist, die der Browser abspielt */
  const glideTime = () => {
    const t = glide?.anims[0]?.currentTime
    return typeof t === 'number' ? t : 0
  }
  /** Fahrt zum Ziel beginnen, vom jetzigen Stand aus (mit seinem Tempo) */
  function startGlide(now: number) {
    if (!stage || !sliding || goal === null) return
    const path = glidePath(pose(), goal, sliding.spring, sliding.lift)
    glide = { path, anims: play(stage, path), since: now }
  }
  /** Fahrt beenden: ihren Stand übernehmen (`keep`: als eigene Stile, damit nichts springt) und die Animationen fort */
  function stopGlide(keep = true) {
    if (!glide) return
    if (keep) {
      setPose(poseAt(glide.path, glideTime()))
      layout()
    }
    for (const a of glide.anims) a.cancel()
    glide = null
  }

  /** läuft die Fahrt schon langsam aus (nahe am Ziel)? */
  const near = () => goal !== null && Math.abs(goal - f) < TAIL && Math.abs(goal - trail) < 2 * TAIL

  /**
   * darf der Router jetzt zum Ziel wechseln? Während einer Fahrt erst im Auslaufen und wenn der Tropfen gelandet ist:
   * Die Seiten fahren im Browser weiter, während die App die neue Seite aufbaut, der Tropfen aber nicht
   */
  function mayswitch(now: number) {
    if (now - touched <= (sliding?.idle ?? SWITCH_IDLE)) return false
    return glide ? near() && !flying() : calm()
  }

  /** ein Schritt: Federn weiter (oder der Fahrt folgen), Wechsel nachhalten, Blätter setzen */
  function step(now: number) {
    const dt = Math.min(0.05, last ? Math.max(0, (now - last) / 1000) : 1 / 60)
    last = now
    if (glide) {
      const t = glideTime()
      setPose(poseAt(glide.path, t))
      if (t >= glideMs(glide.path)) stopGlide()
    } else {
      ;({ x: trail, v: vtrail } = springStep(trail, vtrail, f, dt, SHEET.follow.response, SHEET.follow.bounce))
      ;({ x: lift, v: vlift } = springStep(lift, vlift, liftGoal, dt, SHEET.lift.response, SHEET.lift.bounce))
    }
    // neuer Inhalt der Bühne ersetzt die Seite erst, wenn Chrome ihn gezeichnet haben kann
    if (!shown) {
      if (now - built < PRIME_LEAD) return
      reveal()
    }
    if (sliding && !glide && goal !== null && !settled(pose(), goal)) startGlide(now)
    if (switching) {
      const to = current()
      if (to === switching.to || now - switching.since > SWITCH_MS) {
        switching = null
        if (to >= 0) real = to
        if (ending && (goal === null || goal === real)) {
          // ohne Abbild zeigt die Bühne nur ein leeres Blatt: dann gleich die echte Seite
          if (!stage?.sheets[real]?.shot) return finish()
          handover()
        }
      }
    } else if (cover) {
      cover.frames++
      // nach zwei Bildern stehen die Eingangsanimationen der neuen Seite fest
      if (cover.frames === 2) cover.waits = entering()
      const busy = !cover.waits || cover.waits.some((a) => a.playState === 'running')
      // berührt: gehen, sobald die Seite gezeichnet sein kann, auch wenn die Bühne noch ausläuft
      if (cover.hurry ? cover.frames >= COVER.frames : !glide && coverDone(cover.frames, now - cover.since, busy))
        return finish()
    } else if (ending && goal !== null && goal !== real) {
      if (mayswitch(now)) {
        switching = { to: goal, since: now }
        void go(goal).then(wake)
      }
    } else if (ending && !glide && calm() && now - touched > SWITCH_IDLE) uncover(now)
    // was der Router unter der deckenden Bühne neu zeigt, bleibt unsichtbar, bis die Seiten stehen
    if (!cover) hideViews()
    if (!glide) layout()
  }

  const calm = () =>
    (!sliding || (Math.abs(f - (goal ?? f)) < 0.001 && Math.abs(v) < 0.01)) &&
    Math.abs(trail - f) < 0.001 &&
    Math.abs(vtrail) < 0.01 &&
    Math.abs(lift - liftGoal) < 0.002 &&
    Math.abs(vlift) < 0.01

  function run(now: number) {
    frame = 0
    step(now)
    if (on && !frame) frame = requestAnimationFrame(run)
  }
  function wake() {
    if (on && !frame) frame = requestAnimationFrame(run)
  }

  /** Wischen beginnt bei Lage `at` */
  function begin(at: number) {
    ready()
    if (!stage) return
    on = true
    shown = false
    clearTimeout(unprime)
    unidle(refresh)
    real = current()
    goal = null
    sliding = null
    switching = null
    cover = null
    ending = false
    f = Math.max(-PAGER_OVER, Math.min(count - 1 + PAGER_OVER, at))
    v = 0
    trail = f
    vtrail = 0
    lift = 0
    vlift = 0
    liftGoal = 0
    held = { f, t: 0 }
    last = 0
  }

  /** alles steht, die echte Seite ist gezeichnet: Die Bühne liegt wieder bereit und geht bald */
  function finish() {
    cancelAnimationFrame(frame)
    frame = 0
    stopGlide(false)
    listen(false)
    on = false
    paging(false)
    shown = false
    ending = false
    sliding = null
    switching = null
    cover = null
    goal = null
    last = 0
    unhide()
    rest()
    clearTimeout(unprime)
    unprime = setTimeout(expire, PRIMED_MS)
    // frisches Abbild der neuen Seite in ihr Blatt, damit ein gleich folgendes Wischen nichts Neues zeigen muss
    unidle(refresh)
    refresh = idle(() => {
      const i = current()
      if (on || !stage || i < 0) return
      shots.set(i, shoot(views(), true))
      const s = stage.sheets[i]
      if (s && fill(s, shots.get(i)!)) built = performance.now()
    })
  }

  function expire() {
    if (on) return
    unidle(refresh)
    discard()
  }

  return {
    track(at, to = 0, finger = true) {
      if (at === null) {
        if (!on) return
        ending = true
        liftGoal = 0
        if (!sliding) f = goal ?? Math.round(f)
        wake()
        return
      }
      // nach dem Loslassen fahren die Seiten von selbst (`release`): Der landende Tropfen zieht sie nicht mehr
      if (!finger && sliding) return
      const now = performance.now()
      if (finger) touched = now
      if (!on) begin(at)
      if (!on) return
      if (cover) resume()
      stopGlide()
      ending = false
      sliding = null
      liftGoal = to
      const x = Math.max(-PAGER_OVER, Math.min(count - 1 + PAGER_OVER, at))
      // Tempo am Finger (für das Loslassen), geglättet über die letzten Bilder
      const gap = (now - held.t) / 1000
      if (finger) {
        v = held.t && gap > 0.004 && gap < 0.1 ? v * 0.5 + ((x - held.f) / gap) * 0.5 : 0
        held = { f: x, t: now }
      }
      f = x
      // im selben Bild wie der Tropfen setzen (nicht erst im nächsten Takt der eigenen Schleife)
      step(now)
      wake()
    },
    release(index) {
      if (!on) return
      const now = performance.now()
      goal = index
      if (cover) resume()
      stopGlide()
      if (ending) {
        // ein Tipp, während die Seiten sich setzen: hinüber wie bei jedem Tipp, und gleich wechseln
        sliding = { spring: TAP, lift: TAP.lift, idle: 0 }
      } else {
        // eben losgelassen: Die Seiten fahren mit dem Schwung des Fingers weiter, mit der Feder, mit der auch der
        // Tropfen landet (lib/liquid.ts)
        if (now - held.t > 100) v = 0
        sliding = { spring: LIQUID.glide, lift: Math.max(lift, liftGoal), idle: SWITCH_IDLE }
        ending = true
      }
      touched = now
      wake()
    },
    slide(index) {
      if (on) {
        this.release(index)
        return true
      }
      touched = performance.now()
      begin(current())
      if (!on) return false
      ending = true
      goal = index
      sliding = { spring: TAP, lift: TAP.lift, idle: 0 }
      step(performance.now())
      wake()
      return true
    },
    active: () => on,
    remember() {
      const i = current()
      if (on || i < 0 || !shell()) return
      shots.set(i, shoot(views(), true))
    },
    async preload(index, render, fresh = false) {
      const have = shots.get(index)
      if (have && shotFit(have.key, screenKey()) === 'fresh' && (!fresh || !have.top)) return
      const app = shell()
      if (!app || on || index === current()) return
      // wie die App-Fläche (gleiche Klassen, gleiche Breite), aber unsichtbar und ohne Folgen für die Seite
      const host = document.createElement('div')
      host.className = app.className
      host.inert = true
      host.setAttribute('aria-hidden', 'true')
      Object.assign(host.style, {
        position: 'fixed',
        left: '0',
        top: '0',
        width: `${app.clientWidth}px`,
        height: `${innerHeight}px`,
        overflow: 'hidden',
        visibility: 'hidden',
        pointerEvents: 'none',
        zIndex: '-1',
      })
      document.body.append(host)
      const unmount = render(host)
      try {
        // Inhalt steht, Schrift und Maße sind da
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const els = [...host.children] as HTMLElement[]
        if (!on && index !== current()) shots.set(index, { ...shoot(els, false), top: true })
      } finally {
        unmount()
        host.remove()
      }
    },
    prime() {
      if (on) return
      ready()
      clearTimeout(unprime)
      unprime = setTimeout(expire, PRIMED_MS)
    },
    stop() {
      cancelAnimationFrame(frame)
      frame = 0
      stopGlide(false)
      listen(false)
      on = false
      paging(false)
      clearTimeout(unprime)
      unidle(refresh)
      unhide()
      discard()
    },
  }
}
