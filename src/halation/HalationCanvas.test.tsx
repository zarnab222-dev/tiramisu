import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as gpuModule from './gpu'
import { HalationCanvas } from './HalationCanvas'

function stubMatchMedia(matches = false) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches,
      media: '(prefers-reduced-motion: reduce)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

describe('HalationCanvas', () => {
  beforeEach(() => {
    stubMatchMedia(false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('calls onFallback and renders nothing broken when WebGL2 is unavailable', async () => {
    const onFallback = vi.fn()
    const { container } = render(<HalationCanvas onFallback={onFallback} />)

    await waitFor(() => {
      expect(onFallback).toHaveBeenCalledWith('webgl2-unavailable')
    })
    expect(container.querySelector('canvas')).toBeNull()
  })

  it('calls onFallback when EXT_color_buffer_float is missing', async () => {
    const fakeGL = {
      RENDERER: 0x1f01,
      getExtension: vi.fn(() => null),
      getParameter: vi.fn(() => 'Mock GPU'),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      fakeGL as unknown as WebGL2RenderingContext,
    )

    const onFallback = vi.fn()
    const { container } = render(<HalationCanvas onFallback={onFallback} />)

    await waitFor(() => {
      expect(onFallback).toHaveBeenCalledWith('ext-color-buffer-float-unavailable')
    })
    expect(container.querySelector('canvas')).toBeNull()
  })

  it('calls onFallback when a software renderer is detected', async () => {
    const debugInfo = { UNMASKED_RENDERER_WEBGL: 0x9246 }
    const fakeGL = {
      RENDERER: 0x1f01,
      getExtension: vi.fn((name: string) => {
        if (name === 'EXT_color_buffer_float') return {}
        if (name === 'WEBGL_debug_renderer_info') return debugInfo
        return null
      }),
      getParameter: vi.fn(() => 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      fakeGL as unknown as WebGL2RenderingContext,
    )

    const onFallback = vi.fn()
    const { container } = render(<HalationCanvas onFallback={onFallback} />)

    await waitFor(() => {
      expect(onFallback).toHaveBeenCalledWith(expect.stringMatching(/^software-renderer:/))
    })
    expect(container.querySelector('canvas')).toBeNull()
  })

  it('mounts with aria-hidden, pointer-events none in ambient mode, and cleans up on unmount', () => {
    const destroy = vi.fn()
    vi.spyOn(gpuModule, 'createHalationGPU').mockReturnValue({
      ok: true,
      gpu: {
        renderer: 'Mock Hardware GPU',
        isSoftware: false,
        count: 32768,
        ticks: 0,
        reset: vi.fn(),
        resize: vi.fn(),
        step: vi.fn(),
        draw: vi.fn(),
        setLight: vi.fn(),
        destroy,
      },
    })

    const { container, unmount } = render(
      <HalationCanvas className="halation-layer" intensity="ambient" />,
    )
    const canvas = container.querySelector('canvas')
    expect(canvas).toHaveAttribute('aria-hidden', 'true')
    expect(canvas).toHaveClass('halation-layer')
    expect(canvas).toHaveStyle({ pointerEvents: 'none' })

    unmount()
    expect(destroy).toHaveBeenCalledTimes(1)
  })
})
