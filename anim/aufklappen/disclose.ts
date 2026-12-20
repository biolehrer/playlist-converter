// Aufklappen ohne Sprung (<details>, etwa „Mehr“ in den Optionen, Einheiten im Lehrplan): Der Inhalt unter der
// Zusammenfassung wächst weich auf und schrumpft beim Zuklappen wieder, statt dass alles darunter auf einmal springt.
// `{@attach disclose}` am <details>. Ohne Web Animations oder bei „Bewegung reduzieren“ klappt es wie gewohnt sofort.
// Während des Zuklappens ist `open` noch gesetzt (sonst wäre der Inhalt sofort fort); `data-closing` sagt CSS, dass es
// schon zugeht, etwa damit ein Pfeil gleich zurückdreht: `details[open]:not([data-closing])`.
import { CALM, EXIT_MS, exitEase, still } from './motion'

export function disclose(details: HTMLDetailsElement) {
  const summary = details.querySelector(':scope > summary')
  if (!summary) return
  let anim: Animation | null = null
  /** gerade am Zuklappen (details.open ist dabei noch an) */
  let closing = false

  const onclick = (e: Event) => {
    if (still() || typeof details.animate !== 'function') return
    e.preventDefault()
    anim?.cancel()
    const from = details.offsetHeight
    // Ziel aus dem echten Zustand, nicht aus einem gemerkten: Auch von außen geöffnet (etwa „Alles aufklappen“) klappt
    // der nächste Tipp zu
    const opening = !details.open || closing
    closing = !opening
    details.toggleAttribute('data-closing', closing)
    if (opening) details.open = true
    const to = opening ? details.scrollHeight : (summary as HTMLElement).offsetHeight
    details.style.overflow = 'hidden'
    // Federverlauf als Stützpunkte (Web Animations kennen keine eigene Kurvenfunktion)
    const ease = opening ? CALM.ease : exitEase
    const steps = 20
    anim = details.animate(
      Array.from({ length: steps + 1 }, (_, i) => ({ height: `${from + (to - from) * ease(i / steps)}px`, offset: i / steps })),
      { duration: opening ? CALM.ms : EXIT_MS },
    )
    anim.onfinish = () => {
      if (closing) details.open = false
      closing = false
      details.removeAttribute('data-closing')
      details.style.overflow = ''
      anim = null
    }
    anim.oncancel = () => (details.style.overflow = '')
  }
  summary.addEventListener('click', onclick)
  return () => summary.removeEventListener('click', onclick)
}
