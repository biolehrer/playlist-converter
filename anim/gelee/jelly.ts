// Eine Reihe von Knöpfen als eine weiche Kette: Jeder Knopf hat eine linke und eine rechte Kante, zwischen ihnen
// sitzt eine Feder (der Knopf selbst ist etwas nachgiebig), und von Knopf zu Knopf hält eine Feder den Abstand.
// Bekommt ein Knopf einen Stoß (rutscht er in eine Lücke oder drückt sich ein Knopf gequetscht dazwischen), läuft
// der Stoß als Welle durch die Kette: Der nächste Nachbar wird zuerst gedrückt oder gezogen, gibt es schwächer
// weiter, und so fort, bis alles gedämpft zur Ruhe kommt. Hier nur die Rechnung, ohne DOM.

export interface Span {
  left: number
  width: number
}

/** Lage und Geschwindigkeit (px/s) der Kanten: 2i links, 2i+1 rechts */
export interface ChainState {
  pos: number[]
  vel: number[]
}

export interface WaveFrame {
  /** Verschiebung der Mitte (px) und Breite (Anteil) je Knopf, gemessen an seinem Platz im Layout */
  x: number[]
  sx: number[]
}

export interface WaveOptions {
  /** an welchen Enden die Reihe an der Wand hängt (eine rechtsbündige Reihe rechts) */
  wallLeft?: boolean
  wallRight?: boolean
  /** Bilder je Sekunde der Ausgabe */
  fps?: number
  /** feste Dauer (ms); ohne sie läuft die Rechnung, bis die Kette ruht (höchstens maxMs) */
  ms?: number
  maxMs?: number
  /** ein Knopf, der fest an seinem Platz steht (etwa der, in dem ein Fenster gerade gelandet ist) */
  pinned?: number
  /** Zug von außen an einer Kante: schwillt weich an und wieder ab (sin²), Kraft in px/s² (+ nach rechts) */
  pulls?: Pull[]
}

export interface Pull {
  edge: number
  force: number
  ms: number
  delay?: number
  /** Verlauf der Kraft (Anteil von force) in gleichen Schritten über ms; ohne ihn sin² */
  curve?: number[]
}

/** Kraft eines Zugs zur Zeit t (s) */
export function pullAt(p: Pull, t: number) {
  const u = (t * 1000 - (p.delay ?? 0)) / p.ms
  if (u <= 0 || u >= 1) return 0
  if (!p.curve) return p.force * Math.sin(Math.PI * u) ** 2
  const x = u * (p.curve.length - 1)
  const i = Math.floor(x)
  return p.force * (p.curve[i] + (x - i) * ((p.curve[i + 1] ?? 0) - p.curve[i]))
}

/** Federhärte (Masse 1, je s²) und Dämpfung (auf die Geschwindigkeit gegeneinander): Knopf in sich, Abstand zum
 * Nachbarn, Zug zurück an den eigenen Platz, Wand */
export const WAVE = {
  body: 550,
  gap: 900,
  home: 200,
  wall: 400,
  dBody: 9,
  dGap: 12,
  dHome: 16,
  /** Dehnung in Fahrtrichtung je px/s, höchstens stretchMax */
  stretch: 0.0003,
  stretchMax: 0.1,
}

const round = (x: number) => Math.round(x * 1000) / 1000 + 0

export const edgesOf = (spans: Span[]) => spans.flatMap((r) => [r.left, r.left + r.width])

/**
 * Die Kette schwingt von `state` zu ihrer Ruhelage `rest`. Die Bilder sind an `layout` gemessen (wo die Knöpfe im
 * Layout tatsächlich stehen; meist dasselbe wie `rest`). Gibt Bilder in gleichen Abständen zurück und den Zustand
 * am Ende.
 */
export function simulate(rest: Span[], layout: Span[], state: ChainState, opts: WaveOptions = {}, W = WAVE) {
  const { wallLeft = false, wallRight = false, fps = 60, maxMs = 1400 } = opts
  const n = rest.length
  const home = edgesOf(rest)
  const pos = [...state.pos]
  const vel = [...state.vel]
  const gaps = rest.slice(1).map((r, i) => r.left - (rest[i].left + rest[i].width))
  const sub = 8
  const dt = 1 / (fps * sub)
  const frames: WaveFrame[] = []
  const snap = () => {
    const x: number[] = []
    const sx: number[] = []
    for (let i = 0; i < n; i++) {
      // wer schnell rutscht, zieht sich in Fahrtrichtung etwas in die Länge (wie ein Tropfen)
      const speed = Math.abs(vel[2 * i] + vel[2 * i + 1]) / 2
      const w = (pos[2 * i + 1] - pos[2 * i]) * (1 + Math.min(W.stretchMax, speed * W.stretch))
      x.push(round((pos[2 * i] + pos[2 * i + 1]) / 2 - (layout[i].left + layout[i].width / 2)))
      sx.push(round(Math.min(1.5, Math.max(0.4, w / layout[i].width))))
    }
    frames.push({ x, sx })
  }
  snap()
  const force = pos.map(() => 0)
  const total = Math.round(((opts.ms ?? maxMs) / 1000) * fps)
  const pulls = opts.pulls ?? []
  const pulling = (t: number) => pulls.some((p) => t * 1000 < (p.delay ?? 0) + p.ms)
  for (let frame = 1; frame <= total; frame++) {
    for (let k = 0; k < sub; k++) {
      force.fill(0)
      const t = ((frame - 1) * sub + k) * dt
      for (const p of pulls) force[p.edge] += pullAt(p, t)
      for (let i = 0; i < n; i++) {
        const l = 2 * i
        const r = l + 1
        const body = W.body * (pos[r] - pos[l] - rest[i].width) + W.dBody * (vel[r] - vel[l])
        force[l] += body
        force[r] -= body
        force[l] -= W.home * (pos[l] - home[l]) + W.dHome * vel[l]
        force[r] -= W.home * (pos[r] - home[r]) + W.dHome * vel[r]
        if (i < n - 1) {
          const gap = W.gap * (pos[r + 1] - pos[r] - gaps[i]) + W.dGap * (vel[r + 1] - vel[r])
          force[r] += gap
          force[r + 1] -= gap
        }
      }
      if (wallLeft) force[0] -= W.wall * (pos[0] - home[0]) + W.dBody * vel[0]
      if (wallRight) force[2 * n - 1] -= W.wall * (pos[2 * n - 1] - home[2 * n - 1]) + W.dBody * vel[2 * n - 1]
      for (let j = 0; j < pos.length; j++) {
        if (j >> 1 === opts.pinned) continue
        vel[j] += force[j] * dt
        pos[j] += vel[j] * dt
      }
    }
    snap()
    if (
      opts.ms === undefined &&
      !pulling(frame / fps) &&
      pos.every((p, j) => Math.abs(p - home[j]) < 0.05 && Math.abs(vel[j]) < 2)
    )
      break
  }
  return { ms: ((frames.length - 1) * 1000) / fps, frames, end: { pos, vel } }
}

/** Von `start` (Lage und Breite jetzt) in Ruhe zu `rest`; das letzte Bild ist genau die Ruhelage */
export function rowWave(rest: Span[], start: Span[], opts: WaveOptions = {}) {
  const out = simulate(rest, rest, { pos: edgesOf(start), vel: edgesOf(start).map(() => 0) }, opts)
  settle(out.frames)
  return out
}

/** das letzte Bild genau in die Ruhelage legen (die Rechnung hört knapp davor auf) */
export function settle(frames: WaveFrame[]) {
  const last = frames[frames.length - 1]
  last.x = last.x.map(() => 0)
  last.sx = last.sx.map(() => 1)
}

/** Höhe zur Breite: Wird ein Knopf schmaler, wird er etwas höher, als behielte er sein Volumen */
export const heightFor = (sx: number) => round(1 - 0.7 * (sx - 1))
