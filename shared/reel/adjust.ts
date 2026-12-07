/**
 * Picture correction for a whole film: a hall filmed too dark, too bright or
 * too grey. Every slider runs -1…1 (sharpness 0…1), 0 = as filmed, and means
 * the same in both tools: the clip editor (on top of each shot's look) and the
 * YouTube edit (the match and the outro background; never the drawn intro).
 *
 * One function, `gradePixel`, says what every slider does to a pixel. It is
 * sampled into a 3D LUT that the render applies with ffmpeg's lut3d and the
 * YouTube tool's preview applies on the GPU, so the preview IS the render (only
 * sharpening, done at each one's own resolution, is close rather than exact).
 * `adjustCss` remains for the clip editor's preview, an approximation.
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
  /** The bright parts only: + brighter, − recovers a blown-out hall. */
  highlights: number
  /** The dark parts only: + opens them up. */
  shadows: number
  /** The black point: + lifts it (faded), − crushes it (deeper blacks). */
  blacks: number
  saturation: number
  /** Saturation that spares what is already colourful (skin, the club's red). */
  vibrance: number
  /** + warmer (orange), − cooler (blue). */
  warmth: number
  /** + magenta, − green: the cast of a hall's lights. */
  tint: number
  /** Turns every colour around the wheel, up to ±30°. */
  hue: number
  /** 0…1. */
  sharpness: number
}

export const ADJUST_GROUPS = [
  { id: 'light', keys: ['exposure', 'contrast', 'midtones', 'highlights', 'shadows', 'blacks'] },
  { id: 'colour', keys: ['saturation', 'vibrance', 'warmth', 'tint', 'hue'] },
  { id: 'detail', keys: ['sharpness'] },
] as const

export const ADJUST_KEYS = ADJUST_GROUPS.flatMap(g => g.keys) as (keyof Adjust)[]

export const NO_ADJUST: Adjust = { exposure: 0, contrast: 0, midtones: 0, highlights: 0, shadows: 0, blacks: 0, saturation: 0, vibrance: 0, warmth: 0, tint: 0, hue: 0, sharpness: 0 }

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
/** Anything but sharpness moved: the colour LUT has work to do. */
export const hasColour = (a: Adjust) => ADJUST_KEYS.some(k => k !== 'sharpness' && Math.abs(a[k]) >= 0.005)

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
/** BT.709 luma, the weights the video is encoded with. */
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * One pixel, in display (gamma-encoded) RGB 0…1, through every slider. The
 * order is a colourist's: white balance, light, tone, then colour.
 */
export function gradePixel(a: Adjust, rgb: [number, number, number]): [number, number, number] {
  let [R, G, B] = rgb

  // White balance: channel gains, normalised so mid grey keeps its brightness.
  if (a.warmth || a.tint) {
    const gr = 1 + a.warmth * 0.12
    const gb = 1 - a.warmth * 0.12
    const gg = 1 - a.tint * 0.08
    const norm = 1 / luma(gr, gg, gb)
    R *= gr * norm
    G *= gg * norm
    B *= gb * norm
  }

  // Luminosity: a black or white layer over the picture.
  if (a.exposure) {
    const k = 1 - Math.abs(a.exposure) * LIGHT_MAX
    const to = a.exposure > 0 ? 1 : 0
    R = to + (R - to) * k
    G = to + (G - to) * k
    B = to + (B - to) * k
  }

  // Contrast around mid grey.
  if (a.contrast) {
    const c = 1 + a.contrast * 0.5
    R = (R - 0.5) * c + 0.5
    G = (G - 0.5) * c + 0.5
    B = (B - 0.5) * c + 0.5
  }

  // Tone: shadows, highlights and the black point move the luma by masks that
  // peak at a third and two thirds; the same shift on every channel keeps the hue.
  if (a.shadows || a.highlights || a.blacks) {
    const L = clamp01(luma(R, G, B))
    const shadowMask = 6.75 * L * (1 - L) ** 2
    const highMask = 6.75 * L ** 2 * (1 - L)
    const blackMask = (1 - L) ** 4
    const d = 0.25 * a.shadows * shadowMask + 0.25 * a.highlights * highMask + 0.12 * a.blacks * blackMask
    R += d
    G += d
    B += d
  }

  // Midtones: gamma, black and white stay put.
  if (a.midtones) {
    const p = 2 ** -a.midtones
    R = clamp01(R) ** p
    G = clamp01(G) ** p
    B = clamp01(B) ** p
  }

  // Colour: hue turn, then saturation and vibrance around the pixel's own luma.
  if (a.hue) {
    // The CSS / SVG hue-rotate matrix (luma-preserving).
    const t = (a.hue * 30 * Math.PI) / 180
    const c = Math.cos(t)
    const s = Math.sin(t)
    const m = [
      0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
      0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
      0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072,
    ]
    ;[R, G, B] = [
      m[0]! * R + m[1]! * G + m[2]! * B,
      m[3]! * R + m[4]! * G + m[5]! * B,
      m[6]! * R + m[7]! * G + m[8]! * B,
    ]
  }
  if (a.saturation || a.vibrance) {
    const L = luma(R, G, B)
    const chroma = clamp01(Math.max(R, G, B) - Math.min(R, G, B))
    // Vibrance pushes the dull colours hardest and leaves the vivid ones.
    const s = Math.max(0, (1 + a.saturation) * (1 + a.vibrance * (1 - chroma) ** 2))
    R = L + (R - L) * s
    G = L + (G - L) * s
    B = L + (B - L) * s
  }

  return [clamp01(R), clamp01(G), clamp01(B)]
}

/** LUT edge: 33 points per axis, the size colour tools exchange. */
export const LUT_SIZE = 33

/** The LUT as RGB floats, red varying fastest (the .cube and WebGL 3D texture order). */
export function lutData(raw: Adjust, size = LUT_SIZE): Float32Array {
  const a = readAdjust(raw)
  const out = new Float32Array(size ** 3 * 3)
  let i = 0
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const px = gradePixel(a, [r / (size - 1), g / (size - 1), b / (size - 1)])
        out[i++] = px[0]
        out[i++] = px[1]
        out[i++] = px[2]
      }
    }
  }
  return out
}

/** The LUT as a .cube file, for ffmpeg's lut3d. */
export function cubeFile(raw: Adjust, size = LUT_SIZE): string {
  const data = lutData(raw, size)
  const lines = [`LUT_3D_SIZE ${size}`]
  for (let i = 0; i < data.length; i += 3) lines.push(`${data[i]!.toFixed(6)} ${data[i + 1]!.toFixed(6)} ${data[i + 2]!.toFixed(6)}`)
  return `${lines.join('\n')}\n`
}

/** A file name for a look's LUT: the same look, the same file. */
export function lutName(raw: Adjust): string {
  const a = readAdjust(raw)
  const key = ADJUST_KEYS.filter(k => k !== 'sharpness').map(k => Math.round(a[k] * 100)).join('_')
  return `look_${key.replace(/-/g, 'm')}.cube`
}

/**
 * The ffmpeg chain, '' when nothing is moved. `lut` is the path of this look's
 * .cube (cubeFile), written by the server before the render. The picture goes
 * to RGB and back with BT.709 spelled out: ffmpeg's default is BT.601, the
 * browser's is the video's own, and that difference alone shifts every colour.
 */
export function adjustFilter(raw: Adjust | null | undefined, lut = ''): string {
  const a = readAdjust(raw)
  if (isNeutral(a)) return ''
  const steps: string[] = []
  if (a.sharpness) steps.push(`unsharp=5:5:${r(a.sharpness * 1.5)}`)
  if (hasColour(a)) {
    const file = lut.replace(/'/g, '')
    steps.push(
      'scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=gbrp16le',
      `lut3d=file='${file}':interp=trilinear`,
      'scale=in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p',
    )
  }
  return steps.join(',')
}

/** The clip editor's preview as a CSS filter, '' when nothing is moved. Close, not exact. */
export function adjustCss(raw: Adjust | null | undefined): string {
  const a = readAdjust(raw)
  if (isNeutral(a)) return ''
  const light = Math.abs(a.exposure) * LIGHT_MAX
  const parts = [
    // A white layer flattens toward white: less contrast, then lifted.
    ...(a.exposure > 0 ? [`contrast(${r(1 - light)})`, `brightness(${r(1 + light)})`] : []),
    `brightness(${r((a.exposure < 0 ? 1 - light : 1) * (1 + a.midtones * 0.2 + a.shadows * 0.08 + a.highlights * 0.08))})`,
    `contrast(${r((1 + a.contrast * 0.5) * (1 - a.blacks * 0.08))})`,
    `saturate(${r(Math.max(0, (1 + a.saturation) * (1 + a.vibrance * 0.35)))})`,
  ]
  if (a.hue) parts.push(`hue-rotate(${r(a.hue * 30)}deg)`)
  if (a.warmth > 0) parts.push(`sepia(${r(a.warmth * 0.3)})`)
  if (a.warmth < 0) parts.push(`hue-rotate(${r(-a.warmth * 12)}deg)`, `saturate(${r(1 - a.warmth * 0.1)})`)
  return parts.join(' ')
}

/** The ready-made looks offered beside the admin's own (look_presets). */
export const LOOK_PRESETS: { id: string, name: string, adjust: Partial<Adjust> }[] = [
  { id: 'bright-hall', name: 'Hall too bright', adjust: { exposure: -0.25, highlights: -0.6, contrast: 0.1, vibrance: 0.1 } },
  { id: 'dark-hall', name: 'Hall too dark', adjust: { exposure: 0.2, shadows: 0.45, midtones: 0.2, blacks: -0.1 } },
  { id: 'punchy', name: 'Punchy', adjust: { contrast: 0.25, saturation: 0.15, vibrance: 0.3, blacks: -0.15, sharpness: 0.3 } },
  { id: 'clean', name: 'Clean', adjust: { midtones: 0.1, highlights: -0.15, vibrance: 0.2, sharpness: 0.25 } },
  { id: 'cinema', name: 'Cinematic', adjust: { contrast: 0.2, highlights: -0.3, blacks: -0.3, saturation: -0.15, warmth: 0.12 } },
  { id: 'warm-wood', name: 'Warm wood', adjust: { warmth: 0.35, vibrance: 0.15, contrast: 0.1 } },
  { id: 'led-fix', name: 'Cold LEDs', adjust: { warmth: 0.25, tint: 0.15, vibrance: 0.1 } },
  { id: 'green-fix', name: 'Green cast', adjust: { tint: 0.35, warmth: 0.05 } },
  { id: 'faded', name: 'Faded', adjust: { blacks: 0.4, contrast: -0.15, saturation: -0.2, warmth: 0.08 } },
  { id: 'mono', name: 'Black & white', adjust: { saturation: -1, contrast: 0.25, blacks: -0.2 } },
]

/** Same look, slider for slider (to two decimals). */
export const sameAdjust = (a: Adjust, b: Adjust) => ADJUST_KEYS.every(k => Math.abs(a[k] - b[k]) < 0.005)
