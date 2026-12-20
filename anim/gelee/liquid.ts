// Ein Tropfen als Markierung: die gleitende Pille in Auswahlfeldern und der Menüleiste (lib/glide.ts) und der Knopf des
// Schriftgrößen-Reglers. Statt einer festen Kurve rechnet hier eine kleine Physik, Bild für Bild:
//   x      Mitte, folgt dem Ziel mit einer Feder (beim Gleiten weich mit leichtem Nachschwingen, am Finger straff)
//   w      Breite, folgt der Breite des Ziels
//   d      Verformung: Wer schnell ist, zieht sich in Fahrtrichtung lang und wird dabei flacher. Bremst er, schwingt
//          die Verformung über die Ruhe hinaus (kurz gestaucht) und wabbelt aus wie Gelee.
//   lift   angehoben (0 bis 1): Unter dem Finger und unterwegs zu einem neuen Ziel wächst der Tropfen etwas über
//          die Leiste hinaus und setzt sich beim Ankommen wieder.
// Hinter den Plätzen ganz außen (lo, hi) stehen weiche Wände: Wer mit Schwung anstößt, läuft ein Stück hinein, die
// vordere Kante staucht sich zuerst, die hintere läuft nach, und der Tropfen federt von der Wand weg. Zieht der Finger
// über das Ende hinaus, folgt ihm die Mitte zäh ein Stück (overrun) und der Tropfen drückt sich in die Wand.
// Hier nur die Rechnung und die Schleife, ohne DOM.
import { still } from './motion'

export interface Drop {
  x: number
  v: number
  w: number
  vw: number
  d: number
  vd: number
  lift: number
  vl: number
  /** schon an die Wand geprallt (bis er sich wieder von ihr löst): zielt dann nicht mehr hinter sie */
  hit?: boolean
  /** so weit (px) steckt eine Kante in der Wand: + rechts, − links */
  into?: number
  /** welche Kante vorn ist (+1 rechts, −1 links, dazwischen gleitend): Dort bleibt sie, verformt wird hinten */
  lean?: number
}

export interface DropTarget {
  /** Mitte und Breite des Ziels (px) */
  x: number
  w: number
  /** angehoben? */
  lift: number
  /** am Finger: folgt straff statt weich */
  held: boolean
  /** die Plätze ganz außen; eine halbe Breite dahinter steht je eine weiche Wand */
  lo?: number
  hi?: number
}

/** Federn als Antwortzeit (s) und Nachschwingen (0 bis 1), wie in lib/motion.ts */
export const LIQUID = {
  glide: { response: 0.42, bounce: 0.24 },
  held: { response: 0.1, bounce: 0 },
  width: { response: 0.32, bounce: 0.15 },
  jelly: { response: 0.3, bounce: 0.55 },
  lift: { response: 0.3, bounce: 0.3 },
  /** Dehnung je px/s, höchstens stretchMax */
  stretch: 0.00024,
  stretchMax: 0.42,
  /** so viel größer (Anteil) ist der Tropfen angehoben */
  grow: 0.25,
  /** wie stark er beim Dehnen flacher wird */
  flatten: 0.55,
  /** unterwegs setzt er sich, wenn dieser Anteil des Wegs übrig ist */
  landAt: 0.3,
  /**
   * Weiche Wand: Sie drückt die Kante, die in sie hineinragt, mit wall px/s² je px zurück und bremst sie mit
   * wallDamp. So läuft der Tropfen ein Stück über das Ende, bevor sie ihn zurückschiebt.
   */
  wall: 1500,
  wallDamp: 10,
  /** so stark wirkt der Stoß der Wand auf die Form (die vordere Kante bremst, die hintere läuft nach) */
  give: 1,
  /** so weit (Anteil seiner Breite) zielt er auf dem Weg zur Wand hinter sie */
  aimPast: 0.2,
  /** ab diesem Tempo (px/s) ist die Kante in Fahrtrichtung vorn; so schnell (s) wechselt das */
  leanSpeed: 120,
  leanTime: 0.08,
  /** so weit (Anteil seiner Breite) folgt seine Mitte dem Finger höchstens über den letzten Platz hinaus */
  overrun: 0.12,
}

type SpringSpec = { response: number; bounce: number }

/** Ein Schritt einer Feder (Masse 1) um dt Sekunden: neue Lage und Geschwindigkeit */
export function springStep(x: number, v: number, to: number, s: SpringSpec, dt: number): [number, number] {
  const nv = v + springAcc(x, v, to, s) * dt
  return [x + nv * dt, nv]
}

function springAcc(x: number, v: number, to: number, s: SpringSpec): number {
  const w = (2 * Math.PI) / s.response
  return -w * w * (x - to) - 2 * (1 - s.bounce) * w * v
}

/** Tropfen in Ruhe am Ziel */
export function restAt(t: Pick<DropTarget, 'x' | 'w'>, lean = 0): Drop {
  return { x: t.x, v: 0, w: t.w, vw: 0, d: 1, vd: 0, lift: 0, vl: 0, lean }
}

/** Dehnung, die zur Geschwindigkeit gehört */
export function stretchFor(v: number): number {
  return 1 + Math.min(LIQUID.stretchMax, Math.abs(v) * LIQUID.stretch)
}

/**
 * Den Tropfen um dt Sekunden weiterrechnen (in kleinen Schritten, damit die straffen Federn stabil bleiben).
 * Er hat zwei Kanten: Die Wand (eine halbe Breite hinter dem letzten Platz) stößt nur die Kante, die in sie
 * hineinragt. Die bremst, die andere läuft weiter, der Tropfen staucht sich, federt auseinander und schiebt sich
 * so von der Wand weg; das Wabbeln läuft dabei von vorn nach hinten durch ihn.
 */
export function advance(b: Drop, t: DropTarget, dt: number): Drop {
  const n = Math.max(1, Math.ceil(dt / (1 / 480)))
  const h = dt / n
  const lo = t.lo ?? -Infinity
  const hi = t.hi ?? Infinity
  const to = t.held ? t.x : Math.max(lo, Math.min(hi, t.x))
  const wallR = hi + t.w / 2
  const wallL = lo - t.w / 2
  let { x, v, w, vw, d, vd, lift, vl, hit = false, lean = 0 } = b
  let into = 0
  for (let i = 0; i < n; i++) {
    // liegt das Ziel am letzten Platz, zielt er auf dem Hinweg etwas hinter ihn: So kommt er mit Schwung an der Wand
    // an, statt vorher sanft abzubremsen
    const past = !hit ? t.w * LIQUID.aimPast : 0
    const aim = t.held ? to : to >= hi && v >= 0 ? hi + past : to <= lo && v <= 0 ? lo - past : to
    let ax = springAcc(x, v, aim, t.held ? LIQUID.held : LIQUID.glide)
    let ad = springAcc(d, vd, stretchFor(v), LIQUID.jelly)
    // die Kanten und wie weit sie in der Wand stecken
    const [l, r] = edgesOf({ x, w, d, lean })
    const pr = r - wallR
    const pl = wallL - l
    into = pr > 0 ? pr : pl > 0 ? -pl : 0
    if (into) {
      const side = Math.sign(into)
      const edgeV = v + (side * (1 - side * lean) * w * vd) / 2
      // Kraft der Wand auf die Kante (nach innen), gebremst, solange sie hineinläuft. Sie bremst nur die vordere
      // Kante: die hintere läuft weiter, also wird er kürzer
      const f = LIQUID.wall * Math.abs(into) + LIQUID.wallDamp * Math.max(0, side * edgeV)
      ax -= side * f
      ad -= (f * LIQUID.give) / Math.max(1, w)
      hit = true
    }
    v += ax * h
    x += v * h
    vd += ad * h
    d += vd * h
    // welche Kante vorn ist: die in Fahrtrichtung, an der Wand die zur Wand
    const ahead = into ? Math.sign(into) : Math.abs(v) > LIQUID.leanSpeed ? Math.sign(v) : lean
    lean += (ahead - lean) * Math.min(1, h / LIQUID.leanTime)
    if (Math.abs(x - to) > t.w * 0.5) hit = false
    ;[w, vw] = springStep(w, vw, t.w, LIQUID.width, h)
    ;[lift, vl] = springStep(lift, vl, t.lift, LIQUID.lift, h)
  }
  return { x, v, w, vw, d, vd, lift, vl, hit, into, lean }
}

/**
 * Linke und rechte Kante (ohne Anheben). Die Verformung sitzt hinten: Die vordere Kante (`lean` +1 rechts, −1 links)
 * bleibt, wo sie ohne Verformung wäre, gedehnt zieht er einen Schweif hinter sich her, gestaucht holt der Schweif auf.
 */
export function edgesOf(b: Pick<Drop, 'x' | 'w' | 'd' | 'lean'>): [number, number] {
  const lean = b.lean ?? 0
  const grow = (b.w * (b.d - 1)) / 2
  return [b.x - b.w / 2 - (1 + lean) * grow, b.x + b.w / 2 + (1 - lean) * grow]
}

/** Um so viel liegt die Mitte der Form neben `x`, wenn sie `width` breit wäre (Verformung hinten, siehe edgesOf) */
export function leanShift(b: Pick<Drop, 'd' | 'lean'>, width: number): number {
  return (-(b.lean ?? 0) * width * (b.d - 1)) / 2
}

/**
 * Finger `over` px über den letzten Platz hinaus (Tropfen `w` breit): so weit folgt ihm die Mitte, immer zäher. Die
 * Kante läuft damit in die Wand und wird dort gestaucht.
 */
export function overrun(over: number, w: number): number {
  if (!over || w <= 0) return 0
  const max = LIQUID.overrun * w
  return Math.sign(over) * max * (1 - 1 / (1 + Math.abs(over) / max))
}

/**
 * Angehoben wächst der Tropfen am Ende nach innen statt über die Leiste hinaus: Um so viel rückt seine Mitte
 * (`shown`: Breite angehoben, `slot`: Breite ohne Anheben); weich eingeblendet auf dem letzten halben Platz.
 */
export function wallShift(b: Drop, t: DropTarget, shown: number, slot: number): number {
  if (slot <= 0) return 0
  const near = (gap: number) => Math.max(0, Math.min(1, 1 - gap / (slot * 0.5)))
  const r = t.hi !== undefined ? near(t.hi - b.x) : 0
  const l = t.lo !== undefined ? near(b.x - t.lo) : 0
  return ((r - l) * (slot - shown)) / 2 + 0
}

/** Steht der Tropfen still am Ziel? */
export function resting(b: Drop, t: DropTarget): boolean {
  return (
    Math.abs(b.x - t.x) < 0.1 &&
    Math.abs(b.v) < 3 &&
    Math.abs(b.w - t.w) < 0.1 &&
    Math.abs(b.vw) < 3 &&
    Math.abs(b.d - 1) < 0.002 &&
    Math.abs(b.vd) < 0.02 &&
    Math.abs(b.lift - t.lift) < 0.004 &&
    Math.abs(b.vl) < 0.02
  )
}

/**
 * Was zu zeichnen ist: Mitte, Breite und Höhe (bei Ruhehöhe h) und die Faktoren dazu. `k` (0 bis 1): so viel der
 * Verformung zeigt er (Dehnen, Stauchen und quer dazu das Wachsen beim Anheben); 1 = ganz.
 */
export function shapeOf(b: Drop, h: number, k = 1) {
  const lift = Math.max(0, b.lift)
  const grow = 1 + LIQUID.grow * lift
  const d = 1 + (b.d - 1) * k
  const sx = grow * d
  const sy = (1 + LIQUID.grow * lift * k) * (1 - LIQUID.flatten * (d - 1))
  return { x: b.x, w: b.w * sx, h: h * sy, sx, sy, grow }
}

/** Wo landet der losgelassene Tropfen? Am nächsten Platz zu der Stelle, zu der ihn sein Schwung noch trüge */
export function pickIndex(centers: number[], x: number, v: number): number {
  const aim = x + v * 0.1
  let best = 0
  for (let i = 1; i < centers.length; i++) if (Math.abs(centers[i] - aim) < Math.abs(centers[best] - aim)) best = i
  return best
}

export interface Liquid {
  /** neues Ziel; `jump` setzt ihn ohne Bewegung dorthin */
  set(t: Partial<DropTarget>, jump?: boolean): void
  readonly body: Drop | null
  readonly target: DropTarget
  stop(): void
}

/** Was der Tropfen auf dem Weg erlebt: angekommen (setzt sich) oder an eine Wand gestoßen, mit dem Tempo davor */
export type DropEvent = { kind: 'landed'; v: number } | { kind: 'bumped'; side: number; v: number }

/** Lauf ohne Finger: der Tropfen, sein Ziel und die Länge des Wegs, solange er unterwegs angehoben ist */
interface Run {
  b: Drop
  target: DropTarget
  travel: number
}

/**
 * Ein Bild weiter (dt s): rechnen, auf dem letzten Stück des Wegs setzen, in Ruhe genau aufs Ziel legen. Gibt zurück,
 * was dabei geschah, und ob er weiterläuft.
 */
function tick(r: Run, dt: number): { events: DropEvent[]; moving: boolean } {
  const events: DropEvent[] = []
  const before = r.b
  let b = advance(before, r.target, dt)
  // eben an die Wand gestoßen: mit dem Tempo davor
  if (!before.into && b.into) events.push({ kind: 'bumped', side: Math.sign(b.into), v: before.v })
  if (r.travel && Math.abs(r.target.x - b.x) <= r.travel * LIQUID.landAt) {
    r.travel = 0
    r.target.lift = 0
    events.push({ kind: 'landed', v: b.v })
  }
  const t = r.target
  if (resting(b, t))
    b = { ...restAt({ x: Math.max(t.lo ?? -Infinity, Math.min(t.hi ?? Infinity, t.x)), w: t.w }, b.lean), lift: t.lift }
  r.b = b
  return { events, moving: !resting(b, t) || !!r.travel }
}

/** Ein vorausgerechneter Lauf: Bild i zeigt den Tropfen nach i · dt Sekunden, `events` nennt das Bild, in dem es geschah */
export interface Course {
  dt: number
  frames: Drop[]
  events: (DropEvent & { i: number })[]
}

/**
 * Wie der Tropfen ohne Finger weiterläuft, Bild für Bild (60 Hz), bis er ruht (höchstens `max` s): dieselbe Rechnung
 * wie die Schleife in `liquid`. So kann ihn der Browser als Animation abspielen (siehe `ahead` dort).
 */
export function course(b: Drop, target: DropTarget, travel: number, dt = 1 / 60, max = 4): Course {
  const r: Run = { b, target: { ...target }, travel }
  const frames = [b]
  const events: Course['events'] = []
  for (let i = 1; i <= max / dt; i++) {
    const step = tick(r, dt)
    frames.push(r.b)
    for (const e of step.events) events.push({ ...e, i })
    if (!step.moving) break
  }
  return { dt, frames, events }
}

/**
 * Die Schleife: rechnet je Bild weiter und ruft `draw`, bis der Tropfen ruht. Bekommt er ein neues Ziel, ohne am
 * Finger zu hängen, hebt er sich und setzt sich auf dem letzten Stück wieder (`landed` mit seiner Geschwindigkeit).
 * Stößt er an eine Wand, meldet `bumped` die Seite (+1 rechts, −1 links) und sein Tempo davor.
 *
 * `ahead`: Läuft er ohne Finger, rechnet die Schleife den ganzen Weg voraus und bietet ihn an (Startzeit wie
 * `performance.now()`). Spielt ihn der Browser ab (Rückgabe true), liest sie danach nur noch das Bild zur Zeit ab und
 * ruft `draw(b, true)`: gezeigt wird er schon. Endet der Lauf vorzeitig (neues Ziel, Finger), kommt `ahead(null)`.
 */
export function liquid(
  draw: (b: Drop, shown?: boolean) => void,
  landed?: (v: number) => void,
  bumped?: (side: number, v: number) => void,
  ahead?: (c: Course | null, start: number) => boolean,
): Liquid {
  const run: Run = { b: null as unknown as Drop, target: { x: 0, w: 0, lift: 0, held: false }, travel: 0 }
  let has = false
  let raf = 0
  let last = 0
  /** zu welcher Zeit (ms) der Stand `run.b` gehört */
  let bAt = 0
  /** der Lauf, den der Browser gerade abspielt, seit `start` (ms), zuletzt gezeigt Bild `at` */
  let played: { c: Course; start: number; at: number } | null = null

  const fire = (events: DropEvent[]) => {
    for (const e of events) {
      if (e.kind === 'bumped') bumped?.(e.side, e.v)
      else landed?.(e.v)
    }
  }
  /** Bild des abgespielten Laufs zur Zeit `now`; was bis dahin geschah, wird gemeldet */
  const follow = (p: NonNullable<typeof played>, now: number) => {
    const k = Math.max(p.at, Math.min(p.c.frames.length - 1, Math.floor((now - p.start) / 1000 / p.c.dt)))
    const due = p.c.events.filter((e) => e.i > p.at && e.i <= k)
    for (const e of due) {
      if (e.kind === 'landed') {
        run.travel = 0
        run.target.lift = 0
      }
    }
    p.at = k
    run.b = p.c.frames[k]
    fire(due)
    return k === p.c.frames.length - 1
  }
  /** den abgespielten Lauf an der Stelle von jetzt übernehmen (genau, zwischen zwei Bildern) und selbst weiterrechnen */
  const unplay = () => {
    if (!played) return
    const p = played
    played = null
    const now = performance.now()
    const end = follow(p, now)
    const rest = (now - p.start) / 1000 - p.at * p.c.dt
    if (!end && rest > 1e-4) run.b = advance(run.b, run.target, rest)
    bAt = now
    ahead?.(null, 0)
    draw(run.b)
  }

  const frame = (now: number) => {
    raf = 0
    if (!has) return
    if (played) {
      const done = follow(played, now)
      bAt = now
      if (done) {
        played = null
        draw(run.b)
        ahead?.(null, 0)
      } else {
        draw(run.b, true)
        schedule()
      }
      return
    }
    const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000))
    last = now
    const step = tick(run, dt)
    bAt = now
    fire(step.events)
    draw(run.b)
    if (step.moving) schedule()
  }
  const schedule = () => {
    if (raf) return
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }
  /** ohne Finger unterwegs: den Weg vorausrechnen und, wenn der Browser ihn abspielt, nur noch ablesen */
  const plan = () => {
    if (!ahead || run.target.held) return
    // läuft er schon, gehört sein Stand zum letzten Bild: ab dann, sonst ab jetzt
    const start = raf ? bAt : performance.now()
    const c = course(run.b, run.target, run.travel)
    if (c.frames.length > 2 && ahead(c, start)) played = { c, start, at: 0 }
  }

  return {
    set(t, jump = false) {
      // dasselbe Ziel noch einmal (die Leiste misst neu): Der Lauf geht einfach weiter
      const same = (Object.keys(t) as (keyof DropTarget)[]).every((k) => {
        const a = run.target[k]
        const b = t[k]
        return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.5 : a === b
      })
      if (played && !jump && same) return
      unplay()
      const target = run.target
      const was = target.x
      const wasHeld = target.held
      Object.assign(target, t)
      if (!has || jump || still()) {
        // ohne Bewegung an die Stelle: ein Anheben unterwegs endet damit (sonst bliebe er angehoben stehen)
        if (t.lift === undefined && !target.held) target.lift = 0
        run.b = { ...restAt(target), lift: still() ? 0 : target.lift }
        has = true
        run.travel = 0
        draw(run.b)
        return
      }
      if (target.held) run.travel = 0
      else if (t.x !== undefined && (wasHeld || Math.abs(t.x - was) > 1)) {
        // neues Ziel oder losgelassen: angehoben hinüber, auf dem letzten Stück setzt er sich
        const far = Math.abs(target.x - run.b.x)
        if (far > 4) {
          run.travel = far
          target.lift = 1
        } else if (wasHeld) {
          run.travel = 0
          target.lift = 0
          landed?.(run.b.v)
        }
      }
      plan()
      schedule()
    },
    get body() {
      return has ? run.b : null
    },
    get target() {
      return run.target
    },
    stop() {
      if (played) {
        played = null
        ahead?.(null, 0)
      }
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    },
  }
}

/** Lupe: so viel größer (Anteil) erscheint, was mitten unter dem angehobenen Tropfen liegt */
export const LENS = 0.16

/**
 * Vergrößerung eines Knopfs unter dem Tropfen: voll in der Mitte, weich auslaufend bis zum Rand des Tropfens (`reach`,
 * halbe Breite), mal wie weit er angehoben ist.
 */
export function lensScale(dist: number, reach: number, lift: number): number {
  if (reach <= 0 || lift <= 0) return 1
  const u = Math.max(0, 1 - Math.abs(dist) / reach)
  return 1 + LENS * Math.min(1, lift) * u * u * (3 - 2 * u)
}

/**
 * Die Leiste selbst gibt nach: Gedrückt wird sie etwas größer, über ihr Ende hinausgezogen dehnt sie sich in diese
 * Richtung (`over` px über der Mitte des äußersten Platzes, Leiste `width` breit) und wird dabei etwas flacher.
 * Gibt die Faktoren und die Seite zurück, an der sie festhält.
 */
export function frameStretch(over: number, width: number, lift: number) {
  const swell = 0.015 * Math.max(0, Math.min(1, lift))
  const pull = width > 0 ? Math.min(0.12, (Math.abs(over) / width) * 0.6) : 0
  return { sx: 1 + swell + pull, sy: 1 + swell - pull * 0.45, anchor: over > 0 ? 'left' : over < 0 ? 'right' : 'center' }
}
