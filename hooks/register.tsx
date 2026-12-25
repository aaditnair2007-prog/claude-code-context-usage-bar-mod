import { atom, read, update } from 'claude-code'
import type {
  EngineInterface,
  Register,
  SessionContextUsage,
  SessionPromptCache,
  SessionRateLimit,
  Timer,
} from 'claude-code'

import type { MasterBarRewrite, MasterBarSnapshot, MasterBarWindow } from '../types'

const snapshot = atom({ plugin: 'master-bar', key: 'snapshot' } as const, null)
const now = atom({ plugin: 'master-bar', key: 'now' } as const, 0)
const rewrite = atom(
  { plugin: 'master-bar', key: 'rewrite' } as const,
  { phase: 'idle' } as MasterBarRewrite,
)

// ---------------------------------------------------------------------------
// Reading Claude Code's own figures (no model calls)
// ---------------------------------------------------------------------------

type Readings = {
  context: SessionContextUsage
  rateLimits: readonly SessionRateLimit[]
  promptCache?: SessionPromptCache
}

function windowOf(limits: readonly SessionRateLimit[], kind: string): MasterBarWindow | null {
  const limit = limits.find(l => l.kind === kind)
  if (!limit) return null
  const resetsAt = limit.resetsAt ? Date.parse(limit.resetsAt) : NaN

  return Number.isFinite(resetsAt)
    ? { percent: limit.percentUsed, resetsAt }
    : { percent: limit.percentUsed }
}

export function toSnapshot(r: Readings): MasterBarSnapshot {
  return {
    context: {
      percent: r.context.percent,
      tokens: r.context.tokens,
      window: r.context.window,
    },
    fiveHour: windowOf(r.rateLimits, 'five_hour'),
    sevenDay: windowOf(r.rateLimits, 'seven_day'),
    cache: r.promptCache
      ? { isWarm: r.promptCache.isWarm, expiresAt: r.promptCache.expiresAt, ttl: r.promptCache.ttl }
      : null,
  }
}

/** Minutes the cache stays warm, or null when it is cold. */
export function cacheMinutesLeft(cache: MasterBarSnapshot['cache'], at: number): number | null {
  if (!cache || !cache.isWarm || cache.expiresAt === undefined) return null
  const ms = cache.expiresAt - at
  if (ms <= 0) return null

  return Math.ceil(ms / 60_000)
}

export function shortDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h${String(minutes % 60).padStart(2, '0')}m`
  const days = Math.floor(hours / 24)

  return `${days}d${hours % 24}h`
}

function compactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`

  return String(n)
}

// ---------------------------------------------------------------------------
// Rings
// ---------------------------------------------------------------------------

type Level = 'ok' | 'warn' | 'high' | 'none'

function levelOf(percent: number | undefined): Level {
  if (percent === undefined) return 'none'
  if (percent >= 85) return 'high'
  if (percent >= 60) return 'warn'

  return 'ok'
}

const THEME_COLOR = { ok: 'success', warn: 'warning', high: 'error', none: 'inactive' } as const
const HEX_COLOR = { ok: '#3fb950', warn: '#d29922', high: '#f85149', none: '#8b949e' } as const

/** A one-cell ring for the terminal: empty, quarter, half, three quarters, full. */
export function ringGlyph(percent: number | undefined): string {
  if (percent === undefined) return '◌'
  const p = Math.min(100, Math.max(0, percent))
  if (p < 12.5) return '○'
  if (p < 37.5) return '◔'
  if (p < 62.5) return '◑'
  if (p < 87.5) return '◕'

  return '●'
}

/** A donut ring as SVG markup, for the desktop app and the other app surfaces. */
export function ringSvg(percent: number | undefined, label: string): string {
  const size = 28
  const stroke = 4
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const p = percent === undefined ? 0 : Math.min(100, Math.max(0, percent))
  const dash = ((p / 100) * c).toFixed(2)
  const color = HEX_COLOR[levelOf(percent)]
  const text = percent === undefined ? '–' : String(Math.round(p))

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<title>${label}</title>` +
    `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#8b949e" stroke-opacity="0.3" stroke-width="${stroke}"/>` +
    `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" ` +
    `stroke-linecap="round" stroke-dasharray="${dash} ${c.toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>` +
    `<text x="50%" y="50%" text-anchor="middle" dominant-baseline="central" ` +
    `font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="9" font-weight="600" fill="${color}">${text}</text>` +
    `</svg>`
  )
}

// ---------------------------------------------------------------------------
// Master prompt: the one place this mod calls a model
// ---------------------------------------------------------------------------

const REWRITE_RULES = `You rewrite a draft prompt that a person is about to send to Claude Code, an AI coding agent working in their project. Make it a stronger, more ambitious prompt that will get a markedly better result.

Do:
- Keep the person's intent, voice (first person, addressed to Claude) and language. Keep every concrete detail exactly: names, paths, numbers, quoted text, constraints, links.
- State the goal and why it matters, then the concrete deliverables.
- Raise the ambition: ask for a complete, polished, production-quality result rather than a minimal one, including the edge cases, tests or verification, and the follow-through a strong senior engineer would add unasked.
- Say what "done" looks like and how Claude should check its work before reporting back.
- Add structure (short sections or a numbered list) only where it helps; keep it as short as the task allows.

Do not:
- Answer, perform or comment on the task. You only rewrite the prompt.
- Invent facts about the project, files or tools that the draft (or the conversation, if you can see one) does not support. Where something important is unknown, have the prompt ask Claude to find out or to ask, rather than guessing.
- Add a preamble, explanation or sign-off.

Return the rewritten prompt and nothing else, inside <prompt></prompt> tags.`

export function extractPrompt(reply: string): string {
  const tagged = /<prompt>([\s\S]*?)<\/prompt>/i.exec(reply)
  let text = tagged?.[1] ?? reply
  text = text.trim()
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(text)

  return (fenced?.[1] ?? text).trim()
}

let inFlight: AbortController | undefined

async function masterPrompt($: EngineInterface): Promise<void> {
  const box = await $.prompt.read()
  const draft = box.text.trim()

  if (!draft) {
    $.ui.toast('Master prompt: type a draft in the prompt box first.')
    return
  }

  const controller = new AbortController()
  inFlight = controller
  await update($, rewrite, () => ({ phase: 'busy' }) as const)

  try {
    const usage = await $.session.usage()
    const isWarm = cacheMinutesLeft(toSnapshot(usage).cache, await $.clock.now()) !== null
    const wrapped = `<draft>\n${draft}\n</draft>`

    // With a warm cache, rewrite over the conversation so far: the API serves
    // that prefix from the cache, and the rewrite knows what you are working on.
    // With a cold cache, a standalone call avoids paying for the whole transcript.
    let reply = isWarm
      ? await $.model.fork(
          {
            prompt:
              `[Side request from the Master prompt button, not a new instruction. You have no tools: answer at once without acting on anything.]\n\n` +
              `${REWRITE_RULES}\n\nUse what you know of this conversation to make the prompt specific.\n\n${wrapped}`,
        })
      : null

    if (controller.signal.aborted) return

    if (!reply || (!reply.isAnswered && reply.reason === 'nothing-to-fork')) {
      reply = await $.model.complete(
        {
          model: await $.session.model(),
          system: REWRITE_RULES,
          prompt: wrapped,
          maxTokens: 4096,
        },
        { signal: controller.signal },
      )
    }

    if (controller.signal.aborted) return

    if (!reply.isAnswered) {
      if (reply.reason !== 'aborted') {
        $.ui.toast(`Master prompt failed (${reply.reason}). Your draft is unchanged.`)
      }
      await update($, rewrite, () => ({ phase: 'idle' }) as const)
      return
    }

    const better = extractPrompt(reply.text)
    const current = await $.prompt.read()

    if (!better) {
      $.ui.toast('Master prompt came back empty. Your draft is unchanged.')
      await update($, rewrite, () => ({ phase: 'idle' }) as const)
      return
    }

    if (current.text.trim() !== draft) {
      $.ui.toast('You edited the draft while it was being rewritten, so it was left as you typed it.')
      await update($, rewrite, () => ({ phase: 'idle' }) as const)
      return
    }

    const filled = await $.prompt.fill({ text: better, mode: 'replace' })

    if (!filled.isFilled) {
      $.ui.toast('Master prompt could not reach the prompt box. Your draft is unchanged.')
      await update($, rewrite, () => ({ phase: 'idle' }) as const)
      return
    }

    await update($, rewrite, () => ({ phase: 'done', previous: box.text }) as const)
  } catch (error) {
    $.ui.toast(`Master prompt failed: ${error instanceof Error ? error.message : String(error)}`)
    await update($, rewrite, () => ({ phase: 'idle' }) as const)
  } finally {
    if (inFlight === controller) inFlight = undefined
  }
}

async function undoRewrite($: EngineInterface): Promise<void> {
  const state = await read($, rewrite)
  if (state.phase !== 'done') return
  await $.prompt.fill({ text: state.previous, mode: 'replace' })
  await update($, rewrite, () => ({ phase: 'idle' }) as const)
}

async function cancelRewrite($: EngineInterface): Promise<void> {
  inFlight?.abort()
  inFlight = undefined
  await update($, rewrite, () => ({ phase: 'idle' }) as const)
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

let ticker: Timer | undefined

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    const usage = await $.session.usage()
    await update($, snapshot, () => toSnapshot(usage))
    const at = await $.clock.now()
    await update($, now, () => at)
    // A press of Master prompt from an earlier load can't still be running.
    await update($, rewrite, (state): MasterBarRewrite => (state.phase === 'busy' ? { phase: 'idle' } : state))

    ticker?.cancel()
    ticker = $.clock.every(30_000, () => {
      void $.clock.now().then(t => update($, now, () => t))
    })

    return result
  })

  // Claude Code pushes these after each turn and whenever a limit moves a point.
  on('session.measure', async ($, e, next) => {
    await update($, snapshot, () => toSnapshot(e))
    const at = await $.clock.now()
    await update($, now, () => at)

    return next(e)
  })

  // Once the prompt is sent, the Undo for the last rewrite no longer applies.
  on('prompt.submit', async ($, e, next) => {
    const state = await read($, rewrite)
    if (state.phase === 'done') await update($, rewrite, () => ({ phase: 'idle' }) as const)

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    ticker?.cancel()
    ticker = undefined
    inFlight?.abort()

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    const snap = await read($, snapshot)
    const at = (await read($, now)) || (await $.clock.now())
    const state = await read($, rewrite)
    const { Box, Text, Button } = $.ui.resolve(e)
    const isTerminal = e.surface === 'terminal'
    const isWide = e.props.bodyColumns >= 96

    const ctxPct = snap?.context.percent
    const meters: { key: string; name: string; percent: number | undefined; detail?: string }[] = [
      {
        key: 'context',
        name: 'Context',
        percent: ctxPct,
        detail:
          snap?.context.tokens !== undefined
            ? `${compactTokens(snap.context.tokens)}/${compactTokens(snap.context.window)}`
            : undefined,
      },
      {
        key: 'five-hour',
        name: '5h',
        percent: snap?.fiveHour?.percent,
        detail:
          snap?.fiveHour?.resetsAt !== undefined
            ? `resets ${shortDuration(snap.fiveHour.resetsAt - at)}`
            : undefined,
      },
      {
        key: 'seven-day',
        name: '7d',
        percent: snap?.sevenDay?.percent,
        detail:
          snap?.sevenDay?.resetsAt !== undefined
            ? `resets ${shortDuration(snap.sevenDay.resetsAt - at)}`
            : undefined,
      },
    ]

    const svgTable = isTerminal ? null : $.ui.resolve(e)
    const Svg = svgTable && 'Svg' in svgTable ? svgTable.Svg : null

    const ring = (m: (typeof meters)[number]) => {
      const pctText = m.percent === undefined ? '—' : `${Math.round(m.percent)}%`
      const alt = `${m.name} ${m.percent === undefined ? 'no reading yet' : `${pctText} used`}`
      const color = THEME_COLOR[levelOf(m.percent)]

      return (
        <Box key={m.key} gap={1} alignItems="center">
          {Svg ? (
            <Svg source={ringSvg(m.percent, alt)} alt={alt} width={22} height={22} />
          ) : (
            <Text color={color}>{ringGlyph(m.percent)}</Text>
          )}
          <Text>
            {m.name} <Text color={color} bold>{pctText}</Text>
            {isWide && m.detail ? <Text dimColor> {m.detail}</Text> : null}
          </Text>
        </Box>
      )
    }

    const minutes = cacheMinutesLeft(snap?.cache ?? null, at)
    const cache =
      minutes !== null ? (
        <Text>
          <Text color="success">●</Text> Cache <Text color="success" bold>warm</Text>{' '}
          <Text dimColor>{minutes}m left</Text>
        </Text>
      ) : (
        <Text>
          <Text color="suggestion">○</Text> Cache <Text color="suggestion" bold>cold</Text>
        </Text>
      )

    const actions =
      state.phase === 'busy' ? (
        <Box gap={1} alignItems="center">
          <Text color="claude">✦ Rewriting…</Text>
          <Button key="cancel" label="Cancel" hotkey="c" onPress={() => cancelRewrite($)} />
        </Box>
      ) : (
        <Box gap={1} alignItems="center">
          <Button
            key="master"
            label="✦ Master prompt"
            hotkey="m"
            variant="primary"
            onPress={() => masterPrompt($)}
          />
          {state.phase === 'done' ? (
            <Button key="undo" label="Undo" hotkey="u" dimColor onPress={() => undoRewrite($)} />
          ) : null}
        </Box>
      )

    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={3} alignItems="center">
        {meters.map(ring)}
        {cache}
        {actions}
      </Box>
    )
  })
}
