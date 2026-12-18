/**
 * dsh-write-gate — Host half.
 *
 * One `tools/pre-execute` waterfall listener sits in front of the file-writing tools and
 * turns them into an approval question. The decision logic lives in `host/gate.ts`; this
 * module only adapts it to Cordis and to the platform's approval seam.
 *
 * The listener never denies on its own: it asks, and the approval seam decides. It stands
 * aside instead of failing closed when asking cannot reach a human — no seam, no agent, or
 * an approval policy of `never` (which the seam turns into a silent rejection, not a prompt).
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_DETAIL_CHARS, DEFAULT_PREVIEW_CHARS, DEFAULT_TOOLS } from './shared'
import { detailBudget, planGate, previewBudget, resolvePolicy } from './host/gate'
import type { GateConfig } from './host/gate'
import { enrichPreview } from './host/enrich'
import type { PreviewReader } from './host/enrich'
import { SessionLedger, grantKey } from './host/ledger'
import type { AuditEvent, CallMeta } from './host/ledger'
import { resolveGrantBinding } from './host/grant-binding'
import type { WorkingDirectorySeam } from './host/grant-binding'
import { WriteGateService } from './host/remote'
import type { StatusSource } from './host/remote'
import type { GatePlan, PreviewDetail } from './shared'

/** Persisted settings. Order here is the order in the settings form. */
export const Config = z.object({
  enabled: z.boolean().default(false).volatile(),
  tools: z.array(z.string()).default([...DEFAULT_TOOLS]).volatile(),
  allowPaths: z.array(z.string()).default([]).volatile(),
  previewChars: z.number().min(80).max(4000).default(DEFAULT_PREVIEW_CHARS).volatile(),
  detailChars: z.number().min(400).max(20000).default(DEFAULT_DETAIL_CHARS).volatile(),
  rememberApprovals: z.boolean().default(false).volatile(),
})

/** The approval seam's localized text; plain strings stay verbatim when resolved. */
type LocalizedText = string | { readonly en: string; readonly [locale: string]: string }

/** One tool execution as handed to `tools/pre-execute`. */
interface ToolExecution {
  /** Tool name, for example `write`. */
  readonly name: string
  /** Frozen JSON arguments. */
  readonly arguments?: unknown
  /** Agent that owns the call; absent in automation paths. */
  readonly agent?: unknown
  /** Cancellation lifetime of the call. */
  readonly signal?: AbortSignal
  /** Correlation id the audit pair carries; absent on some automation paths. */
  readonly callId?: unknown
}

/** Waterfall decision. `ask` routes through the platform approval seam. */
interface GateDecision {
  readonly kind: 'allow' | 'deny' | 'cancel' | 'ask'
  readonly reason?: string
  readonly displayReason?: LocalizedText
}

type Next = () => Promise<GateDecision>
type Listener = (exec: ToolExecution, next: Next) => Promise<GateDecision>
type On = (event: string, listener: Listener, options?: { prepend?: boolean }) => () => void

/** Plain observation listener (`session/event` and friends). */
type EventListener = (session: unknown, event: AuditEvent) => void
type EventOn = (event: string, listener: EventListener) => () => void

/** Session lifecycle listener (`session/disposed`). */
type LifecycleListener = (session: unknown) => void
type LifecycleOn = (event: string, listener: LifecycleListener) => () => void

/** The slice of `ctx.fs` (`dsh-fs`) this plugin reads. */
interface FsSeam {
  resolve(path: string, options?: { readonly cwd?: string; readonly signal?: AbortSignal }): Promise<unknown>
  stat(target: unknown, signal?: AbortSignal): Promise<{ readonly type: string; readonly size?: number } | undefined>
  readText(target: unknown, signal?: AbortSignal): Promise<string>
}

/** Files above this size are not diffed; the cheap preview stands. */
const MAX_READ_BYTES = 96 * 1024

/** The slice of `ctx.approval` (`dsh-user-approval`) this plugin reads. */
interface ApprovalSeam {
  /** Service-level default for sessions that never logged a `approval/policy` event. */
  readonly config?: { readonly policy?: 'ask' | 'never' }
  /** Last policy this session logged, or `undefined` without an override. */
  overrideOf?(session: unknown): 'ask' | 'never' | undefined
}

/** Read the composed approval seam, if this profile mounts one. */
function approvalSeam(ctx: Context): ApprovalSeam | undefined {
  try {
    return ctx.get('approval') as ApprovalSeam | undefined
  } catch {
    return undefined
  }
}

/**
 * Why an approval prompt can or cannot reach the user for one call.
 *
 * The distinction matters: a structural absence (no seat, no routable session, the user set
 * the policy to `never`) keeps the historical allow, but the trail and the status surface
 * must say so; a runtime failure reading the policy is fail-closed instead.
 */
export type ApprovalAvailability =
  | { readonly kind: 'ask' }
  | { readonly kind: 'degraded'; readonly reason: 'no-approval-seat' | 'no-agent' | 'policy-never' }
  | { readonly kind: 'failure'; readonly reason: 'policy-error'; readonly message: string }

/**
 * Classify the approval seat for one call.
 * @param ctx - plugin context.
 * @param agent - agent that owns the call.
 * @returns `ask` when a prompt can reach the user, `degraded` for structural gaps, `failure`
 *   when reading the policy threw.
 */
export function approvalAvailability(ctx: Context, agent: unknown): ApprovalAvailability {
  const seam = approvalSeam(ctx)
  if (seam === undefined) return { kind: 'degraded', reason: 'no-approval-seat' }
  const session = sessionOf(agent)
  if (session === undefined) return { kind: 'degraded', reason: 'no-agent' }
  try {
    // Folding matches the seam: session override, then service default.
    const policy = seam.overrideOf?.(session) ?? seam.config?.policy ?? 'ask'
    return policy === 'never' ? { kind: 'degraded', reason: 'policy-never' } : { kind: 'ask' }
  } catch (error) {
    return { kind: 'failure', reason: 'policy-error', message: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Fail-closed decision: the write is refused with localized text when the approval policy
 * cannot be read. Returning `deny` means the tool body never runs.
 * @param message - diagnostic detail for the log.
 */
function policyFailure(message: string): GateDecision {
  return {
    kind: 'deny',
    reason: `write-gate: approval policy unreadable (${message})`,
    displayReason: {
      en: 'Write gate: the approval policy could not be read, so this write was refused.',
      zh: '写入闸门:无法读取审批策略,已拒绝本次写入。',
    },
  }
}

/** Localized one-line card title. */
interface SummaryText {
  /** English copy, also the fallback every other locale resolves through. */
  readonly en: string
  /** Chinese copy. */
  readonly zh: string
}

/**
 * Append this gate's text to an ask another listener already raised, keeping that ask's
 * reason and identity. Only locales the downstream listener supplied are extended: adding
 * a locale it never wrote would make the resolver pick ours and hide its reason.
 * @param downstream - the ask the rest of the waterfall returned.
 * @param preview - this gate's localized text.
 * @returns the same ask carrying both texts.
 */
function mergeAsk(downstream: GateDecision, preview: SummaryText): GateDecision {
  const current: Record<string, string> =
    typeof downstream.displayReason === 'string'
      ? { en: downstream.displayReason }
      : { ...(downstream.displayReason ?? { en: '' }) }
  const merged: Record<string, string> = {}
  for (const key of Object.keys(current)) {
    const extra = key === 'zh' ? preview.zh : preview.en
    merged[key] = [current[key] ?? '', extra].filter((part) => part !== '').join('\n\n')
  }
  if (Object.keys(merged).length === 0) merged.en = preview.en
  // Every key came from the downstream payload, which the seam already localized.
  return { ...downstream, displayReason: merged as unknown as LocalizedText }
}

/** The session object an agent is bound to, when the call is routed through one. */
function sessionOf(agent: unknown): object | undefined {
  if (agent === null || typeof agent !== 'object') return undefined
  const session = (agent as { readonly session?: unknown }).session
  return session !== null && typeof session === 'object' ? session : undefined
}

/** The correlation id used by the approval audit pair. */
function callIdOf(exec: ToolExecution): string | undefined {
  return typeof exec.callId === 'string' && exec.callId !== '' ? exec.callId : undefined
}

/** Read one service without letting a scope lookup failure escape. */
function service<T>(ctx: Context, name: string): T | undefined {
  try {
    return ctx.get(name) as T | undefined
  } catch {
    return undefined
  }
}

/** Tool arguments as a plain record. */
function asArgs(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/**
 * A bounded file reader over `ctx.fs`, rooted at the session working directory.
 * @param ctx - plugin context.
 * @param agent - agent that owns the call.
 * @returns the reader, or `undefined` when this profile mounts no filesystem.
 */
function readerFor(ctx: Context, agent: unknown): PreviewReader | undefined {
  const fs = service<FsSeam>(ctx, 'fs')
  const directory = service<WorkingDirectorySeam>(ctx, 'workingDirectory')
  if (fs === undefined || directory === undefined || agent === undefined) return undefined
  return {
    async read(path, signal) {
      const cwd = await directory.ensure(agent, signal)
      const target = await fs.resolve(path, { cwd, signal })
      const info = await fs.stat(target, signal)
      // `undefined` from `stat` means the target does not exist: a `write` may be creating it,
      // so report `null` (empty content) rather than "cannot read".
      if (info === undefined) return null
      if (info.type !== 'file') return undefined
      if ((info.size ?? 0) > MAX_READ_BYTES) return undefined
      return await fs.readText(target, signal)
    },
  }
}

/** Tally additions, removals and hunks across one preview. */
function tally(hunks: PreviewDetail['hunks'], truncated: boolean): { hunks: number; add: number; del: number; truncated: boolean } {
  let add = 0
  let del = 0
  for (const hunk of hunks ?? []) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') add += 1
      else if (line.kind === 'del') del += 1
    }
  }
  return { hunks: hunks?.length ?? 0, add, del, truncated }
}

/** `+3 -1`, dropping a zero side; `atLeast` supplies words for a count cut short by the budget. */
function countText(atLeast: string, add: number, del: number): string {
  const parts = [add > 0 ? `+${String(add)}` : '', del > 0 ? `\u2212${String(del)}` : ''].filter((part) => part !== '')
  return parts.length === 0 ? '' : `${atLeast}${parts.join(' ')}`
}

/** Localized verb per gated tool; a tool this gate does not know keeps its own name. */
const TOOL_VERBS: Readonly<Record<string, SummaryText>> = {
  write: { en: 'Write', zh: '写入' },
  edit: { en: 'Edit', zh: '编辑' },
  apply_patch: { en: 'Patch', zh: '补丁' },
}

/**
 * The verb that opens the card title.
 * @param tool - tool name from the call.
 */
function verbOf(tool: string): SummaryText {
  const known = TOOL_VERBS[tool]
  if (known !== undefined) return known
  return { en: tool === '' ? '' : tool.charAt(0).toUpperCase() + tool.slice(1), zh: tool }
}

/**
 * One-line card title in both shipped locales: what is about to happen and how big it is.
 *
 * The title is the first thing a user reads in the approval card, so it is written as a
 * sentence, not a log line: `Edit src/lib/auth.ts · +7 −2`. The gate's own name is not
 * repeated there — the card already says who is asking. The title must never contain a
 * newline (the platform renders it at 15px without preserving them), and a truncated
 * preview reports its counts as a floor.
 *
 * @param plan - the policy decision for this call.
 * @param detail - enriched preview; `hunks` may be empty when enrichment failed.
 */
export function summarize(plan: GatePlan, detail: PreviewDetail): SummaryText {
  const counts = tally(detail.hunks, detail.truncated === true)
  const files = plan.files ?? []
  const single = files.length > 0 ? files[0] : plan.path
  const many = files.length > 1
  // When the budget cut the body short, say how many of the touched files the diff still
  // shows: a truncated multi-file patch can hide whole files while the approval applies all.
  const shownFiles = new Set<string>()
  for (const hunk of detail.hunks ?? []) {
    if (hunk.path !== undefined && hunk.path !== '') shownFiles.add(hunk.path)
  }
  const shown = Math.min(shownFiles.size, files.length)
  const cut = counts.truncated
  const target = many ? `${String(files.length)} files${cut ? ` (${String(shown)} shown)` : ''}` : single
  const targetZh = many ? `${String(files.length)} 个文件${cut ? `(已显示 ${String(shown)} 个)` : ''}` : single
  // Never a bare `≥`: the approval title is the first (and sometimes only) line the user
  // reads, so the truncation is stated in words, in the title itself.
  const size = countText(cut ? 'at least ' : '', counts.add, counts.del)
  const sizeZh = countText(cut ? '至少 ' : '', counts.add, counts.del)
  const cutEn = cut ? ' · preview cut' : ''
  const cutZh = cut ? ' · 预览已截断' : ''
  const verb = verbOf(plan.tool)
  const head = (word: string, name: string | undefined): string => (name === undefined || name === '' ? word : `${word} ${name}`)

  if (counts.hunks === 0) {
    // Enrichment failed (no reader, unreadable target, ambiguous edit): say so instead of
    // silently showing a bare tool name, and never fall back to multi-line preview text.
    return { en: `${head(verb.en, target)} · preview only${cutEn}`, zh: `${head(verb.zh, targetZh)} · 仅预览${cutZh}` }
  }
  const tail = size === '' ? '' : ` · ${size}`
  const tailZh = sizeZh === '' ? '' : ` · ${sizeZh}`
  return { en: `${head(verb.en, target)}${tail}${cutEn}`, zh: `${head(verb.zh, targetZh)}${tailZh}${cutZh}` }
}

/**
 * Build the approval detail: the diff-enriched preview when the target is readable,
 * otherwise the cheap preview from `planGate`. Never throws — a preview is not worth
 * failing a call.
 * @param ctx - plugin context.
 * @param exec - the tool execution being gated.
 * @param plan - the policy decision for this call.
 * @param textBudget - character budget for the plain-text preview.
 * @param hunkBudget - character budget for the structured hunks.
 */
async function describe(
  ctx: Context,
  exec: ToolExecution,
  plan: GatePlan,
  textBudget: number,
  hunkBudget: number,
): Promise<PreviewDetail> {
  try {
    const detail = await enrichPreview(
      { tool: exec.name, args: asArgs(exec.arguments), path: plan.path, budget: textBudget, detailBudget: hunkBudget, signal: exec.signal },
      { reader: readerFor(ctx, exec.agent) },
    )
    if (detail === null) return { text: plan.displayReason }
    return { ...detail, summary: summarize(plan, detail).en }
  } catch {
    return { text: plan.displayReason }
  }
}

/**
 * Gate state the settings surfaces read. Every call re-resolves the policy, so a live
 * settings edit is reflected without remounting anything.
 * @param ctx - plugin context.
 * @param ledger - the session ledger the gate writes into.
 * @param config - resolved settings object (may hold live getters).
 */
export function gateStatus(ctx: Context, ledger: SessionLedger, config: GateConfig): StatusSource {
  return {
    describe(sessionId) {
      const policy = resolvePolicy(config)
      const seam = approvalSeam(ctx)
      const session = ledger.sessionOf(sessionId)
      const fallback = seam?.config?.policy ?? 'ask'
      // Turning the opt-in off must not leave stale grants on screen (or revivable by
      // turning it back on): clear them and any pending remember intent as soon as the
      // settings surface (or a gated call) observes the off state.
      if (!policy.rememberApprovals) ledger.clearGrants(sessionId)
      const base = {
        enabled: policy.enabled,
        tools: [...policy.tools],
        allowPaths: [...policy.allowPaths],
        previewChars: previewBudget(policy),
        detailChars: detailBudget(policy),
        rememberApprovals: policy.rememberApprovals,
        grants: ledger.grantsOf(sessionId),
      }
      if (seam === undefined) {
        // Structural: this profile never mounts an approval seat. The panel must not pretend
        // this is an ordinary "waiting for the next write" idle state.
        return { ...base, policy: 'never', canPrompt: false, degraded: true, degradedReason: 'no-approval-seat' }
      }
      if (session === undefined) {
        // Not a lie: the gate has not seen this session yet, so a later write may still ask.
        return { ...base, policy: fallback, canPrompt: false, degraded: false }
      }
      try {
        const approval = seam.overrideOf?.(session) ?? seam.config?.policy ?? 'ask'
        if (approval === 'never') {
          return { ...base, policy: 'never', canPrompt: false, degraded: true, degradedReason: 'policy-never' }
        }
        return { ...base, policy: 'ask', canPrompt: true, degraded: false }
      } catch {
        // Runtime failure: the gate refuses writes until the policy can be read again.
        return { ...base, policy: 'never', canPrompt: false, degraded: true, degradedReason: 'policy-error' }
      }
    },
    revoke(sessionId, tool, path) {
      const removed = ledger.revoke(sessionId, tool, path)
      return { removed, grants: ledger.grantsOf(sessionId) }
    },
    rememberState(callId) {
      return resolvePolicy(config).rememberApprovals ? ledger.rememberState(callId) : { available: false, requested: false }
    },
    remember(callId, remember) {
      return resolvePolicy(config).rememberApprovals ? ledger.setRemember(callId, remember) : { available: false, requested: false }
    },
  }
}

/**
 * Install the gate.
 * @param ctx - plugin context.
 * @param config - resolved settings from `Config`.
 */
export function installGate(
  ctx: Context,
  config: GateConfig,
  // The live `rememberApprovals` gate is read at decision time, so turning the opt-in off
  // prevents a pending call from being promoted to a grant even if its box was ticked.
  ledger: SessionLedger = new SessionLedger({ rememberEnabled: () => resolvePolicy(config).rememberApprovals }),
): SessionLedger {
  const on = (ctx as unknown as { on: On }).on
  // Session memory is rebuilt from the audit feed, so a reload starts from a clean slate.
  const onEvent = (ctx as unknown as { on: EventOn }).on
  const stopAudit = onEvent.call(ctx, 'session/event', (session, event) => {
    if (session !== undefined && session !== null && typeof session === 'object') ledger.observe(session, event)
  })
  ctx.effect(() => stopAudit)
  // A disposed session cannot use its grants or show its trail again; release its previews
  // and audit rows so a long-lived Host does not accumulate closed sessions in memory.
  const onLifecycle = (ctx as unknown as { on: LifecycleOn }).on
  const stopDispose = onLifecycle.call(ctx, 'session/disposed', (session) => {
    if (session !== undefined && session !== null && typeof session === 'object') ledger.forgetSession(session)
  })
  ctx.effect(() => stopDispose)
  const dispose = on.call(ctx, 'tools/pre-execute', async (exec, next) => {
    const policy = resolvePolicy(config)
    const availability = approvalAvailability(ctx, exec.agent)
    const plan = planGate({
      tool: exec.name,
      args: exec.arguments,
      policy,
      canAsk: availability.kind === 'ask',
      ...(availability.kind === 'ask' ? {} : { degraded: availability.reason }),
    })
    if (plan === null) return next()
    const session = sessionOf(exec.agent)
    const directory = service<WorkingDirectorySeam>(ctx, 'workingDirectory')
    // A grant is only usable while the opt-in setting is on; turning it off clears the
    // session's grants and pending remember intent instead of silently ignoring them.
    if (session !== undefined && !policy.rememberApprovals) ledger.clearGrants(session)
    const meta: CallMeta = {
      tool: exec.name,
      ...(plan.path === undefined ? {} : { path: plan.path }),
      ...(plan.files === undefined ? {} : { files: plan.files }),
      key: null,
    }
    // Runtime failure: fail closed. The tool body (`next`) is never reached, and the refusal
    // is localized in the approval strip instead of silently writing the file.
    if (availability.kind === 'failure') {
      if (session !== undefined) ledger.noteBlocked(session, meta, availability.reason, callIdOf(exec))
      return policyFailure(availability.message)
    }
    // Structural gap: the write is allowed, but the trail must say nobody was asked and the
    // status surface marks the session degraded.
    if (availability.kind === 'degraded') {
      if (session !== undefined) ledger.noteDegraded(session, meta, availability.reason, callIdOf(exec))
      return next()
    }
    // Let downstream policy decide first: a denial stays a denial, and we only ask when
    // the call would otherwise be allowed. An ask that already exists keeps its reason,
    // so composing with another gate (auto review) does not swallow its explanation.
    const downstream = await next()
    if (downstream.kind === 'ask') {
      if (session === undefined) return mergeAsk(downstream, summarize(plan, { text: plan.displayReason }))
      // Another listener already raised the question; still capture the diff and the audit
      // entry for it, otherwise the detail slot, the audit tab and `rememberApprovals` all
      // go blind exactly in the composed case.
      const binding = policy.rememberApprovals
        ? await resolveGrantBinding(directory, exec.agent, plan.path, exec.signal)
        : undefined
      const key = binding === undefined ? null : grantKey(exec.name, plan.path, binding)
      const detail = await describe(ctx, exec, plan, previewBudget(policy), detailBudget(policy))
      ledger.noteAsk(callIdOf(exec), session, { ...meta, key })
      ledger.noteDetail(callIdOf(exec), detail, session)
      return mergeAsk(downstream, summarize(plan, detail))
    }
    if (downstream.kind !== 'allow') return downstream
    // Only now (the call would otherwise be allowed) resolve the target and bind any
    // grant key. Re-reading cwd and lstat-ing the target HERE means a grant only hits
    // while the target is still the same file in the same directory: the stat fingerprint
    // (dev, ino, size, mtimeNs, ctimeNs) is recomputed before every hit, so a deleted or
    // recreated file (even one that reuses the inode), a modified file, or a symlink yields
    // a different key and asks again.
    const binding = policy.rememberApprovals && session !== undefined
      ? await resolveGrantBinding(directory, exec.agent, plan.path, exec.signal)
      : undefined
    const key = binding === undefined ? null : grantKey(exec.name, plan.path, binding)
    if (key !== null && session !== undefined && ledger.allows(session, key)) {
      ledger.noteRemembered(session, meta)
      return downstream
    }
    // Only now spend an I/O round-trip: a denied call never reads the target file.
    const detail = await describe(ctx, exec, plan, previewBudget(policy), detailBudget(policy))
    // The remember toggle is offered only for write/edit calls with a bound target; an
    // `apply_patch` (several files) or an unreadable/symlinked target is never remembered.
    const askMeta: CallMeta = { ...meta, key }
    // Park the key before the platform appends the audit pair that will confirm or drop it.
    if (session !== undefined) ledger.noteAsk(callIdOf(exec), session, askMeta)
    ledger.noteDetail(callIdOf(exec), detail, session)
    // Always one line: the platform renders this title at 15px without honoring newlines.
    const title = summarize(plan, detail)
    return { kind: 'ask', reason: plan.reason, displayReason: { en: title.en, zh: title.zh } }
  }, { prepend: true })
  ctx.effect(() => dispose)
  return ledger
}

/** Plugin entry consumed by the Cordis Loader. */
export default {
  Config,
  /**
   * @param ctx - the plugin's Cordis context.
   * @param config - resolved settings.
   * @returns nothing. A plugin body's return value is collected as an effect, and Cordis
   *   4.2 rejects anything that is not a disposer with `TypeError: Invalid effect`, which
   *   aborts activation — DSH 0.3.0 reports exactly that. Tests and the host smoke drive
   *   the exported {@link installGate} instead, so the ledger never has to leave `apply`.
   */
  apply(ctx: Context, config: GateConfig): void {
    const ledger = installGate(ctx, config)
    // The audit surface is optional: a deployment without the Typert gateway keeps the gate.
    try {
      new WriteGateService(ctx, ledger, gateStatus(ctx, ledger, config))
    } catch {
      // No Remote surface; the gate itself is unaffected.
    }
  },
}
