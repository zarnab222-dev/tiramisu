import { useEffect, useRef } from 'react'

export interface AmbientCanvasProps {
  className?: string
  variant?: 'search' | 'reader'
  samplePulse?: () => number
}

interface Palette {
  isDark: boolean
  ink: string
  inkSoft: string
  accent: string
  gold: string
  petals: readonly [string, string, string, string]
}

interface Vec2 {
  x: number
  y: number
}

interface CubicBranch {
  p0: Vec2
  p1: Vec2
  p2: Vec2
  p3: Vec2
  startWidth: number
  endWidth: number
}

interface BlossomNode {
  x: number
  y: number
  radius: number
  rotation: number
  layer: 'back' | 'front'
  doublePetal: boolean
  seed: number
  stemOrigin: Vec2
}

interface BudNode {
  x: number
  y: number
  angle: number
  size: number
  stemOrigin: Vec2
  seed: number
}

interface FallingPetal {
  x: number
  y: number
  vx: number
  vy: number
  rotation: number
  rotationSpeed: number
  tumble: number
  tumbleSpeed: number
  size: number
  depth: number
  age: number
  lifetime: number
  tone: number
  swayPhase: number
  swayFreq: number
  isStill?: boolean
}

const MAX_PETALS = 34
const EMISSION_INTERVAL_MS = 95
const EXCLUSION_SELECTORS =
  '.cluster-nav, .wordmark, .theme-toggle, .search-form, .result-shelf__heading, .result-card, .lookup-message, .reader-tools, .lyric-reader__identity, .lyric-reader__lines, .reader-comments__header, .reader-comments__state, .reader-comments__item, .companion-dock'

const LIGHT_FALLBACK: Palette = {
  isDark: false,
  ink: '#21141a',
  inkSoft: '#59414c',
  accent: '#a62c5b',
  gold: '#845718',
  petals: ['#f5b8cd', '#e78dab', '#d66891', '#f2cfd9'],
}

const DARK_FALLBACK: Palette = {
  isDark: true,
  ink: '#faf0f3',
  inkSoft: '#d5bbc6',
  accent: '#f498b9',
  gold: '#f2cd8c',
  petals: ['#f5aac4', '#e37ba2', '#c95884', '#f2d2be'],
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readPalette(): Palette {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
  const fallback = isDark ? DARK_FALLBACK : LIGHT_FALLBACK
  const styles = getComputedStyle(document.documentElement)
  const read = (name: string, fb: string) => styles.getPropertyValue(name).trim() || fb
  return {
    isDark,
    ink: read('--ink', fallback.ink),
    inkSoft: read('--ink-soft', fallback.inkSoft),
    accent: read('--accent', fallback.accent),
    gold: read('--gold', fallback.gold),
    petals: [
      read('--petal-1', fallback.petals[0]),
      read('--petal-2', fallback.petals[1]),
      read('--petal-3', fallback.petals[2]),
      read('--petal-4', fallback.petals[3]),
    ],
  }
}

function cubicPoint(b: CubicBranch, t: number): Vec2 {
  const mt = 1 - t
  const mt2 = mt * mt
  const t2 = t * t
  return {
    x: mt2 * mt * b.p0.x + 3 * mt2 * t * b.p1.x + 3 * mt * t2 * b.p2.x + t2 * t * b.p3.x,
    y: mt2 * mt * b.p0.y + 3 * mt2 * t * b.p1.y + 3 * mt * t2 * b.p2.y + t2 * t * b.p3.y,
  }
}

function cubicTangent(b: CubicBranch, t: number): Vec2 {
  const mt = 1 - t
  return {
    x: 3 * mt * mt * (b.p1.x - b.p0.x) + 6 * mt * t * (b.p2.x - b.p1.x) + 3 * t * t * (b.p3.x - b.p2.x),
    y: 3 * mt * mt * (b.p1.y - b.p0.y) + 6 * mt * t * (b.p2.y - b.p1.y) + 3 * t * t * (b.p3.y - b.p2.y),
  }
}

function hexToRgba(color: string, alpha: number): string {
  const trimmed = color.trim()
  if (trimmed.startsWith('#')) {
    const raw = trimmed.slice(1)
    const hex = raw.length === 3
      ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`
      : raw
    if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`
      }
    }
  }
  return color
}

function createStillPetals(width: number, height: number): FallingPetal[] {
  return [
    {
      x: width * 0.84,
      y: height * 0.36,
      vx: 0,
      vy: 0,
      rotation: -0.52,
      rotationSpeed: 0,
      tumble: 0.45,
      tumbleSpeed: 0,
      size: 16,
      depth: 1.0,
      age: 0,
      lifetime: 30,
      tone: 0,
      swayPhase: 0,
      swayFreq: 1,
      isStill: true,
    },
    {
      x: width * 0.72,
      y: height * 0.48,
      vx: 0,
      vy: 0,
      rotation: 0.68,
      rotationSpeed: 0,
      tumble: 1.05,
      tumbleSpeed: 0,
      size: 12,
      depth: 0.78,
      age: 0,
      lifetime: 30,
      tone: 1,
      swayPhase: 1.2,
      swayFreq: 1,
      isStill: true,
    },
    {
      x: width * 0.90,
      y: height * 0.56,
      vx: 0,
      vy: 0,
      rotation: -1.15,
      rotationSpeed: 0,
      tumble: 0.25,
      tumbleSpeed: 0,
      size: 19,
      depth: 1.1,
      age: 0,
      lifetime: 30,
      tone: 3,
      swayPhase: 2.3,
      swayFreq: 1,
      isStill: true,
    },
  ]
}

function buildCanopy(width: number, height: number, navBottom: number) {
  const compact = width <= 720
  const top = Math.max(0, navBottom * 0.45)
  const scale = compact ? clamp(width / 520, 0.58, 0.88) : clamp(width / 1280, 0.82, 1.18)

  // Main sweeping sumi-e sakura branch entering gracefully from the upper-right edge.
  const main: CubicBranch = {
    p0: { x: width + 24, y: top + (compact ? 18 : 26) },
    p1: { x: width * (compact ? 0.86 : 0.88), y: top + (compact ? 96 : 138) },
    p2: { x: width * (compact ? 0.68 : 0.73), y: top + (compact ? 82 : 112) },
    p3: { x: width * (compact ? 0.48 : 0.58), y: top + (compact ? 185 : 228) },
    startWidth: compact ? 8.5 : 13.5,
    endWidth: compact ? 1.5 : 2.1,
  }

  const branchAStart = cubicPoint(main, 0.28)
  const twigUpper: CubicBranch = {
    p0: branchAStart,
    p1: { x: branchAStart.x - 42 * scale, y: branchAStart.y - 38 * scale },
    p2: { x: branchAStart.x - 98 * scale, y: branchAStart.y - 54 * scale },
    p3: { x: branchAStart.x - 165 * scale, y: branchAStart.y - 36 * scale },
    startWidth: compact ? 3.8 : 5.4,
    endWidth: 1.0,
  }

  const branchBStart = cubicPoint(main, 0.50)
  const twigLower: CubicBranch = {
    p0: branchBStart,
    p1: { x: branchBStart.x - 28 * scale, y: branchBStart.y + 42 * scale },
    p2: { x: branchBStart.x - 18 * scale, y: branchBStart.y + 92 * scale },
    p3: { x: branchBStart.x - 74 * scale, y: branchBStart.y + 132 * scale },
    startWidth: compact ? 3.0 : 4.2,
    endWidth: 0.9,
  }

  const branchCStart = cubicPoint(main, 0.74)
  const twigTip: CubicBranch = {
    p0: branchCStart,
    p1: { x: branchCStart.x - 36 * scale, y: branchCStart.y - 24 * scale },
    p2: { x: branchCStart.x - 78 * scale, y: branchCStart.y - 12 * scale },
    p3: { x: branchCStart.x - 110 * scale, y: branchCStart.y + 22 * scale },
    startWidth: compact ? 2.1 : 2.8,
    endWidth: 0.8,
  }

  const mainPt = (t: number) => cubicPoint(main, t)
  const upperPt = (t: number) => cubicPoint(twigUpper, t)
  const lowerPt = (t: number) => cubicPoint(twigLower, t)
  const tipPt = (t: number) => cubicPoint(twigTip, t)

  const baseR = compact ? 34 * scale : 52 * scale
  const blossoms: BlossomNode[] = [
    // Background cupped blossoms for soft botanical depth
    {
      x: mainPt(0.18).x - 24 * scale,
      y: mainPt(0.18).y + 28 * scale,
      radius: baseR * 0.72,
      rotation: 0.5,
      layer: 'back',
      doublePetal: false,
      seed: 1,
      stemOrigin: mainPt(0.18),
    },
    {
      x: upperPt(0.62).x - 18 * scale,
      y: upperPt(0.62).y - 16 * scale,
      radius: baseR * 0.68,
      rotation: -0.7,
      layer: 'back',
      doublePetal: false,
      seed: 2,
      stemOrigin: upperPt(0.62),
    },
    {
      x: lowerPt(0.55).x + 28 * scale,
      y: lowerPt(0.55).y + 18 * scale,
      radius: baseR * 0.78,
      rotation: 1.1,
      layer: 'back',
      doublePetal: false,
      seed: 3,
      stemOrigin: lowerPt(0.55),
    },
    // Foreground hero sakura & camellia blossoms
    {
      x: mainPt(0.36).x + 12 * scale,
      y: mainPt(0.36).y + 22 * scale,
      radius: baseR * 1.16,
      rotation: 0.22,
      layer: 'front',
      doublePetal: true,
      seed: 4,
      stemOrigin: mainPt(0.36),
    },
    {
      x: mainPt(0.64).x - 8 * scale,
      y: mainPt(0.64).y - 26 * scale,
      radius: baseR * 0.94,
      rotation: -0.38,
      layer: 'front',
      doublePetal: false,
      seed: 5,
      stemOrigin: mainPt(0.64),
    },
    {
      x: upperPt(0.86).x - 12 * scale,
      y: upperPt(0.86).y + 14 * scale,
      radius: baseR * 0.84,
      rotation: 0.88,
      layer: 'front',
      doublePetal: false,
      seed: 6,
      stemOrigin: upperPt(0.86),
    },
    {
      x: lowerPt(0.82).x - 10 * scale,
      y: lowerPt(0.82).y + 16 * scale,
      radius: baseR * 0.88,
      rotation: -0.95,
      layer: 'front',
      doublePetal: true,
      seed: 7,
      stemOrigin: lowerPt(0.82),
    },
    {
      x: mainPt(0.95).x - 6 * scale,
      y: mainPt(0.95).y + 10 * scale,
      radius: baseR * 0.66,
      rotation: 0.34,
      layer: 'front',
      doublePetal: false,
      seed: 8,
      stemOrigin: mainPt(0.95),
    },
  ]

  // Keep buds strictly inside the upper-right negative space
  const buds: BudNode[] = [
    {
      x: upperPt(1).x - 16 * scale,
      y: upperPt(1).y - 4 * scale,
      angle: -2.4,
      size: 11 * scale,
      stemOrigin: upperPt(1),
      seed: 1,
    },
    {
      x: tipPt(0.92).x - 10 * scale,
      y: tipPt(0.92).y + 14 * scale,
      angle: 2.2,
      size: 10 * scale,
      stemOrigin: tipPt(0.92),
      seed: 2,
    },
    {
      x: mainPt(0.84).x + 14 * scale,
      y: mainPt(0.84).y - 22 * scale,
      angle: -0.9,
      size: 9.5 * scale,
      stemOrigin: mainPt(0.84),
      seed: 3,
    },
    {
      x: lowerPt(0.98).x - 16 * scale,
      y: lowerPt(0.98).y + 10 * scale,
      angle: 2.6,
      size: 9 * scale,
      stemOrigin: lowerPt(0.98),
      seed: 4,
    },
  ]

  // Avoid pushing blossoms past viewport bottom on very short viewports
  const maxAllowedY = Math.max(220, height * 0.72)
  const clampPoint = (p: Vec2) => {
    if (p.y > maxAllowedY) p.y = maxAllowedY
  }
  blossoms.forEach(clampPoint)
  buds.forEach(clampPoint)

  return {
    branches: [main, twigUpper, twigLower, twigTip],
    blossoms,
    buds,
    scale,
  }
}

function drawTaperedBranch(
  ctx: CanvasRenderingContext2D,
  branch: CubicBranch,
  palette: Palette,
): void {
  const steps = 26
  const leftSide: Vec2[] = []
  const rightSide: Vec2[] = []

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const pt = cubicPoint(branch, t)
    const tan = cubicTangent(branch, t)
    const len = Math.max(0.001, Math.hypot(tan.x, tan.y))
    const nx = -tan.y / len
    const ny = tan.x / len
    // Subtle organic bark swell (sumi-e knot rhythm)
    const swell = 1 + 0.14 * Math.sin(t * Math.PI * 5.2) + 0.06 * Math.sin(t * Math.PI * 11)
    const halfW = (branch.startWidth * (1 - t) + branch.endWidth * t) * 0.5 * swell
    leftSide.push({ x: pt.x + nx * halfW, y: pt.y + ny * halfW })
    rightSide.push({ x: pt.x - nx * halfW, y: pt.y - ny * halfW })
  }

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(leftSide[0].x, leftSide[0].y)
  for (let i = 1; i < leftSide.length; i += 1) {
    ctx.lineTo(leftSide[i].x, leftSide[i].y)
  }
  for (let i = rightSide.length - 1; i >= 0; i -= 1) {
    ctx.lineTo(rightSide[i].x, rightSide[i].y)
  }
  ctx.closePath()

  ctx.fillStyle = palette.isDark
    ? hexToRgba(palette.inkSoft, 0.34)
    : hexToRgba(palette.ink, 0.42)
  ctx.fill()

  // Delicate sakura bark lenticel dashes
  ctx.strokeStyle = palette.isDark
    ? hexToRgba(palette.gold, 0.16)
    : hexToRgba(palette.inkSoft, 0.24)
  ctx.lineWidth = 0.7
  ctx.lineCap = 'round'
  for (let i = 3; i < steps - 2; i += 5) {
    const t = i / steps
    const pt = cubicPoint(branch, t)
    const tan = cubicTangent(branch, t)
    const len = Math.max(0.001, Math.hypot(tan.x, tan.y))
    const nx = -tan.y / len
    const ny = tan.x / len
    const w = (branch.startWidth * (1 - t) + branch.endWidth * t) * 0.36
    ctx.beginPath()
    ctx.moveTo(pt.x - nx * w * 0.5, pt.y - ny * w * 0.5)
    ctx.lineTo(pt.x + nx * w * 0.5, pt.y + ny * w * 0.5)
    ctx.stroke()
  }
  ctx.restore()
}

function drawNotchedPetalPath(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(-r * 0.36, -r * 0.28, -r * 0.48, -r * 0.78, -r * 0.14, -r * 0.99)
  ctx.quadraticCurveTo(-r * 0.04, -r * 0.93, 0, -r * 0.87)
  ctx.quadraticCurveTo(r * 0.04, -r * 0.93, r * 0.14, -r * 0.99)
  ctx.bezierCurveTo(r * 0.48, -r * 0.78, r * 0.36, -r * 0.28, 0, 0)
  ctx.closePath()
}

function drawBlossom(
  ctx: CanvasRenderingContext2D,
  node: BlossomNode,
  palette: Palette,
  opacity: number,
  pulse: number,
  sway: number,
): void {
  if (opacity <= 0.01) return
  const r = node.radius * (1 + pulse * 0.045)
  const petalTone = palette.petals[node.seed % palette.petals.length]
  const outerTone = palette.petals[(node.seed + 3) % palette.petals.length]
  const baseAlpha = node.layer === 'back'
    ? (palette.isDark ? 0.24 : 0.28)
    : (palette.isDark ? 0.42 : 0.52)

  ctx.save()
  ctx.globalAlpha = clamp(opacity, 0, 1)

  // Slender curved pedicel stem
  ctx.strokeStyle = palette.isDark
    ? hexToRgba(palette.inkSoft, 0.32)
    : hexToRgba(palette.inkSoft, 0.4)
  ctx.lineWidth = 0.85
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(node.stemOrigin.x, node.stemOrigin.y)
  ctx.quadraticCurveTo(
    (node.stemOrigin.x + node.x) * 0.5 + 4,
    (node.stemOrigin.y + node.y) * 0.5 - 3,
    node.x,
    node.y,
  )
  ctx.stroke()

  ctx.translate(node.x, node.y)
  ctx.rotate(node.rotation + sway * 0.035)

  // Soft outer blush halo on active pulse or hero blooms
  if (node.layer === 'front') {
    const haloGrad = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.12)
    haloGrad.addColorStop(0, hexToRgba(palette.accent, (palette.isDark ? 0.16 : 0.11) + pulse * 0.08))
    haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = haloGrad
    ctx.beginPath()
    ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2)
    ctx.fill()
  }

  // Primary 5-petal ring with radial watercolor wash and fine hairline ribs
  const drawRing = (ringRadius: number, offsetAngle: number, ringAlpha: number) => {
    for (let i = 0; i < 5; i += 1) {
      ctx.save()
      const angle = (Math.PI * 2 * i) / 5 + offsetAngle + Math.sin(node.seed * 1.7 + i * 2.1) * 0.055
      ctx.rotate(angle)
      ctx.scale(1, 0.92 + 0.08 * Math.cos(node.seed + i * 1.9))

      const grad = ctx.createRadialGradient(0, -ringRadius * 0.12, ringRadius * 0.04, 0, -ringRadius * 0.55, ringRadius * 0.95)
      grad.addColorStop(0, hexToRgba(palette.accent, ringAlpha * (palette.isDark ? 0.72 : 0.56)))
      grad.addColorStop(0.38, hexToRgba(petalTone, ringAlpha * 0.9))
      grad.addColorStop(0.86, hexToRgba(outerTone, ringAlpha * 0.42))
      grad.addColorStop(1, hexToRgba(outerTone, ringAlpha * 0.18))

      drawNotchedPetalPath(ctx, ringRadius)
      ctx.fillStyle = grad
      ctx.fill()

      ctx.strokeStyle = hexToRgba(palette.accent, ringAlpha * (palette.isDark ? 0.34 : 0.28))
      ctx.lineWidth = 0.55
      ctx.stroke()

      // Delicate central & lateral petal veins
      ctx.strokeStyle = hexToRgba(palette.accent, ringAlpha * 0.22)
      ctx.lineWidth = 0.45
      ctx.beginPath()
      ctx.moveTo(0, -ringRadius * 0.08)
      ctx.quadraticCurveTo(-ringRadius * 0.02, -ringRadius * 0.46, 0, -ringRadius * 0.74)
      ctx.moveTo(0, -ringRadius * 0.12)
      ctx.quadraticCurveTo(-ringRadius * 0.15, -ringRadius * 0.42, -ringRadius * 0.18, -ringRadius * 0.66)
      ctx.moveTo(0, -ringRadius * 0.12)
      ctx.quadraticCurveTo(ringRadius * 0.15, -ringRadius * 0.42, ringRadius * 0.18, -ringRadius * 0.66)
      ctx.stroke()

      ctx.restore()
    }
  }

  drawRing(r, 0, baseAlpha)
  if (node.doublePetal) {
    drawRing(r * 0.66, Math.PI / 5 + 0.08, baseAlpha * 0.88)
  }

  // Warm golden stamen filaments & tiny pollen anther dots
  const stamenCount = node.layer === 'front' ? 9 : 5
  for (let i = 0; i < stamenCount; i += 1) {
    const angle = (Math.PI * 2 * i) / stamenCount + node.seed * 0.45
    const length = r * (0.24 + 0.12 * ((i % 3) / 2))
    const ctrlAngle = angle + (i % 2 === 0 ? 0.14 : -0.14)
    const ex = Math.cos(angle) * length
    const ey = Math.sin(angle) * length

    ctx.strokeStyle = hexToRgba(palette.gold, palette.isDark ? 0.65 : 0.48)
    ctx.lineWidth = 0.6
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.quadraticCurveTo(
      Math.cos(ctrlAngle) * length * 0.56,
      Math.sin(ctrlAngle) * length * 0.56,
      ex,
      ey,
    )
    ctx.stroke()

    ctx.fillStyle = hexToRgba(palette.gold, palette.isDark ? 0.86 : 0.68)
    ctx.beginPath()
    ctx.arc(ex, ey, Math.max(1.0, r * 0.028), 0, Math.PI * 2)
    ctx.fill()
  }

  // Soft blush pistil core
  ctx.fillStyle = hexToRgba(palette.accent, palette.isDark ? 0.48 : 0.36)
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.085, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}

function drawBud(
  ctx: CanvasRenderingContext2D,
  bud: BudNode,
  palette: Palette,
  opacity: number,
  sway: number,
): void {
  if (opacity <= 0.01) return
  ctx.save()
  ctx.globalAlpha = clamp(opacity, 0, 1)

  ctx.strokeStyle = hexToRgba(palette.inkSoft, palette.isDark ? 0.36 : 0.44)
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.moveTo(bud.stemOrigin.x, bud.stemOrigin.y)
  ctx.lineTo(bud.x, bud.y)
  ctx.stroke()

  ctx.translate(bud.x, bud.y)
  ctx.rotate(bud.angle + sway * 0.04)

  const s = bud.size
  // Unopened blush rosebud teardrop
  const budGrad = ctx.createRadialGradient(0, -s * 0.25, s * 0.1, 0, -s * 0.6, s)
  budGrad.addColorStop(0, hexToRgba(palette.accent, palette.isDark ? 0.68 : 0.56))
  budGrad.addColorStop(1, hexToRgba(palette.petals[bud.seed % palette.petals.length], 0.42))
  ctx.fillStyle = budGrad
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(-s * 0.58, -s * 0.34, -s * 0.46, -s * 1.15, 0, -s * 1.38)
  ctx.bezierCurveTo(s * 0.46, -s * 1.15, s * 0.58, -s * 0.34, 0, 0)
  ctx.closePath()
  ctx.fill()

  // Delicate dark calyx cup
  ctx.fillStyle = hexToRgba(palette.inkSoft, palette.isDark ? 0.48 : 0.58)
  ctx.beginPath()
  ctx.moveTo(-s * 0.34, -s * 0.08)
  ctx.quadraticCurveTo(0, s * 0.26, s * 0.34, -s * 0.08)
  ctx.quadraticCurveTo(0, -s * 0.24, -s * 0.34, -s * 0.08)
  ctx.closePath()
  ctx.fill()

  ctx.restore()
}

function drawFallingPetal(
  ctx: CanvasRenderingContext2D,
  petal: FallingPetal,
  palette: Palette,
  opacity: number,
): void {
  if (opacity <= 0.01) return
  const cosTumble = Math.cos(petal.tumble)
  const foreshorten = 0.22 + 0.78 * Math.abs(cosTumble)
  const backFace = cosTumble < 0
  const baseTone = palette.petals[petal.tone % palette.petals.length]
  const tipTone = palette.petals[(petal.tone + 3) % palette.petals.length]
  const r = petal.size * (0.72 + 0.28 * petal.depth)

  ctx.save()
  ctx.translate(petal.x, petal.y)
  ctx.rotate(petal.rotation)
  ctx.scale(1, foreshorten)
  ctx.globalAlpha = clamp(opacity, 0, 1) * (backFace ? 0.72 : 0.9) * (0.65 + 0.35 * petal.depth)

  const grad = ctx.createRadialGradient(0, -r * 0.14, r * 0.05, 0, -r * 0.45, r * 0.92)
  grad.addColorStop(0, hexToRgba(palette.accent, backFace ? 0.36 : 0.5))
  grad.addColorStop(0.55, hexToRgba(baseTone, backFace ? 0.62 : 0.85))
  grad.addColorStop(1, hexToRgba(tipTone, backFace ? 0.38 : 0.62))

  ctx.beginPath()
  ctx.moveTo(0, r * 0.36)
  ctx.bezierCurveTo(-r * 0.42, r * 0.12, -r * 0.52, -r * 0.42, -r * 0.13, -r * 0.62)
  ctx.quadraticCurveTo(-r * 0.03, -r * 0.56, 0, -r * 0.50)
  ctx.quadraticCurveTo(r * 0.03, -r * 0.56, r * 0.13, -r * 0.62)
  ctx.bezierCurveTo(r * 0.52, -r * 0.42, r * 0.42, r * 0.12, 0, r * 0.36)
  ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()

  ctx.strokeStyle = hexToRgba(palette.accent, palette.isDark ? 0.26 : 0.24)
  ctx.lineWidth = 0.5
  ctx.stroke()

  // Fine central petal vein
  ctx.strokeStyle = hexToRgba(palette.accent, 0.2)
  ctx.lineWidth = 0.4
  ctx.beginPath()
  ctx.moveTo(0, r * 0.26)
  ctx.quadraticCurveTo(r * 0.03, -r * 0.1, 0, -r * 0.4)
  ctx.stroke()

  ctx.restore()
}

function getTextExclusions(): DOMRect[] {
  const surfaces = document.querySelectorAll<HTMLElement>(EXCLUSION_SELECTORS)
  const exclusions: DOMRect[] = []
  surfaces.forEach((surface) => {
    if (surface.closest('[hidden]')) return
    const bounds = surface.getBoundingClientRect()
    if (bounds.width === 0 || bounds.height === 0) return
    const padding = surface.matches('.lyric-reader__lines') ? 22 : 12
    exclusions.push(
      new DOMRect(
        bounds.left - padding,
        bounds.top - padding,
        bounds.width + padding * 2,
        bounds.height + padding * 2,
      ),
    )
  })
  return exclusions
}

function fadeAtTextEdges(x: number, y: number, exclusions: DOMRect[], radius = 0): number {
  let opacity = 1
  for (let i = 0; i < exclusions.length; i += 1) {
    const bounds = exclusions[i]
    const outsideX = Math.max(bounds.left - x, 0, x - bounds.right)
    const outsideY = Math.max(bounds.top - y, 0, y - bounds.bottom)
    const distance = Math.max(0, Math.hypot(outsideX, outsideY) - radius)
    if (distance === 0) return 0
    if (distance < 32) opacity = Math.min(opacity, distance / 32)
  }
  return opacity
}

/** Refined native Canvas 2D sumi-e botanical sakura atmosphere. */
export function AmbientCanvas({ className, variant = 'reader', samplePulse }: AmbientCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const samplePulseRef = useRef(samplePulse)

  useEffect(() => {
    samplePulseRef.current = samplePulse
  }, [samplePulse])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined

    let disposed = false
    let rafId: number | null = null
    let width = window.innerWidth
    let height = window.innerHeight
    let palette = readPalette()
    let paletteDirty = true
    let geometryDirty = true
    let textExclusions: DOMRect[] = []
    let navigationBottom = 72
    let canopy = buildCanopy(width, height, navigationBottom)

    let fallingPetals: FallingPetal[] = []
    let lastFrameTime = performance.now()
    let nextPetalAt = performance.now() + 700
    let smoothedPulse = 0
    let swayClock = 0

    let pointerX = width * 0.5
    let pointerY = height * 0.5
    let pointerIsActive = false
    let pointerKind = 'mouse'
    let lastPointerMove = 0
    let lastEmission = 0
    let pointerPhase = 0

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      geometryDirty = true
    }

    const spawnCanopyPetal = (now: number) => {
      if (canopy.blossoms.length === 0) return
      const targetMax = width <= 720 ? 10 : 18
      if (fallingPetals.length >= targetMax) return
      const source = canopy.blossoms[Math.floor(Math.random() * canopy.blossoms.length)]
      const depth = 0.62 + Math.random() * 0.56
      fallingPetals.push({
        x: source.x + (Math.random() - 0.5) * 26,
        y: source.y + (Math.random() - 0.5) * 18,
        vx: -14 - Math.random() * 18 * depth,
        vy: 14 + Math.random() * 20 * depth,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.9,
        tumble: Math.random() * Math.PI * 2,
        tumbleSpeed: 0.9 + Math.random() * 1.35,
        size: clamp(Math.min(width, height) * 0.022, 10, 18),
        depth,
        age: 0,
        lifetime: 22 + Math.random() * 10,
        tone: Math.floor(Math.random() * 4),
        swayPhase: Math.random() * Math.PI * 2,
        swayFreq: 0.8 + Math.random() * 1.1,
      })
      nextPetalAt = now + (width <= 720 ? 2200 : 1450) + Math.random() * 900
    }

    const emitPointerPetals = () => {
      const now = performance.now()
      if (!pointerIsActive || now - lastEmission < EMISSION_INTERVAL_MS) return
      lastEmission = now
      for (let i = 0; i < 2; i += 1) {
        if (fallingPetals.length >= MAX_PETALS) {
          const farIndex = fallingPetals.findIndex(
            (petal) => Math.hypot(petal.x - pointerX, petal.y - pointerY) > 260,
          )
          if (farIndex < 0) break
          fallingPetals.splice(farIndex, 1)
        }
        pointerPhase += 2.39996
        const depth = 0.72 + Math.random() * 0.45
        fallingPetals.push({
          x: pointerX + Math.cos(pointerPhase) * 48,
          y: pointerY + Math.sin(pointerPhase) * 48,
          vx: Math.cos(pointerPhase) * 14,
          vy: Math.sin(pointerPhase) * 12,
          rotation: pointerPhase,
          rotationSpeed: (Math.random() - 0.5) * 1.2,
          tumble: pointerPhase * 0.5,
          tumbleSpeed: 1.1 + Math.random() * 1.1,
          size: 10 + i * 3,
          depth,
          age: 0,
          lifetime: 18,
          tone: Math.floor(Math.abs(pointerPhase)) % 4,
          swayPhase: pointerPhase,
          swayFreq: 1.1,
        })
      }
    }

    const paint = (now: number) => {
      if (paletteDirty) {
        palette = readPalette()
        paletteDirty = false
      }
      if (geometryDirty) {
        textExclusions = getTextExclusions()
        navigationBottom = Math.max(
          64,
          document.querySelector('.cluster-nav')?.getBoundingClientRect().bottom ?? 64,
        )
        canopy = buildCanopy(width, height, navigationBottom)
        geometryDirty = false
      }

      const dt = clamp((now - lastFrameTime) / 1000, 0, 0.05)
      lastFrameTime = now

      const rawPulse = reducedMotion.matches
        ? 0
        : clamp(samplePulseRef.current?.() ?? 0, 0, 1)
      const pulseAlpha = 1 - Math.exp(-dt * (rawPulse > smoothedPulse ? 8.5 : 3.2))
      smoothedPulse += (rawPulse - smoothedPulse) * pulseAlpha

      if (!reducedMotion.matches && !document.hidden) {
        swayClock += dt * (1 + smoothedPulse * 0.85)
        if (now >= nextPetalAt) spawnCanopyPetal(now)
      }

      const breezeSway = reducedMotion.matches
        ? 0
        : Math.sin(swayClock * 0.72) * 0.85 +
          Math.sin(swayClock * 1.85) * 0.25 +
          smoothedPulse * 0.9

      ctx.clearRect(0, 0, width, height)

      // Upper-right botanical canopy (subtle sway anchored around upper-right origin)
      ctx.save()
      ctx.translate(width, navigationBottom * 0.45)
      ctx.rotate(breezeSway * 0.0085)
      ctx.translate(-width, -navigationBottom * 0.45)

      for (const branch of canopy.branches) {
        drawTaperedBranch(ctx, branch, palette)
      }
      for (const blossom of canopy.blossoms) {
        if (blossom.layer !== 'back') continue
        const fade = fadeAtTextEdges(blossom.x, blossom.y, textExclusions, blossom.radius * 0.48)
        drawBlossom(ctx, blossom, palette, fade * (variant === 'search' ? 0.95 : 0.82), smoothedPulse, breezeSway)
      }
      for (const bud of canopy.buds) {
        const fade = fadeAtTextEdges(bud.x, bud.y, textExclusions, bud.size)
        drawBud(ctx, bud, palette, fade, breezeSway)
      }
      for (const blossom of canopy.blossoms) {
        if (blossom.layer !== 'front') continue
        const fade = fadeAtTextEdges(blossom.x, blossom.y, textExclusions, blossom.radius * 0.46)
        drawBlossom(ctx, blossom, palette, fade * (variant === 'search' ? 0.98 : 0.88), smoothedPulse, breezeSway)
      }
      ctx.restore()

      // Falling 3D-fluttering petals with gentle interactive pointer gathering
      fallingPetals = fallingPetals.filter(
        (petal) =>
          petal.isStill ||
          (petal.age < petal.lifetime && petal.y < height + 40 && petal.x > -48 && petal.x < width + 48),
      )

      const pointerActive = pointerIsActive && !reducedMotion.matches && !document.hidden
      for (let i = 0; i < fallingPetals.length; i += 1) {
        const petal = fallingPetals[i]
        if (!petal.isStill && !reducedMotion.matches && !document.hidden) {
          petal.age += dt
          const swayForce = Math.sin(petal.age * petal.swayFreq + petal.swayPhase) * 26 * petal.depth
          const breezeDrift = (-12 - smoothedPulse * 24) * petal.depth
          petal.vx += (swayForce + breezeDrift) * dt
          petal.vy += (12 + 10 * petal.depth) * dt

          if (pointerActive) {
            const stillness = clamp((now - lastPointerMove - 90) / 850, 0, 1)
            const settle = stillness * stillness * (3 - 2 * stillness)
            const dx = pointerX - petal.x
            const dy = pointerY - petal.y
            const dist = Math.max(1, Math.hypot(dx, dy))
            const ux = dx / dist
            const uy = dy / dist
            const reach = pointerKind === 'touch' ? 220 : 380
            const influence = Math.pow(clamp(1 - dist / reach, 0, 1), 1.45)
            const restRadius = (pointerKind === 'touch' ? 38 : 56) + Math.sin(i * 1.7) * 9
            const radial = clamp((dist - restRadius) * (1.6 + settle * 7.8), -340, 420) * influence
            const tangent = (12 + Math.sin(i * 2.3) * 14) * influence
            const drag = Math.exp(-(1.2 + settle * 2.3) * dt)
            petal.vx = (petal.vx + (ux * radial - uy * tangent) * dt) * drag
            petal.vy = (petal.vy + (uy * radial + ux * tangent) * dt) * drag

            // Soft swarm separation
            for (let j = i + 1; j < fallingPetals.length; j += 1) {
              const other = fallingPetals[j]
              const gx = petal.x - other.x
              const gy = petal.y - other.y
              const gap = Math.hypot(gx, gy)
              if (gap > 0 && gap < 19) {
                const push = ((19 - gap) * 9.5 * dt) / gap
                petal.vx += gx * push
                petal.vy += gy * push
                other.vx -= gx * push
                other.vy -= gy * push
              }
            }
          }

          const speed = Math.hypot(petal.vx, petal.vy)
          const maxSpeed = pointerActive ? 410 : 66 * petal.depth
          if (speed > maxSpeed) {
            const scale = maxSpeed / speed
            petal.vx *= scale
            petal.vy *= scale
          }

          petal.x += petal.vx * dt
          petal.y += petal.vy * dt
          petal.rotation += (petal.rotationSpeed + Math.sin(petal.tumble) * 0.4) * dt
          petal.tumble += petal.tumbleSpeed * dt
          const damping = Math.exp(-0.22 * dt)
          petal.vx *= damping
          petal.vy *= Math.exp(-0.08 * dt)
        }

        const lifeFade = petal.isStill
          ? 1
          : Math.min(1, petal.age * 1.6, (petal.lifetime - petal.age) * 1.4)
        const edgeFade = fadeAtTextEdges(petal.x, petal.y, textExclusions, petal.size * 0.8)
        drawFallingPetal(ctx, petal, palette, lifeFade * edgeFade * 0.88)
      }
    }

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
    }

    const tick = (now: number) => {
      rafId = null
      if (disposed || document.hidden || reducedMotion.matches) return
      paint(now)
      rafId = window.requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (disposed || document.hidden || reducedMotion.matches || rafId !== null) return
      lastFrameTime = performance.now()
      rafId = window.requestAnimationFrame(tick)
    }

    const redrawOnce = () => {
      geometryDirty = true
      paletteDirty = true
      if (disposed || document.hidden) return
      paint(performance.now())
    }

    resize()
    if (reducedMotion.matches) {
      fallingPetals = createStillPetals(width, height)
      paint(performance.now())
    } else {
      // Seed a few delicate mid-air petals so the first frame feels alive
      for (let i = 0; i < (width <= 720 ? 3 : 5); i += 1) {
        const depth = 0.65 + (i % 3) * 0.22
        fallingPetals.push({
          x: width * (0.62 + (i * 0.083) % 0.34),
          y: height * (0.18 + (i * 0.145) % 0.56),
          vx: -10 - i * 2,
          vy: 14 + i * 2,
          rotation: i * 1.15,
          rotationSpeed: (i % 2 === 0 ? 1 : -1) * 0.45,
          tumble: i * 0.85,
          tumbleSpeed: 1.1 + (i % 3) * 0.32,
          size: 11 + (i % 3) * 3,
          depth,
          age: 1,
          lifetime: 26,
          tone: i % 4,
          swayPhase: i * 1.4,
          swayFreq: 0.9 + (i % 2) * 0.3,
        })
      }
      paint(performance.now())
      if (!document.hidden) startLoop()
    }

    const onPointerMove = (event: PointerEvent) => {
      if (reducedMotion.matches) return
      if (event.pointerType !== 'mouse' && event.pointerType !== 'touch' && event.pointerType !== 'pen') return
      if (Math.hypot(event.clientX - pointerX, event.clientY - pointerY) > 0.5) {
        lastPointerMove = performance.now()
      }
      pointerKind = event.pointerType
      pointerX = event.clientX
      pointerY = event.clientY
      pointerIsActive = event.pointerType === 'mouse' || event.buttons > 0
      emitPointerPetals()
    }

    const onPointerDown = (event: PointerEvent) => {
      if (reducedMotion.matches) return
      pointerKind = event.pointerType
      pointerX = event.clientX
      pointerY = event.clientY
      pointerIsActive = true
      lastPointerMove = performance.now()
      emitPointerPetals()
    }

    const onPointerUp = () => {
      pointerIsActive = false
    }

    const onPointerLeave = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') {
        pointerIsActive = false
      }
    }

    const onResize = () => {
      resize()
      if (reducedMotion.matches) paint(performance.now())
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop()
      } else {
        redrawOnce()
        if (!reducedMotion.matches) startLoop()
      }
    }

    const onReducedMotionChange = () => {
      if (reducedMotion.matches) {
        stopLoop()
        fallingPetals = createStillPetals(width, height)
        paint(performance.now())
      } else {
        fallingPetals = []
        nextPetalAt = performance.now() + 700
        startLoop()
      }
    }

    const themeObserver = new MutationObserver(() => {
      paletteDirty = true
      if (reducedMotion.matches) paint(performance.now())
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })

    const layoutObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(redrawOnce) : null
    layoutObserver?.observe(document.body)

    window.addEventListener('resize', onResize, { passive: true })
    window.addEventListener('scroll', redrawOnce, { passive: true })
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerup', onPointerUp, { passive: true })
    window.addEventListener('pointercancel', onPointerUp, { passive: true })
    window.addEventListener('pointerleave', onPointerLeave, { passive: true })
    document.addEventListener('visibilitychange', onVisibilityChange)
    reducedMotion.addEventListener('change', onReducedMotionChange)

    return () => {
      disposed = true
      stopLoop()
      themeObserver.disconnect()
      layoutObserver?.disconnect()
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', redrawOnce)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('pointerleave', onPointerLeave)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      reducedMotion.removeEventListener('change', onReducedMotionChange)
    }
  }, [variant])

  return (
    <div ref={hostRef} className={className ?? 'ambient-canvas'} aria-hidden="true">
      <canvas ref={canvasRef} aria-hidden="true" />
    </div>
  )
}
