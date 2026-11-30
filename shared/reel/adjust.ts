/**
 * Picture correction for a whole film: a hall filmed too dark, too bright or
 * too grey. Every slider runs -1…1 (sharpness 0…1), 0 = as filmed, and means
 * the same in both tools: the clip editor (on top of each shot's look) and the
 * YouTube edit (the match and the outro background; never the drawn intro).
 *
 * `adjustFilter` is what ffmpeg runs; `adjustCss` is the preview, close but not
 * exact (CSS has no gamma, vibrance or sharpening).
 */
export interface Adjust {
  /**
   * Luminosity, as a layer over the picture: down mixes in black (up to 40 %),
   * up mixes in white. Kept as `exposure` so saved looks still read.
   */
  exposure: number
  contrast: number
  /** Midtones (gamma): lifts or sinks the middle, leaves black and white. */
  midtones: number
  saturation: number
  /** Saturation that spares what is already colourful (skin, the club's red). */
  vibrance: number
  /** + warmer (orange), − cooler (blue). */
  warmth: number
  /** 0…1. */
  sharpness: number
}

export const ADJUST_KEYS = ['exposure', 'contrast', 'midtones', 'saturation', 'vibrance', 'warmth', 'sharpness'] as const

export const NO_ADJUST: Adjust = { exposure: 0, contrast: 0, midtones: 0, saturation: 0, vibrance: 0, warmth: 0, sharpness: 0 }

const r = (x: number) => String(Math.round(x * 1000) / 1000)

/** The strongest black or white layer the luminosity slider lays over the picture. */
const LIGHT_MAX = 0.4

/** Anything (an old project, a request body) → a complete, clamped Adjust. */
export function readAdjust(raw: unknown): Adjust {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Adjust, unknown>>
  const out = { ...NO_ADJUST }
  for (const k of ADJUST_KEYS) {
    const n = Number(a[k])
    if (Number.isFinite(n)) out[k] = Math.min(1, Math.max(k === 'sharpness' ? 0 : -1, n))
  }
  return out
}

export const isNeutral = (a: Adjust) => ADJUST_KEYS.every(k => Math.abs(a[k]) < 0.005)

/** The ffmpeg chain, '' when nothing is moved. */
export function adjustFilter(raw: Adjust | null | undefined): string {
  const a = readAdjust(raw)
  if (isNeutral(a)) return ''
  const steps: string[] = []
  const eq = [
    a.contrast && `contrast=${r(1 + a.contrast * 0.5)}`,
    a.midtones && `gamma=${r(2 ** a.midtones)}`,
    a.saturation && `saturation=${r(1 + a.saturation)}`,
  ].filter(Boolean)
  if (eq.length) steps.push(`eq=${eq.join(':')}`)
  if (a.exposure) {
    // Over black: every value pulled toward black by k. Over white: toward white.
    const k = r(1 - Math.abs(a.exposure) * LIGHT_MAX)
    const toward = a.exposure > 0 ? 'maxval' : 'minval'
    const mid = '(minval+maxval)/2'
    steps.push(`lutyuv=y=${toward}+(val-${toward})*${k}:u=${mid}+(val-${mid})*${k}:v=${mid}+(val-${mid})*${k}`)
  }
  if (a.vibrance) steps.push(`vibrance=intensity=${r(a.vibrance)}`)
  if (a.warmth) steps.push(`colortemperature=temperature=${Math.round(6500 - a.warmth * 1500)}`)
  if (a.sharpness) steps.push(`unsharp=5:5:${r(a.sharpness * 1.5)}`)
  return steps.join(',')
}

/** The preview as a CSS filter, '' when nothing is moved. */
export function adjustCss(raw: Adjust | null | undefined): string {
  const a = readAdjust(raw)
  if (isNeutral(a)) return ''
  const light = Math.abs(a.exposure) * LIGHT_MAX
  const parts = [
    // A white layer flattens toward white: less contrast, then lifted.
    ...(a.exposure > 0 ? [`contrast(${r(1 - light)})`, `brightness(${r(1 + light)})`] : []),
    `brightness(${r((a.exposure < 0 ? 1 - light : 1) * (1 + a.midtones * 0.2))})`,
    `contrast(${r(1 + a.contrast * 0.5)})`,
    `saturate(${r(Math.max(0, (1 + a.saturation) * (1 + a.vibrance * 0.35)))})`,
  ]
  if (a.warmth > 0) parts.push(`sepia(${r(a.warmth * 0.3)})`)
  if (a.warmth < 0) parts.push(`hue-rotate(${r(-a.warmth * 12)}deg)`, `saturate(${r(1 - a.warmth * 0.1)})`)
  return parts.join(' ')
}
