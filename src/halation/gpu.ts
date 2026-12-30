/**
 * Typed WebGL 2 renderer for Halation.
 * No frame readbacks on the hot path, 4-level bloom pyramid for cool mobile/laptop
 * GPUs, and graceful fallback detection for missing extensions or software drivers.
 */

import { OPTICS_SHADERS } from './optics'
import type { HalationSceneState } from './scene'
import { SIMULATION_SHADERS } from './simulation'

interface ShaderProgram {
  program: WebGLProgram
  uniforms: Record<string, WebGLUniformLocation | null>
}

interface RenderTarget {
  w: number
  h: number
  fb: WebGLFramebuffer
  textures: WebGLTexture[]
}

export interface HalationGPUOptions {
  allowSoftware?: boolean
  allowEjecta?: boolean
}

export interface HalationGPU {
  readonly renderer: string
  readonly isSoftware: boolean
  readonly count: number
  readonly ticks: number
  reset: (particleCount?: number) => void
  resize: (width: number, height: number) => void
  step: (scene: HalationSceneState, dt: number) => void
  draw: (scene: HalationSceneState) => void
  setLight: (exposure: number, bloom: number) => void
  destroy: () => void
}

export type HalationGPUResult =
  | { ok: true; gpu: HalationGPU }
  | { ok: false; reason: string }

const SOFTWARE_RENDERER_PATTERN = /swiftshader|llvmpipe|software|lavapipe|softpipe/i
const BLOOM_LEVELS = 4

export function createHalationGPU(
  canvas: HTMLCanvasElement,
  options: HalationGPUOptions = {},
): HalationGPUResult {
  const { allowSoftware = false, allowEjecta = false } = options

  let gl: WebGL2RenderingContext | null = null
  try {
    gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    })
  } catch {
    return { ok: false, reason: 'webgl2-context-error' }
  }

  if (!gl) {
    return { ok: false, reason: 'webgl2-unavailable' }
  }

  if (!gl.getExtension('EXT_color_buffer_float')) {
    return { ok: false, reason: 'ext-color-buffer-float-unavailable' }
  }

  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
  const rawRenderer: unknown = gl.getParameter(
    debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER,
  )
  const renderer = typeof rawRenderer === 'string' ? rawRenderer : ''
  const isSoftware = SOFTWARE_RENDERER_PATTERN.test(renderer)
  if (isSoftware && !allowSoftware) {
    return { ok: false, reason: `software-renderer:${renderer || 'unknown'}` }
  }

  const ctx = gl
  const programs: WebGLProgram[] = []
  const targets = new Set<RenderTarget>()

  function releaseTarget(target: RenderTarget | null): void {
    if (!target) return
    for (const tex of target.textures) ctx.deleteTexture(tex)
    ctx.deleteFramebuffer(target.fb)
    targets.delete(target)
  }

  function destroyResources(): void {
    targets.forEach((target) => releaseTarget(target))
    for (const p of programs) ctx.deleteProgram(p)
    programs.length = 0
  }

  function compileProgram(name: string, vs: string, fs: string): ShaderProgram {
    const program = ctx.createProgram()
    if (!program) throw new Error(`${name}: unable to create program`)
    programs.push(program)

    const stages: readonly (readonly [number, string])[] = [
      [ctx.VERTEX_SHADER, vs],
      [ctx.FRAGMENT_SHADER, fs],
    ]
    for (const [kind, source] of stages) {
      const shader = ctx.createShader(kind)
      if (!shader) throw new Error(`${name}: unable to create shader`)
      ctx.shaderSource(shader, source)
      ctx.compileShader(shader)
      if (!ctx.getShaderParameter(shader, ctx.COMPILE_STATUS)) {
        const log = ctx.getShaderInfoLog(shader) ?? 'unknown compile error'
        ctx.deleteShader(shader)
        throw new Error(`${name} shader: ${log}`)
      }
      ctx.attachShader(program, shader)
      ctx.deleteShader(shader)
    }

    ctx.linkProgram(program)
    if (!ctx.getProgramParameter(program, ctx.LINK_STATUS)) {
      const log = ctx.getProgramInfoLog(program) ?? 'unknown link error'
      throw new Error(`${name} link: ${log}`)
    }

    const uniforms: Record<string, WebGLUniformLocation | null> = Object.create(null)
    const count = ctx.getProgramParameter(program, ctx.ACTIVE_UNIFORMS) as number
    for (let i = 0; i < count; i += 1) {
      const info = ctx.getActiveUniform(program, i)
      if (!info) continue
      const key = info.name.split('[')[0]
      uniforms[key] = ctx.getUniformLocation(program, info.name)
    }
    return { program, uniforms }
  }

  function createTarget(w: number, h: number, pair = false): RenderTarget {
    const safeW = Math.max(1, w)
    const safeH = Math.max(1, h)
    const fb = ctx.createFramebuffer()
    if (!fb) throw new Error('unable to create framebuffer')
    ctx.bindFramebuffer(ctx.FRAMEBUFFER, fb)

    const attachments = pair
      ? [ctx.COLOR_ATTACHMENT0, ctx.COLOR_ATTACHMENT1]
      : [ctx.COLOR_ATTACHMENT0]
    const textures: WebGLTexture[] = []

    try {
      for (let i = 0; i < attachments.length; i += 1) {
        const tex = ctx.createTexture()
        if (!tex) throw new Error('unable to create texture')
        textures.push(tex)
        ctx.bindTexture(ctx.TEXTURE_2D, tex)
        ctx.texStorage2D(ctx.TEXTURE_2D, 1, pair && i === 0 ? ctx.RGBA32F : ctx.RGBA16F, safeW, safeH)
        const filter = pair ? ctx.NEAREST : ctx.LINEAR
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, filter)
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, filter)
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.CLAMP_TO_EDGE)
        ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.CLAMP_TO_EDGE)
        ctx.framebufferTexture2D(ctx.FRAMEBUFFER, attachments[i], ctx.TEXTURE_2D, tex, 0)
      }
      ctx.drawBuffers(attachments)
      if (ctx.checkFramebufferStatus(ctx.FRAMEBUFFER) !== ctx.FRAMEBUFFER_COMPLETE) {
        throw new Error('incomplete HDR framebuffer')
      }
    } catch (error) {
      for (const tex of textures) ctx.deleteTexture(tex)
      ctx.deleteFramebuffer(fb)
      throw error
    }

    const target: RenderTarget = { w: safeW, h: safeH, fb, textures }
    targets.add(target)
    return target
  }

  let seedPass: ShaderProgram
  let scatterPass: ShaderProgram
  let resolvePass: ShaderProgram
  let integratePass: ShaderProgram
  let particlesPass: ShaderProgram
  let linesPass: ShaderProgram
  let motesPass: ShaderProgram
  let ejectaPass: ShaderProgram
  let lensPass: ShaderProgram
  let filterPass: ShaderProgram
  let compositePass: ShaderProgram

  try {
    seedPass = compileProgram('Seed', SIMULATION_SHADERS.quad, SIMULATION_SHADERS.seed)
    scatterPass = compileProgram('Scatter', SIMULATION_SHADERS.scatter, SIMULATION_SHADERS.accumulate)
    resolvePass = compileProgram('Resolve', SIMULATION_SHADERS.quad, SIMULATION_SHADERS.resolve)
    integratePass = compileProgram('Integrate', SIMULATION_SHADERS.quad, SIMULATION_SHADERS.step)
    particlesPass = compileProgram('Flock', OPTICS_SHADERS.dust, OPTICS_SHADERS.grain)
    linesPass = compileProgram('Trajectories', OPTICS_SHADERS.streaks, OPTICS_SHADERS.filament)
    motesPass = compileProgram('Parallax', OPTICS_SHADERS.wisps, OPTICS_SHADERS.speck)
    ejectaPass = compileProgram('Ejecta', OPTICS_SHADERS.ejecta, OPTICS_SHADERS.filament)
    lensPass = compileProgram('Lensing', SIMULATION_SHADERS.quad, OPTICS_SHADERS.lens)
    filterPass = compileProgram('Bloom', SIMULATION_SHADERS.quad, OPTICS_SHADERS.soften)
    compositePass = compileProgram('Display', SIMULATION_SHADERS.quad, OPTICS_SHADERS.composite)
  } catch (error) {
    destroyResources()
    const message = error instanceof Error ? error.message : 'shader-compile-failed'
    return { ok: false, reason: message }
  }

  let count = 0
  let side = 0
  let gridSize = 0
  let voters = 0
  let ticks = 0
  let exposure = 1
  let bloom = 1

  let state: RenderTarget | null = null
  let spare: RenderTarget | null = null
  let moments: RenderTarget | null = null
  let field: RenderTarget | null = null
  let grains: RenderTarget | null = null
  let image: RenderTarget | null = null
  let pyramid: RenderTarget[] = []

  function activate(
    pass: ShaderProgram,
    output: RenderTarget | null,
    additive = false,
    clear = false,
  ): Record<string, WebGLUniformLocation | null> {
    ctx.bindFramebuffer(ctx.FRAMEBUFFER, output ? output.fb : null)
    ctx.viewport(0, 0, output ? output.w : canvas.width, output ? output.h : canvas.height)
    if (additive) {
      ctx.enable(ctx.BLEND)
      ctx.blendFunc(ctx.ONE, ctx.ONE)
    } else {
      ctx.disable(ctx.BLEND)
    }
    if (clear) {
      ctx.clearColor(0, 0, 0, 0)
      ctx.clear(ctx.COLOR_BUFFER_BIT)
    }
    ctx.useProgram(pass.program)
    return pass.uniforms
  }

  function bindTexture(
    location: WebGLUniformLocation | null | undefined,
    target: RenderTarget,
    unit: number,
    index = 0,
  ): void {
    if (!location) return
    ctx.activeTexture(ctx.TEXTURE0 + unit)
    ctx.bindTexture(ctx.TEXTURE_2D, target.textures[index])
    ctx.uniform1i(location, unit)
  }

  function bindState(u: Record<string, WebGLUniformLocation | null>): void {
    if (!state) return
    if (u.uWidth) ctx.uniform1i(u.uWidth, side)
    bindTexture(u.uPos, state, 0, 0)
    bindTexture(u.uVel, state, 1, 1)
  }

  function bindSceneUniforms(
    u: Record<string, WebGLUniformLocation | null>,
    s: HalationSceneState,
  ): void {
    if (u.uTime) ctx.uniform1f(u.uTime, s.clock)
    if (u.uBalls) ctx.uniform4fv(u.uBalls, s.balls)
    if (u.uSpin) ctx.uniform4fv(u.uSpin, s.spin)
    if (u.uLens) ctx.uniform4fv(u.uLens, s.lens)
    if (u.uBeat) ctx.uniform4fv(u.uBeat, s.beats)
    if (u.uPulse) ctx.uniform4fv(u.uPulse, s.pulse)
    if (u.uAudio) {
      ctx.uniform4f(u.uAudio, s.levels[0], s.levels[1], s.levels[2], s.levels[3])
    }
    if (u.uCamera) ctx.uniformMatrix3fv(u.uCamera, false, s.basis)
    if (u.uColors) ctx.uniform3fv(u.uColors, s.colors)
    if (u.uScale) ctx.uniform1f(u.uScale, s.scale)
    if (u.uCount) ctx.uniform1f(u.uCount, count)
    if (u.uResolution) ctx.uniform2f(u.uResolution, canvas.width, canvas.height)
    if (u.uGentle) ctx.uniform1f(u.uGentle, s.gentle ? 1 : 0)
  }

  function drawQuad(): void {
    ctx.drawArrays(ctx.TRIANGLES, 0, 3)
  }

  function reset(nextCount = count): void {
    if (nextCount <= 0) return
    if (count !== nextCount) {
      releaseTarget(state)
      releaseTarget(spare)
      releaseTarget(moments)
      releaseTarget(field)
      count = nextCount
      side = Math.min(nextCount, 1024)
      if (nextCount % side !== 0) {
        throw new Error(`Unaligned particle count: ${nextCount}`)
      }
      gridSize = nextCount < 40000 ? 24 : nextCount < 200000 ? 32 : 48
      voters = Math.min(count, 262144)
      state = createTarget(side, count / side, true)
      spare = createTarget(side, count / side, true)
      moments = createTarget(gridSize * 8, (gridSize * gridSize) / 8)
      field = createTarget(gridSize * 8, (gridSize * gridSize) / 8)
    }
    if (!state) return
    const u = activate(seedPass, state)
    if (u.uWidth) ctx.uniform1i(u.uWidth, side)
    drawQuad()
    ticks = 0
  }

  function resize(width: number, height: number): void {
    const safeW = Math.max(2, Math.floor(width))
    const safeH = Math.max(2, Math.floor(height))
    if (grains && safeW === canvas.width && safeH === canvas.height) return

    releaseTarget(grains)
    releaseTarget(image)
    for (const level of pyramid) releaseTarget(level)
    pyramid = []

    canvas.width = safeW
    canvas.height = safeH
    grains = createTarget(safeW, safeH)
    image = createTarget(safeW, safeH)

    let bw = safeW
    let bh = safeH
    for (let i = 0; i < BLOOM_LEVELS && Math.min(bw, bh) > 7; i += 1) {
      bw = Math.max(1, Math.floor(bw / 2))
      bh = Math.max(1, Math.floor(bh / 2))
      pyramid.push(createTarget(bw, bh))
    }
  }

  function step(scene: HalationSceneState, dt: number): void {
    if (!state || !spare || !moments || !field || count === 0) return

    let u = activate(scatterPass, moments, true, true)
    bindState(u)
    if (u.uGrid) ctx.uniform1i(u.uGrid, gridSize)
    if (u.uVoxelMass) ctx.uniform1f(u.uVoxelMass, (0.17 * gridSize ** 3) / voters)
    ctx.drawArrays(ctx.POINTS, 0, voters)

    u = activate(resolvePass, field)
    if (u.uGrid) ctx.uniform1i(u.uGrid, gridSize)
    bindTexture(u.uField, moments, 0)
    drawQuad()

    u = activate(integratePass, spare)
    bindState(u)
    bindSceneUniforms(u, scene)
    if (u.uDt) ctx.uniform1f(u.uDt, dt)
    if (u.uGrid) ctx.uniform1i(u.uGrid, gridSize)
    bindTexture(u.uField, field, 2)
    drawQuad()

    const previous = state
    state = spare
    spare = previous
    ticks += 1
  }

  function blur(source: RenderTarget, target: RenderTarget, combine: boolean): void {
    const u = activate(filterPass, target, combine)
    bindTexture(u.uImage, source, 0)
    const amount = combine ? 0.76 : 0.62
    if (u.uPixel) ctx.uniform2f(u.uPixel, amount / source.w, amount / source.h)
    drawQuad()
  }

  function draw(scene: HalationSceneState): void {
    if (!state || !grains || !image || count === 0) return

    let u = activate(particlesPass, grains, true, true)
    bindState(u)
    bindSceneUniforms(u, scene)
    ctx.drawArrays(ctx.POINTS, 0, count)

    u = activate(linesPass, grains, true)
    bindState(u)
    bindSceneUniforms(u, scene)
    const lineCount = Math.floor(Math.min(2400, count * 0.016 + 480))
    ctx.drawArrays(ctx.LINES, 0, 12 * lineCount)

    u = activate(motesPass, grains, true)
    bindSceneUniforms(u, scene)
    ctx.drawArrays(ctx.POINTS, 0, 1480)

    if (allowEjecta && scene.pulse[1] > 0.16) {
      u = activate(ejectaPass, grains, true)
      bindSceneUniforms(u, scene)
      ctx.drawArrays(ctx.LINES, 0, 4 * 72 * 12)
    }

    u = activate(lensPass, image)
    bindTexture(u.uImage, grains, 0)
    bindSceneUniforms(u, scene)
    drawQuad()

    let source: RenderTarget = image
    for (const target of pyramid) {
      blur(source, target, false)
      source = target
    }
    for (let j = pyramid.length - 2; j >= 0; j -= 1) {
      blur(pyramid[j + 1], pyramid[j], true)
    }

    u = activate(compositePass, null)
    bindTexture(u.uImage, image, 0)
    bindTexture(u.uHalo, pyramid[0] ?? image, 1)
    if (u.uResolution) ctx.uniform2f(u.uResolution, canvas.width, canvas.height)
    if (u.uExposure) ctx.uniform1f(u.uExposure, exposure)
    if (u.uBloom) ctx.uniform1f(u.uBloom, bloom)
    if (u.uBgColor) ctx.uniform3fv(u.uBgColor, scene.bgColor)
    if (u.uLightMode) ctx.uniform1f(u.uLightMode, scene.lightMode)
    drawQuad()
  }

  return {
    ok: true,
    gpu: {
      renderer,
      isSoftware,
      get count() {
        return count
      },
      get ticks() {
        return ticks
      },
      reset,
      resize,
      step,
      draw,
      setLight(nextExposure: number, nextBloom: number) {
        exposure = nextExposure
        bloom = nextBloom
      },
      destroy: destroyResources,
    },
  }
}
