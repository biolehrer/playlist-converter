// Federschritt (wie in randtropfen/src/lib/drop.ts), für das Nachziehen der Seiten in tab-pager.ts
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
