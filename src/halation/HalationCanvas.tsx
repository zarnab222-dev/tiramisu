import { useEffect, useRef, useState } from 'react'
import { createHalationGPU, type HalationGPU } from './gpu'
import {
  applyThemeToView,
  buildScene,
  clamp,
  createView,
  idleFrame,
  type HalationReactiveFrame,
  type HalationTheme,
} from './scene'

export type { HalationReactiveFrame }

export interface HalationCanvasProps {
  className?: string
  intensity?: 'ambient' | 'stage'
  sampleFrame?: () => HalationReactiveFrame | null
  onFallback?: (reason: string) => void
}

function readTheme(): HalationTheme {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
}

function computeRenderSize(
  hostWidth: number,
  hostHeight: number,
  intensity: 'ambient' | 'stage',
): { width: number; height: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  const maxDim = intensity === 'ambient' ? 1600 : 1920
  const rawW = Math.max(2, Math.round(hostWidth * dpr))
  const rawH = Math.max(2, Math.round(hostHeight * dpr))
  const longest = Math.max(rawW, rawH)
  if (longest <= maxDim) return { width: rawW, height: rawH }
  const ratio = maxDim / longest
  return {
    width: Math.max(2, Math.round(rawW * ratio)),
    height: Math.max(2, Math.round(rawH * ratio)),
  }
}

function lightSettings(theme: HalationTheme, intensity: 'ambient' | 'stage'): readonly [number, number] {
  if (theme === 'light') {
    return intensity === 'stage' ? [0.98, 0.92] : [0.88, 0.80]
  }
  return intensity === 'stage' ? [1.04, 1.04] : [0.86, 0.88]
}

export function HalationCanvas({
  className,
  intensity = 'ambient',
  sampleFrame,
  onFallback,
}: HalationCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sampleFrameRef = useRef(sampleFrame)
  const onFallbackRef = useRef(onFallback)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    sampleFrameRef.current = sampleFrame
  }, [sampleFrame])

  useEffect(() => {
    onFallbackRef.current = onFallback
  }, [onFallback])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || failed) return undefined

    const triggerFallback = (reason: string) => {
      setFailed(true)
      onFallbackRef.current?.(reason)
    }

    const result = createHalationGPU(canvas, {
      allowSoftware: false,
      allowEjecta: intensity === 'stage',
    })
    if (!result.ok) {
      triggerFallback(result.reason)
      return undefined
    }

    const gpu: HalationGPU = result.gpu
    let disposed = false
    let rafId: number | null = null
    let lastTimestamp = performance.now()
    let clock = 0

    const view = createView(readTheme())
    view.gentle = true
    const [initialExposure, initialBloom] = lightSettings(view.theme, intensity)
    gpu.setLight(initialExposure, initialBloom)

    // Orbit state (stage mode only)
    let targetYaw = 0
    let targetTilt = 0
    let dragging = false
    let dragPointerId: number | null = null
    let dragLastX = 0
    let dragLastY = 0

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const particleCount =
      intensity === 'ambient' || window.innerWidth <= 768 ? 32768 : 65536

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect()
      const cssW = rect.width > 0 ? rect.width : window.innerWidth
      const cssH = rect.height > 0 ? rect.height : window.innerHeight
      const { width, height } = computeRenderSize(cssW, cssH, intensity)
      gpu.resize(width, height)
    }

    const renderSingleFrame = (dt: number, stepSimulation: boolean) => {
      if (disposed) return
      const frame = sampleFrameRef.current?.() ?? idleFrame(clock)
      const scene = buildScene(clock, frame, view, canvas.width, canvas.height)
      if (stepSimulation) {
        gpu.step(scene, dt)
      }
      gpu.draw(scene)
    }

    const renderStill = () => {
      if (disposed) return
      try {
        renderSingleFrame(0.016, false)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'halation-render-error'
        stopLoop()
        gpu.destroy()
        triggerFallback(message)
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

      const rawDt = (now - lastTimestamp) / 1000
      lastTimestamp = now
      const dt = clamp(rawDt, 0.001, 0.05)
      clock += dt

      // Gentle damping toward pointer-orbited angle in stage mode
      const damp = 1 - Math.exp(-dt * 5.2)
      view.yaw += (targetYaw - view.yaw) * damp
      view.tilt += (targetTilt - view.tilt) * damp

      try {
        renderSingleFrame(dt, true)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'halation-render-error'
        gpu.destroy()
        triggerFallback(message)
        return
      }

      rafId = window.requestAnimationFrame(tick)
    }

    const startLoop = () => {
      if (disposed || document.hidden || reducedMotion.matches || rafId !== null) return
      lastTimestamp = performance.now()
      rafId = window.requestAnimationFrame(tick)
    }

    try {
      syncSize()
      gpu.reset(particleCount)
      // Warm up several silent simulation ticks so the ribbon folds gracefully on frame 1.
      const warmupTicks = reducedMotion.matches ? 10 : 6
      const warmupFrame = idleFrame(0)
      for (let i = 0; i < warmupTicks; i += 1) {
        const scene = buildScene(clock, warmupFrame, view, canvas.width, canvas.height)
        gpu.step(scene, 0.022)
        clock += 0.022
      }
      renderStill()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'halation-init-error'
      gpu.destroy()
      triggerFallback(message)
      return undefined
    }

    const onContextLost = (event: Event) => {
      event.preventDefault()
      stopLoop()
      gpu.destroy()
      triggerFallback('webgl-context-lost')
    }

    const onThemeChange = () => {
      const theme = readTheme()
      applyThemeToView(view, theme)
      const [exp, blm] = lightSettings(theme, intensity)
      gpu.setLight(exp, blm)
      if (reducedMotion.matches) renderStill()
    }

    const onResize = () => {
      if (disposed) return
      try {
        syncSize()
        if (reducedMotion.matches || document.hidden) renderStill()
      } catch (error) {
        const message = error instanceof Error ? error.message : 'halation-resize-error'
        stopLoop()
        gpu.destroy()
        triggerFallback(message)
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopLoop()
      } else if (!reducedMotion.matches) {
        startLoop()
      }
    }

    const onReducedMotionChange = () => {
      if (reducedMotion.matches) {
        stopLoop()
        renderStill()
      } else {
        startLoop()
      }
    }

    // Drag-to-orbit strictly in stage mode
    const onPointerDown = (event: PointerEvent) => {
      if (intensity !== 'stage' || reducedMotion.matches) return
      dragging = true
      dragPointerId = event.pointerId
      dragLastX = event.clientX
      dragLastY = event.clientY
      canvas.setPointerCapture?.(event.pointerId)
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!dragging || event.pointerId !== dragPointerId) return
      const dx = event.clientX - dragLastX
      const dy = event.clientY - dragLastY
      dragLastX = event.clientX
      dragLastY = event.clientY
      targetYaw += dx * 0.0045
      targetTilt = clamp(targetTilt + dy * 0.0035, -0.55, 0.55)
    }

    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerId !== dragPointerId) return
      dragging = false
      dragPointerId = null
      if (canvas.hasPointerCapture?.(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId)
      }
    }

    const themeObserver = new MutationObserver(onThemeChange)
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })

    const resizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null
    resizeObserver?.observe(canvas)

    canvas.addEventListener('webglcontextlost', onContextLost)
    window.addEventListener('resize', onResize, { passive: true })
    document.addEventListener('visibilitychange', onVisibilityChange)
    reducedMotion.addEventListener('change', onReducedMotionChange)

    if (intensity === 'stage') {
      canvas.addEventListener('pointerdown', onPointerDown)
      canvas.addEventListener('pointermove', onPointerMove)
      canvas.addEventListener('pointerup', onPointerUp)
      canvas.addEventListener('pointercancel', onPointerUp)
    }

    if (!reducedMotion.matches && !document.hidden) {
      startLoop()
    }

    return () => {
      disposed = true
      stopLoop()
      themeObserver.disconnect()
      resizeObserver?.disconnect()
      canvas.removeEventListener('webglcontextlost', onContextLost)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      reducedMotion.removeEventListener('change', onReducedMotionChange)
      if (intensity === 'stage') {
        canvas.removeEventListener('pointerdown', onPointerDown)
        canvas.removeEventListener('pointermove', onPointerMove)
        canvas.removeEventListener('pointerup', onPointerUp)
        canvas.removeEventListener('pointercancel', onPointerUp)
      }
      gpu.destroy()
    }
  }, [failed, intensity])

  if (failed) return null

  return (
    <canvas
      ref={canvasRef}
      className={className ?? 'halation-canvas'}
      aria-hidden="true"
      style={{
        pointerEvents: intensity === 'stage' ? 'auto' : 'none',
        touchAction: intensity === 'stage' ? 'none' : undefined,
      }}
    />
  )
}
