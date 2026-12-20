// Fließendes Fenster, Variante „Glasstück“ (animation_archive/fliessendes-fenster), als Vanilla-Port des Ablaufs aus
// Popup.svelte: Eine Listenzeile fließt als ein Stück Glas zu ihrem Fenster auf und beim Schließen zurück.
// Form GLASS (morph.ts), Federn, Trägheit, gedämpftes Mitdehnen des Inhalts und Nachrücken der Liste wie im Archiv.
// Statt 32 Bänder wird der Inhalt als ein Stück gedehnt und auf die Form beschnitten.
import {
  GLASS, INERTIA_STILL, cssEase, fitIndex, funnelContent, funnelPath, funnelShapeFrom, inertia, restIndex,
  shapeClosed, spring, springAt, settle, still, stretchShape,
} from './anim.js'

const STEP = 4 // ms je vorausberechnetem Bild
const OPEN = { top: [0.38, 0], bottom: [0.42, 0] }
const CLOSE = { top: [0.36, 0], bottom: [0.4, 0] }
const STRETCH = 0.6
const SHUT = spring(0.56, 0.1) // Platz der Zeile schließen
const REOPEN = spring(0.4, 0) // und wieder öffnen
const clamp01 = (x) => Math.min(1, Math.max(0, x))
const ramp = (x, a, b) => clamp01((x - a) / (b - a))
const boxOf = (r) => ({ left: r.left, top: r.top, width: r.width, height: r.height })

/** Bilder einer Form-Bewegung vorausrechnen; `from`/`to`: closed-Wert (1 Knopf, 0 Fenster) */
function frames(win, btn, winR, btnR, opening) {
  const [rt, bt] = opening ? OPEN.top : CLOSE.top
  const [rb, bb] = opening ? OPEN.bottom : CLOSE.bottom
  const ft = springAt(rt, bt)
  const fb = springAt(rb, bb)
  const ms = Math.max(settle(rt, bt), settle(rb, bb)) * 1000 + 40
  const shapes = []
  for (let t = 0; t <= ms; t += STEP) {
    const a = ft(t / 1000)
    const b = fb(t / 1000)
    const top = opening ? 1 - a : a
    const bottom = opening ? 1 - b : b
    shapes.push(funnelShapeFrom(top, win, btn, winR, btnR, bottom, GLASS))
  }
  // Trägheit wie ein Tropfen, zum Knopf hin auslaufend, damit die Übergabe sitzt
  const centers = shapes.map((f) => (f.top + f.bottom) / 2)
  const s = inertia(centers, STEP, INERTIA_STILL)
  return shapes.map((f, i) => {
    const whole = shapeClosed(f, win, btn)
    return { f: stretchShape(f, s[i] * (1 - ramp(whole, 0.8, 1))), whole }
  })
}

export class GlassWindow {
  /** win: das echte Fenster (fest positioniert, versteckt), layer: Ebene für die Form, scrim: Abdunklung dahinter */
  constructor(win, { layer, scrim }) {
    Object.assign(this, { win, layer, scrim })
    this.shape = document.createElement('div')
    this.shape.className = 'genie-shape'
    this.copy = document.createElement('div')
    this.copy.className = 'genie-copy'
    this.layer.append(this.shape, this.copy)
    this.busy = false
    this.row = null
  }

  async open(row, fill) {
    if (this.busy || this.row) return
    this.busy = true
    this.row = row
    fill(this.win)
    document.documentElement.classList.add('locked')
    this.win.hidden = false
    this.win.style.visibility = 'hidden'
    const btnRect = row.getBoundingClientRect()
    this.btn = boxOf(btnRect)
    this.btnR = Math.min(18, btnRect.height / 2)
    this.winBox = boxOf(this.win.getBoundingClientRect())
    this.winR = parseFloat(getComputedStyle(this.win).borderTopLeftRadius) || 32
    this.scrim.hidden = false
    this.scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, fill: 'forwards' })

    if (still()) return this.finishOpen()
    // Die Zeile ist fort, solange ihr Fenster offen ist; ihr Platz schließt sich ab der halben Lösezeit
    row.style.opacity = '0'
    const li = row.parentElement
    this.gapAnim = li.animate([{ marginBottom: '0px' }, { marginBottom: `${-btnRect.height}px` }],
      { duration: SHUT.ms, delay: 120, easing: cssEase(SHUT), fill: 'forwards' })

    const list = frames(this.winBox, this.btn, this.winR, this.btnR, true)
    const end = restIndex(list.map((x) => x.f), this.winBox)
    await this.play(list.slice(0, end + 1), (i) => i === Math.max(0, end - 25) && (this.win.style.visibility = ''))
    this.finishOpen()
  }

  finishOpen() {
    this.win.style.visibility = ''
    this.layer.hidden = true
    this.busy = false
    this.win.querySelector('[data-autofocus]')?.focus({ preventScroll: true })
  }

  async close() {
    if (this.busy || !this.row) return
    this.busy = true
    const row = this.row
    this.scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).onfinish = () => (this.scrim.hidden = true)
    if (still()) {
      this.win.hidden = true
      return this.finishClose(row)
    }
    fillCopy(this.copy, this.win)
    this.win.style.visibility = 'hidden'
    // Platz wieder öffnen, bis das Fenster ankommt
    this.gapAnim?.cancel()
    const li = row.parentElement
    li.animate([{ marginBottom: `${-this.btn.height}px` }, { marginBottom: '0px' }], { duration: REOPEN.ms, easing: cssEase(REOPEN) })
    const list = frames(this.winBox, this.btn, this.winR, this.btnR, false)
    const end = fitIndex(list.map((x) => x.f), this.btn)
    await this.play(list.slice(0, end + 1), (i) => i === Math.max(0, end - 25) && (row.style.opacity = ''), true)
    this.win.hidden = true
    this.win.style.visibility = ''
    this.finishClose(row)
  }

  finishClose(row) {
    row.style.opacity = ''
    this.layer.hidden = true
    document.documentElement.classList.remove('locked')
    this.row = null
    this.busy = false
    row.focus({ preventScroll: true })
  }

  /** Bilder abspielen; die Uhr ist currentTime einer leeren Web Animation (wie im Archiv) */
  play(list, onFrame, closing = false) {
    if (!closing) fillCopy(this.copy, this.win)
    this.layer.hidden = false
    const clock = this.layer.animate([], { duration: list.length * STEP })
    return new Promise((resolve) => {
      let shown = -1
      const tick = () => {
        const i = Math.min(list.length - 1, Math.floor((clock.currentTime ?? 0) / STEP))
        if (i !== shown) {
          for (let k = shown + 1; k <= i; k++) onFrame(k)
          shown = i
          this.draw(list[i])
        }
        if (i >= list.length - 1) { clock.cancel(); resolve(); return }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  }

  draw({ f, whole }) {
    this.shape.style.clipPath = `path('${funnelPath(f)}')`
    // Inhalt: wird die Form schmaler, folgt er ganz; breiter als hoch nur gedämpft (STRETCH)
    const c = funnelContent(f)
    const W = this.winBox.width
    const H = this.winBox.height
    const sy = c.height / H
    const full = c.width / W
    const sx = Math.min(full, sy * (full / sy) ** STRETCH)
    const left = c.left + (c.width - W * sx) / 2
    this.copy.style.transform = `translate(${left}px, ${c.top}px) scale(${sx}, ${sy})`
    this.copy.style.opacity = String(1 - ramp(whole, 0.55, 0.85))
    this.copy.style.clipPath = `path('${funnelPath({ ...f, top: f.top - c.top, bottom: f.bottom - c.top, topX: (f.topX - left) / sx, bottomX: (f.bottomX - left) / sx, topWidth: f.topWidth / sx, bottomWidth: f.bottomWidth / sx, topRadius: f.topRadius / sx, bottomRadius: f.bottomRadius / sx }).replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, x, y) => `${x},${(y / sy).toFixed(2)}`)}')`
  }
}

function fillCopy(copy, win) {
  copy.innerHTML = win.innerHTML
  copy.style.width = `${win.offsetWidth}px`
  copy.style.height = `${win.offsetHeight}px`
  copy.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'))
}
