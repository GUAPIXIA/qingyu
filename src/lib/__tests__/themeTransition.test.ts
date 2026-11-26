import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetThemeTransitionForTest,
  applyThemeToDocument,
  getMaxRadiusToCorners,
  getThemeTransitionOrigin,
  switchThemeWithTransition,
} from '../themeTransition'

interface MockTransitionControl {
  transition: {
    ready: Promise<void>
    finished: Promise<void>
    updateCallbackDone: Promise<void>
    skipTransition: ReturnType<typeof vi.fn>
  }
  resolveReady: () => void
  rejectReady: (err?: unknown) => void
  resolveFinished: () => void
  rejectFinished: (err?: unknown) => void
}

function createMockViewTransition(): MockTransitionControl {
  let resolveReady!: () => void
  let rejectReady!: (err?: unknown) => void
  let resolveFinished!: () => void
  let rejectFinished!: (err?: unknown) => void

  const ready = new Promise<void>((res, rej) => {
    resolveReady = res
    rejectReady = rej
  })
  const finished = new Promise<void>((res, rej) => {
    resolveFinished = res
    rejectFinished = rej
  })

  const transition = {
    ready,
    finished,
    updateCallbackDone: Promise.resolve(),
    skipTransition: vi.fn(() => {
      rejectReady(new DOMException('Transition skipped', 'AbortError'))
      rejectFinished(new DOMException('Transition skipped', 'AbortError'))
    }),
  }

  return { transition, resolveReady, rejectReady, resolveFinished, rejectFinished }
}

function mockMatchMedia(opts: { dark?: boolean; reducedMotion?: boolean } = {}) {
  const { dark = false, reducedMotion = false } = opts
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion')
        ? reducedMotion
        : query.includes('prefers-color-scheme: dark')
          ? dark
          : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('themeTransition', () => {
  const originalStartViewTransition = (document as unknown as { startViewTransition?: unknown }).startViewTransition
  const originalAnimate = document.documentElement.animate
  const originalMatchMedia = window.matchMedia
  const originalInnerWidth = window.innerWidth
  const originalInnerHeight = window.innerHeight

  beforeEach(() => {
    _resetThemeTransitionForTest()
    document.documentElement.className = ''
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1200 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 800 })
    mockMatchMedia({ dark: false, reducedMotion: false })
  })

  afterEach(() => {
    _resetThemeTransitionForTest()
    document.documentElement.className = ''
    if (originalStartViewTransition === undefined) {
      delete (document as unknown as { startViewTransition?: unknown }).startViewTransition
    } else {
      Object.defineProperty(document, 'startViewTransition', {
        configurable: true,
        writable: true,
        value: originalStartViewTransition,
      })
    }
    document.documentElement.animate = originalAnimate
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    })
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalInnerWidth })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: originalInnerHeight })
  })

  it('calculates max radius to the farthest viewport corner', () => {
    expect(getMaxRadiusToCorners(100, 50, 1200, 800)).toBeCloseTo(Math.hypot(1100, 750))
    expect(getMaxRadiusToCorners(600, 400, 1200, 800)).toBeCloseTo(Math.hypot(600, 400))
  })

  it('uses pointer click coordinates for mouse events and button center for keyboard triggers', () => {
    const button = document.createElement('button')
    button.getBoundingClientRect = () =>
      ({ left: 100, top: 20, width: 40, height: 30, right: 140, bottom: 50, x: 100, y: 20, toJSON: () => ({}) }) as DOMRect

    expect(getThemeTransitionOrigin({ clientX: 112, clientY: 33, detail: 1, currentTarget: button })).toEqual({
      x: 112,
      y: 33,
    })

    expect(getThemeTransitionOrigin({ clientX: 0, clientY: 0, detail: 0, currentTarget: button })).toEqual({
      x: 120,
      y: 35,
    })
  })

  it('animates ::view-transition-new(root) clip-path for both light->dark and dark->light', async () => {
    const animateMock = vi.fn().mockReturnValue({ cancel: vi.fn() })
    document.documentElement.animate = animateMock as unknown as typeof document.documentElement.animate

    const controls: MockTransitionControl[] = []
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: vi.fn((cb: () => void) => {
        cb()
        const ctrl = createMockViewTransition()
        controls.push(ctrl)
        return ctrl.transition
      }),
    })

    // 1) light -> dark
    applyThemeToDocument('light')
    let theme = 'light'
    switchThemeWithTransition({
      nextTheme: 'dark',
      applyState: () => {
        theme = 'dark'
      },
      event: { clientX: 1150, clientY: 15, detail: 1 },
    })

    expect(theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(true)

    controls[0].resolveReady()
    await flushMicrotasks()

    const expectedRadius1 = Math.hypot(1150, 785)
    expect(animateMock).toHaveBeenNthCalledWith(
      1,
      {
        clipPath: [
          'circle(0px at 1150px 15px)',
          `circle(${expectedRadius1}px at 1150px 15px)`,
        ],
      },
      {
        duration: 400,
        easing: 'ease-out',
        pseudoElement: '::view-transition-new(root)',
      },
    )

    controls[0].resolveFinished()
    await flushMicrotasks()
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false)

    // 2) dark -> light
    switchThemeWithTransition({
      nextTheme: 'light',
      applyState: () => {
        theme = 'light'
      },
      event: { clientX: 200, clientY: 300, detail: 1 },
    })

    expect(theme).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    controls[1].resolveReady()
    await flushMicrotasks()

    const expectedRadius2 = Math.hypot(1000, 500)
    expect(animateMock).toHaveBeenNthCalledWith(
      2,
      {
        clipPath: [
          'circle(0px at 200px 300px)',
          `circle(${expectedRadius2}px at 200px 300px)`,
        ],
      },
      expect.objectContaining({
        duration: 400,
        easing: 'ease-out',
        pseudoElement: '::view-transition-new(root)',
      }),
    )

    controls[1].resolveFinished()
    await flushMicrotasks()
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false)
  })

  it('handles rapid consecutive clicks by skipping active transition and committing directly without overlap', async () => {
    const cancelFirstAnimation = vi.fn()
    const animateMock = vi.fn().mockReturnValue({ cancel: cancelFirstAnimation })
    document.documentElement.animate = animateMock as unknown as typeof document.documentElement.animate

    const controls: MockTransitionControl[] = []
    const startMock = vi.fn((cb: () => void) => {
      cb()
      const ctrl = createMockViewTransition()
      controls.push(ctrl)
      return ctrl.transition
    })
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: startMock,
    })

    applyThemeToDocument('dark')
    let theme: 'light' | 'dark' = 'dark'

    // First click: dark -> light starts ViewTransition
    switchThemeWithTransition({
      nextTheme: 'light',
      applyState: () => {
        theme = 'light'
      },
      event: { clientX: 100, clientY: 100, detail: 1 },
    })
    controls[0].resolveReady()
    await flushMicrotasks()
    expect(startMock).toHaveBeenCalledTimes(1)

    // Rapid second click before first finishes: skips first transition and commits directly
    switchThemeWithTransition({
      nextTheme: 'dark',
      applyState: () => {
        theme = 'dark'
      },
      event: { clientX: 120, clientY: 100, detail: 1 },
    })

    expect(cancelFirstAnimation).toHaveBeenCalledTimes(1)
    expect(controls[0].transition.skipTransition).toHaveBeenCalledTimes(1)
    expect(startMock).toHaveBeenCalledTimes(1)
    expect(theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false)

    // Rapid third click inside cooldown also commits directly without overlapping ViewTransition
    switchThemeWithTransition({
      nextTheme: 'light',
      applyState: () => {
        theme = 'light'
      },
      event: { clientX: 120, clientY: 100, detail: 1 },
    })
    expect(startMock).toHaveBeenCalledTimes(1)
    expect(theme).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)

    await flushMicrotasks()
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false)
  })

  it('falls back immediately when startViewTransition is unavailable or reduced motion is enabled', () => {
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition
    applyThemeToDocument('dark')

    let theme = 'dark'
    switchThemeWithTransition({
      nextTheme: 'light',
      applyState: () => {
        theme = 'light'
      },
    })
    expect(theme).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false)

    // With API available but prefers-reduced-motion: reduce
    const startMock = vi.fn()
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: startMock,
    })
    mockMatchMedia({ dark: false, reducedMotion: true })

    switchThemeWithTransition({
      nextTheme: 'dark',
      applyState: () => {
        theme = 'dark'
      },
    })
    expect(startMock).not.toHaveBeenCalled()
    expect(theme).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('skips animation when resolved theme does not change (e.g. dark -> system on dark OS)', () => {
    const startMock = vi.fn()
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: startMock,
    })
    mockMatchMedia({ dark: true, reducedMotion: false })
    applyThemeToDocument('dark')

    let theme = 'dark'
    switchThemeWithTransition({
      nextTheme: 'system',
      applyState: () => {
        theme = 'system'
      },
    })

    expect(startMock).not.toHaveBeenCalled()
    expect(theme).toBe('system')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('commits final theme and cleans up when startViewTransition throws', () => {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: vi.fn(() => {
        throw new Error('ViewTransition failed')
      }),
    })
    applyThemeToDocument('dark')

    let theme = 'dark'
    switchThemeWithTransition({
      nextTheme: 'light',
      applyState: () => {
        theme = 'light'
      },
    })

    expect(theme).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('theme-transitioning')).toBe(false)
  })
})
