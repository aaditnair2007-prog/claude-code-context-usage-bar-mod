import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionUsage } from 'claude-code'

const NOW = Date.parse('2026-12-07T12:00:00Z')

const BAND = {
  plugin: 'master-bar',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const SURFACES = ['terminal', 'desktop'] as const

function usage(overrides: Partial<SessionUsage> = {}): SessionUsage {
  return {
    startedAt: NOW - 3_600_000,
    context: { tokens: 84_000, window: 200_000, percent: 42 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 67.5, resetsAt: new Date(NOW + 2 * 3_600_000 + 10 * 60_000).toISOString() },
      { kind: 'seven_day', percentUsed: 91, resetsAt: new Date(NOW + 3 * 86_400_000).toISOString() },
    ],
    promptCache: { isWarm: true, expiresAt: NOW + 45 * 60_000, ttl: '1h' },
    ...overrides,
  }
}

type World = {
  box: { text: string }
  fills: string[]
  toasts: string[]
  modelCalls: { kind: 'fork' | 'complete'; prompt: string }[]
  reply: string
  forkResult?: unknown
}

/** The engine beneath the mod: usage, the prompt box, the model and toasts. */
async function boot(
  $: Engine,
  on: On,
  current: SessionUsage,
  before?: (world: World) => void,
) {
  const clock = mock.clock(on, { now: NOW })
  const world: World = { box: { text: '' }, fills: [], toasts: [], modelCalls: [], reply: '' }
  let live = current

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: live }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('prompt.read', () => ({ value: { text: world.box.text, cursor: world.box.text.length } }))
  on('prompt.fill', (_, e) => {
    world.fills.push(e.text)
    world.box.text = e.text

    return { isFilled: true }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }) as never)
  on('ui.toast', (_, e) => {
    world.toasts.push(String((e as { text?: string }).text ?? ''))

    return { value: undefined }
  })
  on('model.fork', (_, e) => {
    world.modelCalls.push({ kind: 'fork', prompt: e.prompt })

    return { value: (world.forkResult ?? { isAnswered: true, text: world.reply, usage: ZERO }) as never }
  })
  on('model.complete', (_, e) => {
    world.modelCalls.push({ kind: 'complete', prompt: String(e.prompt) })

    return { value: { isAnswered: true, text: world.reply, usage: ZERO } }
  })

  before?.(world)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const measure = async (next: SessionUsage) => {
    live = next
    await $.session.measure({
      context: next.context,
      rateLimits: next.rateLimits,
      promptCache: next.promptCache,
      changed: ['context', 'rateLimits', 'promptCache'],
    })
  }

  return { clock, world, measure }
}

const ZERO = {
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
}

describe('the bar', () => {
  test('draws the three rings and a warm cache on every surface', async ($, on) => {
    const { world } = await boot($, on, usage())

    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })

      expect(await ui.find({ type: 'Text', text: /Context.*42%/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /84k\/200k/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /5h.*68%/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /resets 2h10m/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /7d.*91%/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /Cache.*warm.*45m left/ })).toBeDefined()
      expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()

      if (surface === 'desktop') {
        expect((await ui.findAll({ type: 'Svg' })).length).toBe(3)
      } else {
        expect(await ui.find({ type: 'Text', text: '◑' })).toBeDefined()
      }

      await ui.unmount()
    }

    // Drawing and measuring never call a model.
    expect(world.modelCalls.length).toBe(0)
  })

  test('counts the cache down and goes cold once it expires', async ($, on) => {
    const { clock } = await boot($, on, usage())
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

    await clock.advance(30 * 60_000)
    expect(await ui.find({ type: 'Text', text: /15m left/ })).toBeDefined()

    await clock.advance(16 * 60_000)
    expect(await ui.find({ type: 'Text', text: /Cache.*cold/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /warm/ })).toBeUndefined()
    await ui.unmount()
  })

  test('follows the figures Claude Code pushes after a turn', async ($, on) => {
    const { measure } = await boot($, on, usage({ promptCache: undefined }))
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

    expect(await ui.find({ type: 'Text', text: /Cache.*cold/ })).toBeDefined()

    await measure(
      usage({
        context: { tokens: 180_000, window: 200_000, percent: 90 },
        promptCache: { isWarm: true, expiresAt: NOW + 60 * 60_000, ttl: '1h' },
      }),
    )

    expect(await ui.find({ type: 'Text', text: /Context.*90%/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /60m left/ })).toBeDefined()
    await ui.unmount()
  })

  test('shows a dash where there is no reading yet (an API key, a fresh session)', async ($, on) => {
    await boot(
      $,
      on,
      usage({ context: { window: 200_000 }, rateLimits: [], promptCache: undefined }),
    )

    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      expect(await ui.find({ type: 'Text', text: /Context.*—/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /5h.*—/ })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: /7d.*—/ })).toBeDefined()
      await ui.unmount()
    }
  })

  test('yields to a survey', async ($, on) => {
    await boot($, on, usage(), () =>
      on('ui.render', ($, e) => {
        const { Text } = $.ui.resolve(e)

        return <Text>survey</Text>
      }),
    )
    const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true }, surface: 'terminal' })
    expect(await ui.find({ type: 'Button', key: 'master' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: 'survey' })).toBeDefined()
    await ui.unmount()
  })
})

describe('Master prompt', () => {
  test('rewrites the draft over the conversation while the cache is warm, and Undo puts it back', async ($, on) => {
    const { world } = await boot($, on, usage())
    world.box.text = 'add dark mode'
    world.reply = 'Sure!\n<prompt>Add a complete dark mode to the app, with tests.</prompt>'

    for (const surface of SURFACES) {
      world.box.text = 'add dark mode'
      world.fills = []
      world.modelCalls = []
      const ui = await $.ui.mount({ ...BAND, surface })

      await ui.press({ key: 'master' })

      expect(world.modelCalls.length).toBe(1)
      expect(world.modelCalls[0]?.kind).toBe('fork')
      expect(world.modelCalls[0]?.prompt).toContain('<draft>\nadd dark mode\n</draft>')
      expect(world.box.text).toBe('Add a complete dark mode to the app, with tests.')
      expect(await ui.find({ type: 'Button', key: 'undo' })).toBeDefined()

      await ui.press({ key: 'undo' })
      expect(world.box.text).toBe('add dark mode')
      expect(await ui.find({ type: 'Button', key: 'undo' })).toBeUndefined()
      await ui.unmount()
    }
  })

  test('uses a standalone call when the cache is cold', async ($, on) => {
    const { world } = await boot($, on, usage({ promptCache: undefined }))
    world.box.text = 'fix the flaky test'
    world.reply = '<prompt>Find and fix the root cause of the flaky test.</prompt>'
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

    await ui.press({ key: 'master' })

    expect(world.modelCalls.map(c => c.kind)).toEqual(['complete'])
    expect(world.box.text).toBe('Find and fix the root cause of the flaky test.')
    await ui.unmount()
  })

  test('falls back to a standalone call when there is nothing to fork yet', async ($, on) => {
    const { world } = await boot($, on, usage(), w => {
      w.forkResult = { isAnswered: false, reason: 'nothing-to-fork', usage: ZERO }
    })
    world.box.text = 'write docs'
    world.reply = '<prompt>Write thorough docs.</prompt>'
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

    await ui.press({ key: 'master' })

    expect(world.modelCalls.map(c => c.kind)).toEqual(['fork', 'complete'])
    expect(world.box.text).toBe('Write thorough docs.')
    await ui.unmount()
  })

  test('an empty draft makes no model call', async ($, on) => {
    const { world } = await boot($, on, usage())
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })

    await ui.press({ key: 'master' })

    expect(world.modelCalls.length).toBe(0)
    expect(world.fills.length).toBe(0)
    expect(world.toasts.some(t => /type a draft/.test(t))).toBe(true)
    await ui.unmount()
  })

  test('a failed call leaves the draft as it was', async ($, on) => {
    const { world } = await boot($, on, usage(), w => {
      w.forkResult = { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: ZERO }
    })
    world.box.text = 'refactor auth'
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

    await ui.press({ key: 'master' })

    expect(world.box.text).toBe('refactor auth')
    expect(world.fills.length).toBe(0)
    expect(world.toasts.some(t => /unchanged/.test(t))).toBe(true)
    expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
    await ui.unmount()
  })
})
