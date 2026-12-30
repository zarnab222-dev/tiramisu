/**
 * Shared world coordinates, automatic camera, reactive envelopes, theme-aware
 * Camellia / Sakura palettes, and four moving attractors.
 * Y is up. Positive Z faces the viewer.
 */

export type HalationTheme = 'light' | 'dark'

/** Structurally identical to the playback reactive frame interface. */
export interface HalationReactiveFrame {
  levels: readonly [number, number, number, number]
  beats: Float32Array
  pulse: Float32Array
}

export interface HalationPalette {
  name: string
  /** 4 RGB stops in linear-friendly [0..1] range: mulberry -> rose -> sakura -> pollen-gold pearl. */
  colors: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ]
}

export interface HalationView {
  yaw: number
  tilt: number
  zoom: number
  gentle: boolean
  theme: HalationTheme
  colors: Float32Array
  bgColor: Float32Array
}

export interface HalationSceneState extends HalationReactiveFrame {
  balls: Float32Array
  spin: Float32Array
  lens: Float32Array
  basis: Float32Array
  clock: number
  scale: number
  gentle: boolean
  colors: Float32Array
  bgColor: Float32Array
  lightMode: number
  width: number
  height: number
}

const { sin, cos, min, max, sqrt } = Math

export const clamp = (value: number, lo = 0, hi = 1): number => max(lo, min(hi, value))

export const HALATION_PALETTES: Record<HalationTheme, HalationPalette> = {
  // Somber (midnight camellia #140d12): Camellia Halo spectrum
  dark: {
    name: 'Camellia Halo',
    colors: [
      [0.38, 0.06, 0.24], // deep mulberry
      [0.88, 0.22, 0.48], // raspberry rose
      [1.0, 0.62, 0.78], // luminous sakura pink
      [1.0, 0.88, 0.74], // warm pollen-gold pearl
    ],
  },
  // Light (warm blossom paper #fbf4f6): Sakura Watercolor spectrum
  light: {
    name: 'Blossom Silk',
    colors: [
      [0.42, 0.08, 0.26], // plum-mulberry ink
      [0.88, 0.22, 0.48], // raspberry camellia
      [1.0, 0.58, 0.76], // sakura silk
      [1.0, 0.84, 0.64], // warm pollen-gold wash
    ],
  },
}

export const HALATION_BACKGROUNDS: Record<HalationTheme, readonly [number, number, number]> = {
  dark: [0.0784, 0.0510, 0.0706], // #140d12
  light: [0.9843, 0.9569, 0.9647], // #fbf4f6
}

export function flattenPalette(palette: HalationPalette): Float32Array {
  const flat = new Float32Array(12)
  for (let i = 0; i < 4; i += 1) {
    flat[i * 3] = palette.colors[i][0]
    flat[i * 3 + 1] = palette.colors[i][1]
    flat[i * 3 + 2] = palette.colors[i][2]
  }
  return flat
}

export function createView(theme: HalationTheme): HalationView {
  const bg = HALATION_BACKGROUNDS[theme]
  return {
    yaw: 0,
    tilt: 0,
    zoom: 1,
    gentle: true,
    theme,
    colors: flattenPalette(HALATION_PALETTES[theme]),
    bgColor: new Float32Array([bg[0], bg[1], bg[2]]),
  }
}

export function applyThemeToView(view: HalationView, theme: HalationTheme): void {
  view.theme = theme
  const palette = HALATION_PALETTES[theme]
  for (let i = 0; i < 4; i += 1) {
    view.colors[i * 3] = palette.colors[i][0]
    view.colors[i * 3 + 1] = palette.colors[i][1]
    view.colors[i * 3 + 2] = palette.colors[i][2]
  }
  const bg = HALATION_BACKGROUNDS[theme]
  view.bgColor[0] = bg[0]
  view.bgColor[1] = bg[1]
  view.bgColor[2] = bg[2]
}

const normalize = (x: number, y: number, z: number): readonly [number, number, number] => {
  const s = 1 / max(1e-6, sqrt(x * x + y * y + z * z))
  return [x * s, y * s, z * s]
}

const ORB_BASE_ANGLES = [0.46, 2.68, 4.27, 5.7] as const
const ORB_SPEEDS = [0.91, 1.27, 0.84, 1.16] as const
const ORB_RADIAL = [0.72, 0.80, 0.65, 0.58] as const
const ORB_SIZES = [0.221, 0.15, 0.18, 0.139] as const
const ORB_DIRS = [1, -1, 1, -1] as const

export function idleFrame(t: number): HalationReactiveFrame {
  const beats = new Float32Array(16)
  for (let i = 0; i < 4; i += 1) {
    beats[4 * i] = 0.14 + 0.147 * (1 + cos(1.85 * t + 2.56 * i)) ** 2
  }
  const pulse = new Float32Array([0.16, 0.17, 0.05, 0.09])
  return { levels: [0.21, 0.34, 0.22, 0.17], beats, pulse }
}

export function buildScene(
  clock: number,
  frame: HalationReactiveFrame,
  view: HalationView,
  width: number,
  height: number,
): HalationSceneState {
  const { pulse, beats, levels } = frame
  const balls = new Float32Array(16)
  const spin = new Float32Array(16)
  const lens = new Float32Array(16)
  const soft = view.gentle
  const t = clock * 1.26
  const safeHeight = max(1, height)
  const scale = (min(1, width / safeHeight) * 0.010 + 0.306) * view.zoom * (1 + (soft ? 0.012 : 0.034) * pulse[1])
  const tilt = 0.14 * sin(0.36 * t) - 0.07 + view.tilt
  const yaw = 0.24 * t + 0.44 * sin(0.43 * t) + view.yaw

  // Column-major rotation matrix: apply yaw, then pitch.
  const basis = new Float32Array([
    cos(yaw), sin(yaw) * sin(tilt), -sin(yaw) * cos(tilt),
    0, cos(tilt), sin(tilt),
    sin(yaw), -cos(yaw) * sin(tilt), cos(yaw) * cos(tilt),
  ])

  const spread = 1 + 0.10 * sin(0.65 * t) + 0.041 * pulse[1]
  for (let i = 0; i < 4; i += 1) {
    const j = i * 4
    const a = ORB_BASE_ANGLES[i] + t * ORB_SPEEDS[i] + 0.24 * sin(0.8 * t + i * 2.1)
    const r = ORB_RADIAL[i] * spread + 0.17 * cos(1.16 * t + i * 0.87) + beats[j + 2] * 0.072
    const x = r * cos(a) + 0.115 * sin(1.43 * t + 4 * i)
    const y = r * sin(a) * 0.87 + 0.142 * cos(1.35 * t + 2 * i)
    const z = 0.59 * sin(t * (1.19 + 0.083 * i) + i * 2.17 - 0.82) + 0.18 * cos(t * 1.62 + i)
    const radius = ORB_SIZES[i] * (1 + 0.08 * cos(t * 1.7 + i * 2.1) + 0.07 * levels[i] + 0.19 * beats[j])
    balls.set([x, y, z, radius], j)

    const axis = normalize(
      0.8 * cos(t * 0.47 + 1.8 * i),
      0.72 * sin(t * 0.59 + 2.8 * i) + 0.21,
      0.77 * cos(t * 0.23 + 0.72 * i) + 0.26,
    )
    spin.set([axis[0], axis[1], axis[2], ORB_DIRS[i]], j)

    const cx = basis[0] * x + basis[6] * z
    const cy = basis[1] * x + basis[4] * y + basis[7] * z
    const cz = basis[2] * x + basis[5] * y + basis[8] * z
    const proj = scale * 4.8 / max(1.2, 4.8 - cz)
    lens.set([cx * proj, cy * proj, radius * proj, cz], j)
  }

  return {
    levels,
    beats,
    pulse,
    balls,
    spin,
    lens,
    basis,
    clock,
    scale,
    gentle: soft,
    colors: view.colors,
    bgColor: view.bgColor,
    lightMode: view.theme === 'light' ? 1 : 0,
    width,
    height,
  }
}
