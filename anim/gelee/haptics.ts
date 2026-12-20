// Kurzes Vibrieren (nur wo navigator.vibrate existiert: Chrome und Firefox auf Android). In Momozì 2 hängt `enabled` an
// der Einstellung „Vibration“; hier ein Schalter zum Setzen.
let enabled = true
export function setHaptics(on: boolean) {
  enabled = on
}

export type Haptic = 'tap' | 'good' | 'bad'
export const PATTERNS: Record<Haptic, number | number[]> = { tap: 10, good: 18, bad: [20, 60, 20] }

export function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
}

export function haptic(kind: Haptic) {
  if (!enabled || !canVibrate()) return
  try {
    navigator.vibrate(PATTERNS[kind])
  } catch {
    // manche Browser werfen, solange die Seite nicht angetippt wurde
  }
}

/** Ein Stoß, so lang wie er stark ist (0 bis 1): Das Gerät kann nur die Dauer ändern, nicht die Kraft */
export function hapticBump(strength: number) {
  if (!enabled || !canVibrate() || strength < 0.15) return
  try {
    navigator.vibrate(Math.round(6 + 22 * Math.min(1, strength)))
  } catch {
    // wie oben
  }
}
