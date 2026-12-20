// Randtropfen (animation_archive/randtropfen, Variante „Knopf aus dem Rand“), als Vanilla-Port von EdgeDrop.svelte.
// Der Rand wölbt sich, der Tropfen zieht einen Hals, reißt ab, schnellt vor, wabbelt nach und streckt sich zur Pille;
// erst dann tauchen Symbol und Schrift auf. Ein Tipp schickt eine helle Welle vom Symbol aus durch die Pille, sie
// schwillt kurz an und fließt danach zurück in den Rand. Werte unverändert aus dem Archiv.
import { dropAttached, dropPath, dropShape, dropStretch, springStep, still } from './anim.js'

const FORM = { response: 0.75, bounce: 0.12 }
const MELT = 2.6
const WOB = { response: 0.42, bounce: 0.55, snap: 220 }
const LAG = 14
const POP = { response: 0.35, bounce: 0.5, kick: 1.1 }
const WAVE = { response: 0.42 }
const NS = 'http://www.w3.org/2000/svg'

export class EdgeDrop {
  /** host: Fläche, an deren linkem Rand sich der Tropfen bildet (overflow wird hier versteckt) */
  constructor(host, { height = 60, gap = 16, bottom = 22 } = {}) {
    Object.assign(this, { host, height, gap, bottom })
    this.want = false
    this.p = 0; this.vp = 0; this.wob = 0; this.vwob = 0; this.pop = 0; this.vpop = 0
    this.burst = 0; this.vburst = 0; this.tapped = false; this.held = false
    this.frame = 0; this.last = 0; this.next = null

    host.classList.add('edge-drop')
    this.body = el('div', 'drop-body')
    this.svg = document.createElementNS(NS, 'svg')
    this.shadow = document.createElementNS(NS, 'rect')
    this.shadow.setAttribute('class', 'drop-shadow')
    this.svg.append(this.shadow)
    this.fill = el('div', 'drop-fill') // Glas: Hintergrund + Unschärfe, auf den Umriss beschnitten
    this.rim = document.createElementNS(NS, 'svg')
    this.rim.setAttribute('class', 'drop-rim')
    this.rimPath = document.createElementNS(NS, 'path')
    this.wave = document.createElementNS(NS, 'circle')
    const id = `drop-clip-${Math.random().toString(36).slice(2, 8)}`
    const defs = document.createElementNS(NS, 'defs')
    const clip = document.createElementNS(NS, 'clipPath')
    clip.id = id
    this.clipPath = document.createElementNS(NS, 'path')
    clip.append(this.clipPath)
    defs.append(clip)
    this.wave.setAttribute('clip-path', `url(#${id})`)
    this.rim.append(defs, this.wave, this.rimPath)
    this.faces = [el('span', 'drop-face'), el('span', 'drop-face on')]
    this.body.append(this.svg, this.fill, this.rim, ...this.faces)
    this.hit = el('a', 'drop-hit')
    this.hit.target = '_blank'
    this.hit.rel = 'noopener'
    this.hit.addEventListener('click', () => this.tap())
    host.append(this.body, this.hit)

    this.measure = () => { this.w = host.clientWidth; this.h = host.clientHeight; this.wake() }
    new ResizeObserver(this.measure).observe(host)
    this.measure()
  }

  /** zeigen ({ html, label, href, onTap }) oder verstecken (null); ein neuer Inhalt kommt erst, wenn er im Rand ist */
  set(content) {
    if (content && this.content && this.p > 0.01 && content.html !== this.content.html) {
      this.next = content
      this.want = false
    } else if (content) {
      this.apply(content)
      this.want = true
    } else {
      this.next = null
      this.want = false
    }
    this.wake()
  }

  apply(c) {
    this.content = c
    for (const f of this.faces) f.innerHTML = c.html
    this.hit.href = c.href
    this.hit.setAttribute('aria-label', c.label)
  }

  tap() {
    if (this.p < 0.6) return
    this.tapped = true
    this.vpop += POP.kick
    this.content?.onTap?.()
    this.wake()
  }

  wake() {
    if (this.frame) return
    this.last = 0
    this.frame = requestAnimationFrame((t) => this.run(t))
  }

  run(now) {
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 1 / 60)
    this.last = now
    // nach dem Tipp bleibt er stehen, bis die Welle fast durch ist, und fließt erst dann zurück
    const target = (this.want && !this.tapped) || (this.tapped && this.burst < 0.85) ? 1 : 0
    const base0 = dropShape(this.p, this.size(), MELT)
    if (still()) {
      this.p = target; this.vp = 0; this.burst = this.tapped ? 1 : 0
    } else {
      ;({ x: this.p, v: this.vp } = springStep(this.p, this.vp, target, dt, FORM.response, FORM.bounce))
      ;({ x: this.wob, v: this.vwob } = springStep(this.wob, this.vwob, 0, dt, WOB.response, WOB.bounce))
      ;({ x: this.burst, v: this.vburst } = springStep(this.burst, this.vburst, this.tapped ? 1 : 0, dt, WAVE.response, 0))
      ;({ x: this.pop, v: this.vpop } = springStep(this.pop, this.vpop, 0, dt, POP.response, POP.bounce))
      // reißt der Hals, schnellt der Tropfen vor; fließt er wieder an, gibt es einen kleinen Ruck zurück
      const attached = dropAttached(base0)
      if (this.held && !attached && this.vp > 0) this.vwob += WOB.snap
      if (!this.held && attached && this.vp < 0 && this.p > 0.3) this.vwob -= WOB.snap * 0.5
      this.held = attached
    }
    if (this.p < 0.002 && target === 0 && Math.abs(this.vp) < 0.01) {
      this.p = 0; this.vp = 0; this.tapped = false; this.burst = 0
      if (this.next) { this.apply(this.next); this.next = null; this.want = true }
      else if (this.content?.again) this.want = true // nach dem Tipp neu bilden (nächster Teil)
    }
    this.draw()
    const resting = Math.abs(this.p - target) < 0.001 && Math.abs(this.vp) < 0.01 && Math.abs(this.wob) < 0.05 &&
      Math.abs(this.vwob) < 1 && Math.abs(this.pop) < 0.001 && Math.abs(this.vpop) < 0.01 &&
      Math.abs(this.burst - (this.tapped ? 1 : 0)) < 0.002 && !(target === 0 && this.next)
    this.frame = resting ? 0 : requestAnimationFrame((t) => this.run(t))
  }

  size() {
    return { width: Math.max(120, (this.w || 0) - 2 * this.gap), height: this.height, gap: this.gap }
  }

  draw() {
    const { w = 0, h = 0, height, bottom } = this
    const full = this.size().width
    const cy = h - bottom - height / 2
    const base = dropShape(this.p, this.size(), MELT)
    const shape = dropStretch(base, Math.max(-8, Math.min(22, this.vp * LAG)) + 0.6 * this.wob, 0.5 * this.wob)
    const shown = this.p > 0.001
    const d = shown && w ? dropPath(shape, 0, -1, cy) : ''
    const len = 2 * shape.r + shape.straight
    const lift = dropAttached(shape) ? 0 : Math.min(1, Math.max(0, (this.p - 0.6) / 0.2))
    const fade = Math.min(1, Math.max(0, (this.p - 0.58) / 0.22))
    const grow = Math.min(0.7 + 0.3 * fade, len / full, (2 * shape.r) / height) || 0
    const faceAt = shape.near + len / 2 - full / 2
    const iconAt = 30 // Mitte des Symbols in der Pille: von dort läuft die Welle
    const iconX = faceAt + full / 2 + (iconAt - full / 2) * grow
    const wave = this.burst * (len + 30)

    this.svg.setAttribute('width', w); this.svg.setAttribute('height', h)
    this.rim.setAttribute('width', w); this.rim.setAttribute('height', h)
    Object.entries({ x: shape.near, y: cy - shape.r, width: Math.max(0, len), height: Math.max(0, 2 * shape.r), rx: shape.r, opacity: lift })
      .forEach(([k, v]) => this.shadow.setAttribute(k, v))
    this.fill.style.clipPath = d ? `path('${d}')` : 'inset(50%)'
    this.rimPath.setAttribute('d', d)
    this.wave.setAttribute('cx', iconX); this.wave.setAttribute('cy', cy); this.wave.setAttribute('r', Math.max(0, wave))
    this.clipPath.setAttribute('d', d)
    this.body.style.transformOrigin = `${shape.near + len / 2}px ${cy}px`
    this.body.style.scale = this.pop ? String(1 + this.pop * 0.05) : ''
    this.faces.forEach((f, i) => {
      f.style.top = `${cy}px`
      f.style.height = `${height}px`
      f.style.width = `${full}px`
      f.style.left = `${faceAt}px`
      f.style.opacity = shown ? fade : 0
      f.style.scale = grow
      f.style.filter = fade < 1 ? `blur(${Math.round((1 - fade) * 40) / 10}px)` : ''
      if (i === 1) f.style.clipPath = `circle(${wave / (grow || 1)}px at ${iconAt}px 50%)`
    })
    Object.assign(this.hit.style, {
      top: `${cy - height / 2}px`, height: `${height}px`, left: `${this.gap}px`, width: `${full}px`,
      pointerEvents: this.p > 0.6 && this.want ? 'auto' : 'none',
    })
    this.hit.tabIndex = this.p > 0.6 && this.want ? 0 : -1
  }
}

function el(tag, cls) {
  const e = document.createElement(tag)
  e.className = cls
  return e
}
