import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AmbientCanvas } from './AmbientCanvas'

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

function createFake2DContext() {
  const gradient = { addColorStop: vi.fn() }
  return new Proxy({} as CanvasRenderingContext2D, {
    get(target, property) {
      if (property in target) return Reflect.get(target, property)
      if (property === 'createRadialGradient') return vi.fn(() => gradient)
      if (
        property === 'fillStyle' ||
        property === 'strokeStyle' ||
        property === 'lineCap' ||
        property === 'lineJoin'
      ) {
        return ''
      }
      if (property === 'lineWidth' || property === 'globalAlpha') return 1
      return vi.fn()
    },
    set(target, property, value) {
      Reflect.set(target, property, value)
      return true
    },
  })
}

describe('AmbientCanvas', () => {
  beforeEach(() => {
    stubMatchMedia(false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('mounts a native decorative canvas with aria-hidden on wrapper and canvas', () => {
    const fakeCtx = createFake2DContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeCtx)

    const { container } = render(<AmbientCanvas variant="reader" />)
    const wrapper = container.firstElementChild
    const canvas = container.querySelector('canvas')

    expect(wrapper).toHaveAttribute('aria-hidden', 'true')
    expect(wrapper).toHaveClass('ambient-canvas')
    expect(canvas).toHaveAttribute('aria-hidden', 'true')
  })

  it('renders a serene still composition under prefers-reduced-motion without starting a loop', () => {
    stubMatchMedia(true)
    const fakeCtx = createFake2DContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fakeCtx)
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame')

    const { container } = render(<AmbientCanvas variant="search" samplePulse={() => 0.8} />)
    expect(container.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true')
    expect(rafSpy).not.toHaveBeenCalled()
  })

  it('handles unavailable 2D canvas context gracefully', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)

    const { container } = render(<AmbientCanvas variant="reader" />)
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true')
  })
})
