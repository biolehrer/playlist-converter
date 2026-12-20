// Auswahlfelder (Pinyin immer/automatisch/aus, Stimme, Farbschema, Tastatur …) und die Menüleiste: Die Markierung der
// gewählten Möglichkeit ist ein Tropfen (lib/liquid.ts). Antippen: Er hebt sich, gleitet hinüber, zieht sich dabei in
// die Länge und setzt sich wabbelnd. Man kann ihn auch greifen und ziehen oder über die Leiste wischen: Er folgt dem
// Finger, prallt an den Enden ab und staucht sich dort und rastet beim Loslassen dort ein, wohin ihn sein Schwung trägt.
// Wo er landet, läuft sein Stoß als Welle durch die Knöpfe der Leiste (lib/jelly.ts), wie bei der Kopfzeile.
// Stehen die Knöpfe untereinander (Menüleiste links am Tablet und PC), läuft alles senkrecht.
// `{@attach glide}` an der Hülle (.segmented in den Optionen, .seg im Zahnrad-Menü). Die Hülle bekommt die Klasse
// `glides`, `data-liquid` (andere Gesten lassen sie in Ruhe, app.css: nur senkrecht scrollen) und ein eigenes
// Markierungs-Element (.seg-glide in app.css); die gewählten Knöpfe selbst bleiben dann durchsichtig. Ohne JavaScript
// oder vor dem ersten Messen markiert sich der gewählte Knopf wie bisher selbst.
import { WAVE, edgesOf, heightFor, settle, simulate } from './jelly'
import { shockWave } from './shock'
import {
  frameStretch,
  leanShift,
  lensScale,
  liquid,
  overrun,
  pickIndex,
  shapeOf,
  wallShift,
  type Course,
  type Drop,
} from './liquid'
import { haptic } from './haptics'
import { tabFraction } from './tab-pager'
import { still } from './motion'

const CHOSEN = '[aria-pressed="true"], [aria-checked="true"]'

/** Auswahlfelder: markiert den gedrückten Knopf; der Tropfen wabbelt etwas ruhiger als in der Menüleiste (`FIRM`) */
export function glide(box: HTMLElement) {
  return glideMark(box, CHOSEN, undefined, false, undefined, undefined, undefined, FIRM)
}

/**
 * Gleitende Markierung für beliebige Gruppen: `chosen` findet das gewählte Element, `pick` das, worunter die
 * Markierung liegt (etwa die Pille hinter dem Symbol eines Reiters statt des ganzen Reiters), `lens` das, was der
 * angehobene Tropfen bedeckt (der ganze Reiter: Er wächst beim Anheben aus der kleinen Pille heraus), `frame` die sichtbare
 * Leiste, die beim Greifen nachgibt (Standard: die Hülle selbst). `track`: bekommt beim Ziehen und bis der Tropfen nach
 * dem Loslassen steht in jedem Bild seine Lage als Bruchteil der Plätze (1,5: mitten zwischen dem zweiten und dritten
 * Knopf), wie weit er angehoben ist und ob er am Finger hängt, danach null (Menüleiste: die Seiten gleiten mit,
 * lib/tab-pager.ts).
 */
export function glideWith(
  chosen: string,
  pick: (el: HTMLElement) => HTMLElement | null = (el) => el,
  lens?: (el: HTMLElement) => HTMLElement | null,
  frame?: (box: HTMLElement) => HTMLElement | null,
  track?: (at: number | null, lift?: number, held?: boolean) => void,
) {
  return (box: HTMLElement) => glideMark(box, chosen, pick, false, lens, frame, track)
}

/**
 * Reiter oben in den Bereichen unter „Üben“ (components/AreaHeader.svelte): Die Markierung folgt beim Wischen dem Finger
 * (Ereignis `glide-follow`, lib/zeichen/tab-drag.ts) und gleitet nach dem Wechsel von dort weiter, obwohl die
 * Kopfzeile mit der Seite neu aufgebaut wird (sie übernimmt die letzte Lage der alten, `handoff`).
 */
export function glideTabs(box: HTMLElement) {
  return glideMark(box, '[aria-current="page"]', (el) => el, true)
}

/** Ereignis an die Reiter: `progress` Anteil des Wegs zum rechten (positiv) oder linken Nachbarn, null: zurück */
export const FOLLOW_EVENT = 'glide-follow'

/** Tropfen einer eben abgebauten Reiterleiste (Lage samt Schwung), für die neue mit denselben Reitern */
let handoff: { key: string; drop: Drop; t: number } | null = null
/** Reiterleisten, die gerade stehen, mit ihrem Tropfen (die alte steht noch, wenn die neue kommt) */
const live = new Map<HTMLElement, { key: string; shown: () => Drop | null }>()
/** so lange (ms) gilt sie */
const HANDOFF_MS = 700

/** zwischen a und b, t von 0 bis 1 */
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** Lage von `el` in `box` (Summe der offsetLeft/offsetTop bis zur Hülle; Transforms zählen nicht mit) */
function offsetIn(el: HTMLElement, box: HTMLElement) {
  let x = 0
  let y = 0
  let n: HTMLElement | null = el
  while (n && n !== box) {
    x += n.offsetLeft
    y += n.offsetTop
    n = n.offsetParent as HTMLElement | null
  }
  return { x, y }
}

/** Erst ab so viel Weg (px) wird aus einem Tipp ein Ziehen */
const DRAG_SLOP = 8
/** Stoß der Landung auf die Knöpfe der Leiste: Anteil der Geschwindigkeit des Tropfens, höchstens KICK_MAX px/s;
 * er wirkt als kurzer weicher Zug (KICK_MS), damit kein Knopf ruckartig losspringt */
const KICK = 0.5
const KICK_MAX = 500
const KICK_MS = 90
/** so viel vom Tempo, mit dem der Tropfen an die Wand stößt, geht in die Welle durch die Knöpfe */
const BUMP = 0.8
/** so viel (mal wie weit er über das Ende läuft) gibt die Leiste dort nach */
const FRAME_GIVE = 0.8
/** etwas weniger gedämpft als die Kette der Kopfzeile: Die Welle schwingt sichtbar nach und läuft zu den Enden aus */
const BAR_WAVE = { ...WAVE, dHome: 12, dGap: 10, dBody: 7 }
/**
 * Wie kräftig eine Leiste wabbelt, als Anteil der vollen Stärke: Dehnen und Stauchen des Tropfens samt Wachsen quer
 * (`jelly`), Lupe (`lens`), Stoß auf die Knöpfe (`kick`; `stretch`: ob sie sich dabei strecken) und Stoßwelle (`shock`)
 */
export type Feel = { jelly: number; lens: number; kick: number; stretch: boolean; shock: number }
/** Menüleiste und Reiter: voll */
const LIVELY: Feel = { jelly: 1, lens: 1, kick: 1, stretch: true, shock: 1 }
/** Auswahlfelder und Regler (Optionen, Zahnrad): etwas ruhiger, sie sollen fest wirken */
export const FIRM: Feel = { jelly: 0.55, lens: 0.6, kick: 0.6, stretch: true, shock: 0.6 }
/**
 * Senkrechte Leiste (Menüleiste links): Ihre Knöpfe sind breiter als hoch, der Tropfen ist in Fahrtrichtung kurz. Mit
 * derselben Verformung wie waagrecht sähe er aus, als kippe er um die Querachse. Darum dort deutlich schwächer, und die
 * Knöpfe schwingen nur mit, ohne sich zu strecken.
 */
const UPRIGHT: Feel = { jelly: 0.35, lens: 0.35, kick: 0.5, stretch: false, shock: 0.5 }

/**
 * Safari (iPhone, iPad) zeichnet im Stromsparmodus, was die App selbst Bild für Bild bewegt, nur mit 30 Bildern/s;
 * Browser-Animationen laufen weiter mit voller Bildrate. Dort spielt der Browser den Weg des Tropfens ab, sobald ihn
 * kein Finger hält (vorausgerechnet, `liquid` mit `ahead`), wie schon die Seiten der Menüleiste. Chrome drosselt so
 * nicht; dort bleibt es beim Zeichnen je Bild. Am Finger zeichnet die App auch in Safari selbst.
 */
const AHEAD = typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none')

/**
 * Die Knöpfe der Leiste als weiche Kette (lib/jelly.ts): Der Knopf, auf dem der Tropfen landet, bekommt seinen Stoß
 * in Fahrtrichtung mit, die Nachbarn schwingen nach. Die Leiste hängt an beiden Enden.
 */
function ripple(items: HTMLElement[], at: number, v: number, vertical = false, feel = LIVELY) {
  if (still() || items.length < 2 || at < 0) return
  const kick = Math.max(-KICK_MAX, Math.min(KICK_MAX, v * KICK * feel.kick))
  if (Math.abs(kick) < 40) return
  const spans = items.map((e) =>
    vertical ? { left: e.offsetTop, width: e.offsetHeight } : { left: e.offsetLeft, width: e.offsetWidth },
  )
  const pos = edgesOf(spans)
  // sin² über KICK_MS hat den Mittelwert 1/2: so viel Kraft, dass der Knopf am Ende `kick` px/s schnell wäre
  const force = kick / ((KICK_MS / 1000) * 0.5)
  const pulls = [2 * at, 2 * at + 1].map((edge) => ({ edge, force, ms: KICK_MS }))
  const { frames, ms } = simulate(spans, spans, { pos, vel: pos.map(() => 0) }, { wallLeft: true, wallRight: true, pulls }, BAR_WAVE)
  settle(frames)
  items.forEach((e, i) => {
    for (const a of e.getAnimations()) if ((a as Animation & { ripple?: boolean }).ripple) a.cancel()
    const a = e.animate(
      frames.map((f) => {
        const translate = vertical ? `0 ${f.x[i]}px` : `${f.x[i]}px 0`
        if (!feel.stretch) return { translate }
        const along = f.sx[i]
        const across = heightFor(along)
        return { translate, scale: vertical ? `${across} ${along}` : `${along} ${across}` }
      }),
      { duration: ms, easing: 'linear' },
    )
    ;(a as Animation & { ripple?: boolean }).ripple = true
  })
}

function glideMark(
  box: HTMLElement,
  chosen: string,
  pick: (el: HTMLElement) => HTMLElement | null = (el) => el,
  follow = false,
  lens?: (el: HTMLElement) => HTMLElement | null,
  frame: (box: HTMLElement) => HTMLElement | null = (b) => b,
  track?: (at: number | null, lift?: number, held?: boolean) => void,
  calm: Feel = LIVELY,
) {
  const mark = document.createElement('span')
  mark.className = 'seg-glide'
  mark.setAttribute('aria-hidden', 'true')
  box.prepend(mark)
  // ab jetzt ist die Hülle der Bezugsrahmen der Markierung (position: relative in app.css)
  box.classList.add('glides')
  box.dataset.liquid = ''
  let first = true

  const key = follow ? (box.textContent ?? '') : ''
  /** Ruhemaße der Markierung (gesetzt, wenn sich das Ziel ändert; die Bewegung läuft nur über transform) und was sie
   * angehoben bedeckt (Mitte senkrecht, Breite, Höhe) */
  let rest = { y: 0, w: 0, h: 0 }
  let cover: { cy: number; w: number; h: number } | null = null

  /** die Knöpfe der Leiste, ihr gewählter und die Fläche, unter der die Markierung bei jedem liegt */
  const items = () => [...box.children].filter((e): e is HTMLElement => e instanceof HTMLElement && !e.matches('.seg-glide, .seg-hover'))
  const chosenItem = () => items().find((e) => e.matches(chosen)) ?? null
  /**
   * Stehen die Knöpfe untereinander? Dann läuft der Tropfen senkrecht: Alle Maße unten heißen nach der waagrechten
   * Leiste (x, w entlang der Leiste; y, h quer dazu) und sind dann vertauscht. Neu bestimmt, sobald die Leiste ihre
   * Form wechseln kann (Start, Größe, Greifen).
   */
  let vertical = false
  /** wie kräftig er wabbelt: senkrecht immer ruhig */
  const feel = () => (vertical ? UPRIGHT : calm)
  const orient = () => {
    const all = items()
    const a = all[0]
    const b = all[all.length - 1]
    vertical = all.length > 1 && Math.abs(b.offsetTop - a.offsetTop) > Math.abs(b.offsetLeft - a.offsetLeft)
    // senkrecht greift man den Tropfen nach oben und unten: Die Leiste lässt dann nur waagrechtes Scrollen durch
    box.dataset.liquid = vertical ? 'y' : ''
  }
  const spot = (item: HTMLElement) => {
    const on = pick(item)
    if (!on || !on.offsetWidth) return null
    const at = offsetIn(on, box)
    const big = lens?.(item)
    const b = big && big !== on && big.offsetWidth ? { at: offsetIn(big, box), w: big.offsetWidth, h: big.offsetHeight } : null
    if (vertical) {
      const c = b ? { cy: b.at.x + b.w / 2, w: b.h, h: b.w } : null
      return { x: at.y + on.offsetHeight / 2, y: at.x, w: on.offsetHeight, h: on.offsetWidth, el: on, cover: c }
    }
    const c = b ? { cy: b.at.y + b.h / 2, w: b.w, h: b.h } : null
    return { x: at.x + on.offsetWidth / 2, y: at.y, w: on.offsetWidth, h: on.offsetHeight, el: on, cover: c }
  }

  /** Mitten der Plätze und die Knöpfe dazu, gemessen beim Setzen des Ziels und beim Greifen (nicht in jedem Bild) */
  let laid: { items: HTMLElement[]; x: number[]; w: number[]; width: number; frame: { w: number; h: number } } = {
    items: [],
    x: [],
    w: [],
    width: 0,
    frame: { w: 0, h: 0 },
  }
  const measure = () => {
    const all = items()
    const spots = all.map(spot)
    const ok = all.filter((_, i) => spots[i])
    laid = {
      items: ok,
      x: spots.filter((p) => !!p).map((p) => p.x),
      w: ok.map((e) => (vertical ? e.offsetHeight : e.offsetWidth)),
      width: vertical ? box.offsetHeight : box.offsetWidth,
      frame: { w: frame(box)?.offsetWidth ?? 0, h: frame(box)?.offsetHeight ?? 0 },
    }
    // die äußersten Plätze sind die Wände, an denen der Tropfen abprallt
    if (laid.x.length) Object.assign(drop.target, { lo: laid.x[0], hi: laid.x[laid.x.length - 1] })
  }
  /** Knopf, über dem der Tropfen beim Ziehen gerade steht (färbt sich schon, Rast mit kurzem Vibrieren) */
  let under = -1
  /** Lupe und Leiste stehen gerade nicht in Ruhe */
  let bent = false

  /**
   * Wie der Tropfen bei `b` aussieht: transform der Markierung, Lupe je Knopf und die Leiste (transform um ihre Mitte;
   * die Seite, an der sie festhält, steckt in der Verschiebung). Nur gerechnet, damit es auch als Animation geht.
   */
  const look = (b: Drop) => {
    const s = shapeOf(b, 1, feel().jelly)
    // angehoben wächst die Markierung aus ihrer Ruheform zu dem, was sie bedeckt (lens), und noch etwas darüber hinaus
    const t = cover ? Math.max(0, Math.min(1.15, b.lift)) : 0
    const base = mix(b.w, cover ? cover.w * (b.w / rest.w || 1) : b.w, t)
    const w = base * s.sx
    const h = mix(rest.h, cover?.h ?? rest.h, t) * s.sy
    const cy = mix(rest.y + rest.h / 2, cover?.cy ?? 0, t)
    const x = b.x + leanShift(b, base * s.grow) + wallShift(b, drop.target, base * s.grow, base)
    const along = `${x - rest.w / 2}px`
    const across = `${cy - rest.h / 2}px`
    const sa = rest.w ? w / rest.w : 1
    const sc = rest.h ? h / rest.h : 1
    const markAt = vertical
      ? `translate(${across}, ${along}) scale(${sc}, ${sa})`
      : `translate(${along}, ${across}) scale(${sa}, ${sc})`
    // Lupe: unter ihm erscheinen die Knöpfe vergrößert wie unter Glas
    const lift = Math.max(0, b.lift)
    const into = b.into ?? 0
    const active = lift > 0.01 || !!grab?.moved || Math.abs(into) > 0.05
    const { x: at } = laid
    const lens = laid.items.map((_, i) => {
      const l = active ? lensScale(at[i] - b.x, w / 2 + laid.w[i] / 4, lift) : 1
      const m = 1 + (l - 1) * feel().lens
      return m > 1.001 ? `scale(${m})` : ''
    })
    // läuft der Tropfen über das Ende hinaus, gibt die Leiste dort ein wenig mit nach; gegriffen wird sie etwas größer
    const st = frameStretch(into * FRAME_GIVE, laid.width, grab ? lift : 0)
    const [sx, sy] = vertical ? [st.sy, st.sx] : [st.sx, st.sy]
    let bar = ''
    if (active && at.length && (sx !== 1 || sy !== 1)) {
      // fest an einer Seite: um die Mitte skaliert und so verschoben, dass diese Seite stehen bleibt
      const side = st.anchor === 'left' ? 1 : st.anchor === 'right' ? -1 : 0
      const shift = vertical ? ((sy - 1) * laid.frame.h) / 2 : ((sx - 1) * laid.frame.w) / 2
      const move = vertical ? `translate(0px, ${side * shift}px) ` : `translate(${side * shift}px, 0px) `
      bar = `${side ? move : ''}scale(${sx}, ${sy})`
    }
    return { mark: markAt, lens, bar, active }
  }
  /** das Aussehen setzen; Lupe und Leiste nur, wenn sie nicht ohnehin in Ruhe stehen (oder `all`) */
  const paint = (l: ReturnType<typeof look>, all = false) => {
    mark.style.transform = l.mark
    if (!l.active && !bent && !all) return
    laid.items.forEach((e, i) => (e.style.transform = l.lens[i] ?? ''))
    const f = frame(box)
    if (f) {
      f.style.transformOrigin = ''
      f.style.transform = l.bar
    }
  }
  /** `shown`: Der Browser spielt den Weg gerade als Animation ab, gesetzt werden dann nur Zustände */
  const draw = (b: Drop, shown = false) => {
    const l = look(b)
    if (!shown) paint(l)
    mark.classList.toggle('lifted', b.lift > 0.35)
    flags(b, l.active)
    if (track) report(b)
  }
  /** meldet die Lage an `track`, solange gezogen wird und bis der Tropfen danach steht */
  let tracking = false
  let trackTimer: ReturnType<typeof setTimeout> | undefined
  const report = (b: Drop) => {
    if (grab?.moved) tracking = true
    if (!tracking || laid.x.length < 2) return
    track!(tabFraction(laid.x, b.x), Math.max(0, Math.min(1, b.lift)), !!grab)
    if (!grab && Math.abs(b.x - drop.target.x) < 0.5 && Math.abs(b.v) < 8) stopTracking()
  }
  const stopTracking = () => {
    clearTimeout(trackTimer)
    if (!tracking) return
    tracking = false
    track!(null)
  }
  /** Zustände, die der Tropfen mitbringt: Leiste in Bewegung, beim Ziehen färbt sich der Knopf darunter schon */
  const flags = (b: Drop, active: boolean) => {
    if (!active && !bent) return
    bent = active
    box.classList.toggle('bending', active)
    // beim Ziehen: der Knopf darunter färbt sich, an jedem neuen gibt es eine Rast
    const { items: all, x } = laid
    const now = grab?.moved && x.length ? pickIndex(x, b.x, 0) : -1
    if (now !== under) {
      if (under >= 0) all[under]?.classList.remove('under')
      if (now >= 0) {
        all[now]?.classList.add('under')
        if (under >= 0) haptic('tap')
      }
      under = now
      box.classList.toggle('dragging', now >= 0)
    }
  }
  /** der Weg, den der Browser gerade abspielt (Markierung, Lupe, Leiste) */
  let playing: Animation[] = []
  /**
   * Ohne Finger unterwegs (nur Safari, siehe `AHEAD`): den vorausgerechneten Weg als Animationen abspielen, Bild für
   * Bild als Keyframes, ab derselben Startzeit wie die Rechnung. `null`: abbrechen und den Stand selbst setzen.
   */
  const ahead = (c: Course | null, start: number) => {
    for (const a of playing) a.cancel()
    playing = []
    if (!c) {
      const b = drop.body
      if (b) paint(look(b), true)
      return false
    }
    if (!AHEAD) return false
    const looks = c.frames.map(look)
    const timing: KeyframeAnimationOptions = { duration: (c.frames.length - 1) * c.dt * 1000, easing: 'linear', fill: 'both' }
    const play = (el: Element, frames: string[]) => {
      const a = el.animate(
        frames.map((transform) => ({ transform: transform || 'none' })),
        timing,
      )
      a.startTime = start
      playing.push(a)
    }
    play(mark, looks.map((l) => l.mark))
    laid.items.forEach((e, i) => {
      if (looks.some((l) => l.lens[i])) play(e, looks.map((l) => l.lens[i]))
    })
    const f = frame(box)
    if (f && looks.some((l) => l.bar)) {
      f.style.transformOrigin = ''
      play(f, looks.map((l) => l.bar))
    }
    return true
  }
  const drop = liquid(
    draw,
    (v) => {
      const all = items()
      const b = drop.body
      if (!b) return
      const at = all.findIndex((e) => {
        const p = spot(e)
        return p && Math.abs(p.x - drop.target.x) < 1
      })
      // fährt er auf den Platz ganz außen zu, stößt er gleich an die Wand: Dann läuft die Welle erst von dort
      const toWall = (at === all.length - 1 && v > 0) || (at === 0 && v < 0)
      if (!toWall) ripple(all, at, v, vertical, feel())
    },
    (side, v) => {
      // an die Wand gestoßen: Ein Wulst läuft durch den Tropfen, der Knopf ganz außen wird mit zur Wand gedrückt,
      // und die Welle läuft von dort zurück durch die Leiste
      shock.hit(side, v * feel().shock, vertical)
      const all = items()
      ripple(all, side > 0 ? all.length - 1 : 0, v * BUMP, vertical, feel())
    },
    ahead,
  )
  const shock = shockWave(mark)

  /** Tropfen der alten Leiste mit denselben Reitern: die noch stehende oder die eben abgebaute */
  const previous = () => {
    for (const [b, o] of live) if (b !== box && o.key === key && o.shown()) return o.shown()
    if (handoff && handoff.key === key && performance.now() - handoff.t < HANDOFF_MS) return handoff.drop
    return null
  }

  /** Ruhemaße für die Markierung unter `on` setzen */
  const size = (p: { y: number; w: number; h: number; el: HTMLElement; cover: typeof cover }) => {
    rest = { y: p.y, w: p.w, h: p.h }
    cover = p.cover
    measure()
    mark.style.width = `${vertical ? p.h : p.w}px`
    mark.style.height = `${vertical ? p.w : p.h}px`
    mark.style.borderRadius = getComputedStyle(p.el).borderRadius
  }

  const place = () => {
    orient()
    const item = chosenItem()
    const p = item && spot(item)
    if (!p) {
      mark.style.opacity = '0'
      return
    }
    mark.style.opacity = '1'
    size(p)
    // neue Reiterleiste nach einem Wechsel: von der Lage der alten aus weitergleiten
    const old = first && follow ? previous() : null
    if (old) {
      handoff = null
      first = false
      drop.set({ x: old.x, w: old.w, lift: 0, held: false }, true)
      Object.assign(drop.body!, { v: old.v, d: old.d, vd: old.vd })
    }
    // erstes Mal und nach Größenänderung ohne Bewegung an die Stelle setzen
    if (grab?.moved) return
    drop.set({ x: p.x, w: p.w, held: false }, first)
    first = false
  }

  const mo = new MutationObserver(place)
  mo.observe(box, { subtree: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-checked', 'aria-current'], childList: true })
  /** neu messen ohne Gleiten (Größe geändert) */
  const jump = () => {
    first = true
    place()
  }
  // der Beobachter meldet sich auch gleich zu Beginn; nur echte Größenänderungen zählen, sonst springt eine
  // übergebene Markierung (glideTabs) ans Ziel, statt zu gleiten
  let boxSize = `${box.offsetWidth}x${box.offsetHeight}`
  const ro = new ResizeObserver(() => {
    const now = `${box.offsetWidth}x${box.offsetHeight}`
    if (now === boxSize) return
    boxSize = now
    jump()
  })
  ro.observe(box)
  // Bildschirm gedreht oder Fenster breiter: Leiste wechselt ihre Form (unten, Rail, Seitenleiste)
  window.addEventListener('resize', jump)

  /** beim Wischen der Seite: Markierung zwischen gewähltem Reiter und Nachbarn, am Finger; null: zurück an ihren Platz */
  const onFollow = (e: Event) => {
    const p = (e as CustomEvent<number | null>).detail
    if (p === null) {
      place()
      return
    }
    const all = items()
    const i = all.findIndex((t) => t.matches(chosen))
    const a = all[i] && spot(all[i])
    const b = all[i + Math.sign(p)] && spot(all[i + Math.sign(p)])
    if (!a || !b) return
    const t = Math.min(1, Math.abs(p))
    drop.set({ x: mix(a.x, b.x, t), w: mix(a.w, b.w, t), held: true, lift: 0 })
  }
  if (follow) {
    box.addEventListener(FOLLOW_EVENT, onFollow)
    live.set(box, { key, shown: () => drop.body && { ...drop.body } })
  }

  // ---------- greifen, ziehen, wischen ----------
  /** der Finger (oder die Maus) auf der Leiste: wo er anfing, ob er schon zieht, Abstand zur Mitte des Tropfens */
  let grab: { id: number; x: number; y: number; moved: boolean; onMark: boolean; off: number } | null = null
  /** nach einem Ziehen kommt kein Tipp mehr an (der Knopf unter dem Finger würde sonst gewählt) */
  let swallow = false
  let swallowTimer: ReturnType<typeof setTimeout> | undefined
  const swallowNext = () => {
    swallow = true
    clearTimeout(swallowTimer)
    swallowTimer = setTimeout(() => (swallow = false), 400)
  }
  /** Finger in Koordinaten der Hülle, entlang der Leiste */
  const inBox = (e: { clientX: number; clientY: number }) => {
    const r = box.getBoundingClientRect()
    return vertical ? e.clientY - r.top - box.clientTop : e.clientX - r.left - box.clientLeft
  }

  const down = (e: PointerEvent) => {
    swallow = false
    if (!e.isPrimary || e.button !== 0 || still() || !drop.body) return
    const hit = items().find((i) => i.contains(e.target as Node))
    if (!hit || (hit as HTMLButtonElement).disabled) return
    const onMark = hit === chosenItem()
    orient()
    measure()
    grab = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, onMark, off: onMark ? drop.body.x - inBox(e) : 0 }
    // den Tropfen gegriffen: er hebt sich schon beim Berühren und bleibt unter dem Finger
    if (onMark) drop.set({ x: drop.body.x, lift: 1, held: true })
  }
  const moveTo = (e: PointerEvent) => {
    const spots = items().map(spot).filter((p) => !!p)
    if (!spots.length) return
    const lo = spots[0].x
    const hi = spots[spots.length - 1].x
    // über das Ende hinaus: Der Tropfen bleibt an der Wand und staucht sich, statt hinauszurutschen
    const raw = inBox(e) + grab!.off
    const x = Math.max(lo, Math.min(hi, raw))
    drop.set({ x: x + overrun(raw - x, rest.w), lo, hi, held: true, lift: 1 })
  }
  const move = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return
    // entlang der Leiste und quer dazu
    const da = vertical ? e.clientY - grab.y : e.clientX - grab.x
    const dc = vertical ? e.clientX - grab.x : e.clientY - grab.y
    if (!grab.moved) {
      if (Math.abs(da) < DRAG_SLOP && Math.abs(dc) < DRAG_SLOP) return
      // quer zur Leiste: Die Seite scrollt, der Tropfen bleibt
      if (Math.abs(dc) > Math.abs(da)) return end(e)
      grab.moved = true
      swallowNext()
      try {
        box.setPointerCapture(e.pointerId)
      } catch {
        // schon losgelassen
      }
    }
    moveTo(e)
  }
  const end = (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return
    const g = grab
    grab = null
    // falls der Tropfen nicht mehr gezeichnet wird (steht schon), endet das Melden spätestens hier
    if (tracking) {
      clearTimeout(trackTimer)
      trackTimer = setTimeout(stopTracking, 1500)
    }
    const b = drop.body
    if (!g.moved || !b) {
      // Tipp: auf den gewählten setzt sich der Tropfen wieder, auf einen anderen gleitet er nach dem Klick hinüber
      const p = g.onMark && chosenItem() && spot(chosenItem()!)
      if (p) drop.set({ x: p.x, w: p.w, held: false })
      return
    }
    const all = items()
    const spots = all.map(spot)
    const cancelled = e.type === 'pointercancel'
    const chosenAt = all.indexOf(chosenItem()!)
    const at = cancelled ? chosenAt : pickIndex(spots.map((p) => p?.x ?? Infinity), b.x, b.v)
    const p = spots[at]
    if (!p) return place()
    size(p)
    // losgelassen: gleitet angehoben zum Platz und setzt sich dort (oder gleich, wenn er schon da ist)
    drop.set({ x: p.x, w: p.w, held: false })
    if (at !== chosenAt) {
      swallow = false
      all[at].click()
      swallowNext()
    }
  }
  const eat = (e: MouseEvent) => {
    if (!swallow) return
    swallow = false
    e.stopPropagation()
    e.preventDefault()
  }
  box.addEventListener('pointerdown', down)
  box.addEventListener('pointermove', move)
  box.addEventListener('pointerup', end)
  box.addEventListener('pointercancel', end)
  box.addEventListener('click', eat, true)

  place()
  return () => {
    shock.stop()
    stopTracking()
    if (follow && drop.body) handoff = { key, drop: { ...drop.body }, t: performance.now() }
    drop.stop()
    clearTimeout(swallowTimer)
    live.delete(box)
    box.removeEventListener(FOLLOW_EVENT, onFollow)
    box.removeEventListener('pointerdown', down)
    box.removeEventListener('pointermove', move)
    box.removeEventListener('pointerup', end)
    box.removeEventListener('pointercancel', end)
    box.removeEventListener('click', eat, true)
    mo.disconnect()
    ro.disconnect()
    window.removeEventListener('resize', jump)
    mark.remove()
    for (const e of laid.items) {
      e.style.transform = ''
      e.classList.remove('under')
    }
    const f = frame(box)
    if (f) f.style.transform = ''
    box.classList.remove('glides', 'bending', 'dragging')
    delete box.dataset.liquid
  }
}

/**
 * Am Rechner mit Maus: Ein heller Grund folgt dem Zeiger von Eintrag zu Eintrag (`item`) und gleitet hinüber, statt dass
 * jeder Eintrag für sich aufleuchtet; er wächst beim Hineinfahren aus dem Eintrag und vergeht beim Verlassen. Über dem
 * gewählten Eintrag (`chosen`) blendet er aus, der hat seine eigene Markierung. `{@attach hoverGlide('.tab')}`
 */
export function hoverGlide(item: string, chosen = '[aria-current="page"]') {
  return (box: HTMLElement) => {
    if (typeof matchMedia !== 'function' || !matchMedia('(hover: hover) and (pointer: fine)').matches) return
    const pill = document.createElement('span')
    pill.className = 'seg-hover'
    pill.setAttribute('aria-hidden', 'true')
    box.prepend(pill)
    box.classList.add('hover-glides')
    let on: HTMLElement | null = null

    const place = (el: HTMLElement, jump: boolean) => {
      const { x, y } = offsetIn(el, box)
      if (jump) pill.style.transition = 'none'
      pill.style.width = `${el.offsetWidth}px`
      pill.style.height = `${el.offsetHeight}px`
      pill.style.borderRadius = getComputedStyle(el).borderRadius
      pill.style.transform = `translate(${x}px, ${y}px)`
      if (jump) {
        void pill.offsetWidth
        pill.style.transition = ''
      }
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const el = (e.target as Element).closest<HTMLElement>(item)
      if (!el || !box.contains(el) || el === on) return
      const fresh = !on
      on = el
      place(el, fresh)
      pill.classList.toggle('shown', !el.matches(chosen))
    }
    const leaveBox = () => {
      on = null
      pill.classList.remove('shown')
    }
    box.addEventListener('pointerover', over)
    box.addEventListener('pointerleave', leaveBox)
    return () => {
      box.removeEventListener('pointerover', over)
      box.removeEventListener('pointerleave', leaveBox)
      pill.remove()
      box.classList.remove('hover-glides')
    }
  }
}
