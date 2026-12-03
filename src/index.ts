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
import { WriteGateService } from './host/remote'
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

/** The slice of `ctx.fs` (`dsh-fs`) this plugin reads. */
interface FsSeam {
  resolve(path: string, options?: { readonly cwd?: string; readonly signal?: AbortSignal }): Promise<unknown>
  stat(target: unknown, signal?: AbortSignal): Promise<{ readonly type: string; readonly size?: number } | undefined>
  readText(target: unknown, signal?: AbortSignal): Promise<string>
}

/** The slice of `ctx.workingDirectory` this plugin reads. */
interface WorkingDirectorySeam {
  ensure(agent: unknown, signal?: AbortSignal): Promise<string>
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
 * Effective approval policy for one session, folded the way the seam folds it: the session
 * override wins, then the service default.
 * @param seam - the composed approval seam.
 * @param session - the session the tool call belongs to.
 * @returns the policy; `never` means a request would be rejected without prompting.
 */
function approvalPolicy(seam: ApprovalSeam, session: unknown): 'ask' | 'never' {
  try {
    return seam.overrideOf?.(session) ?? seam.config?.policy ?? 'ask'
  } catch {
    // An unreadable policy is treated as "do not ask": this gate never fails closed.
    return 'never'
  }
}

/**
 * Can this call reach a human? It needs a composed seam, a routed agent, and a policy that
 * actually prompts. Asking under `never` rejects the call without ever showing a dialog,
 * so the gate stands aside instead.
 * @param ctx - plugin context.
 * @param agent - agent that owns the call.
 */
function canPrompt(ctx: Context, agent: unknown): boolean {
  const seam = approvalSeam(ctx)
  if (seam === undefined || agent === null || typeof agent !== 'object') return false
  const session = (agent as { readonly session?: unknown }).session
  if (session === undefined) return false
  return approvalPolicy(seam, session) === 'ask'
}

/**
 * Append this gate's preview to an ask another listener already raised, keeping that ask's
 * reason and identity. Overwriting it would drop the downstream reason from the dialog.
 * @param downstream - the ask the rest of the waterfall returned.
 * @param preview - this gate's text.
 * @returns the same ask carrying both texts.
 */
function mergeAsk(downstream: GateDecision, preview: string): GateDecision {
  const current: Record<string, string> =
    typeof downstream.displayReason === 'string'
      ? { en: downstream.displayReason }
      : { ...(downstream.displayReason ?? { en: '' }) }
  // Append to every locale the downstream listener supplied: a zh-only card must not lose
  // this gate's text just because the merge only knew about `en`.
  const merged: Record<string, string> = {}
  for (const key of Object.keys(current)) {
    merged[key] = [current[key] ?? '', preview].filter((part) => part !== '').join('\n\n')
  }
  if (Object.keys(merged).length === 0) merged.en = preview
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
      if (info === undefined || info.type !== 'file') return undefined
      if ((info.size ?? 0) > MAX_READ_BYTES) return undefined
      return await fs.readText(target, signal)
    },
  }
}

/** Tally additions, removals and hunks across one preview. */
function tally(hunks: PreviewDetail['hunks']): { hunks: number; add: number; del: number } {
  let add = 0
  let del = 0
  for (const hunk of hunks ?? []) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') add += 1
      else if (line.kind === 'del') del += 1
    }
  }
  return { hunks: hunks?.length ?? 0, add, del }
}

/**
 * One-line card title: what is about to happen and how big it is. The diff itself belongs
 * to the detail slot — the platform renders the title at 15px without preserving newlines,
 * so a multi-line preview there is unreadable and shows the same diff twice.
 * @param plan - the policy decision for this call.
 * @param detail - enriched preview, when it produced hunks.
 */
function summarize(plan: GatePlan, detail: PreviewDetail): string {
  const target = plan.path === undefined ? '' : ` ${plan.path}`
  const counts = tally(detail.hunks)
  const parts = [`write-gate: ${plan.tool}${target}`]
  if ((plan.files?.length ?? 0) > 1) parts.push(`${String(plan.files?.length)} files`)
  if (counts.hunks > 0) {
    parts.push(`${String(counts.hunks)} hunk${counts.hunks === 1 ? '' : 's'}`)
    parts.push(`+${String(counts.add)} -${String(counts.del)}`)
  }
  return parts.join(' · ')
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
    return { ...detail, summary: summarize(plan, detail) }
  } catch {
    return { text: plan.displayReason }
  }
}

/**
 * Install the gate.
 * @param ctx - plugin context.
 * @param config - resolved settings from `Config`.
 */
export function installGate(ctx: Context, config: GateConfig, ledger: SessionLedger = new SessionLedger()): SessionLedger {
  const on = (ctx as unknown as { on: On }).on
  // Session memory is rebuilt from the audit feed, so a reload starts from a clean slate.
  const onEvent = (ctx as unknown as { on: EventOn }).on
  const stopAudit = onEvent.call(ctx, 'session/event', (session, event) => {
    if (session !== undefined && session !== null && typeof session === 'object') ledger.observe(session, event)
  })
  ctx.effect(() => stopAudit)
  const dispose = on.call(ctx, 'tools/pre-execute', async (exec, next) => {
    const policy = resolvePolicy(config)
    const plan = planGate({
      tool: exec.name,
      args: exec.arguments,
      policy,
      canAsk: canPrompt(ctx, exec.agent),
    })
    if (plan === null) return next()
    // Let downstream policy decide first: a denial stays a denial, and we only ask when
    // the call would otherwise be allowed. An ask that already exists keeps its reason,
    // so composing with another gate (auto review) does not swallow its explanation.
    const downstream = await next()
    if (downstream.kind === 'ask') {
      const askSession = sessionOf(exec.agent)
      if (askSession === undefined) return mergeAsk(downstream, plan.displayReason)
      // Another listener already raised the question; still capture the diff and the audit
      // entry for it, otherwise the detail slot, the audit tab and `rememberApprovals` all
      // go blind exactly in the composed case.
      const meta: CallMeta = {
        tool: exec.name,
        ...(plan.path === undefined ? {} : { path: plan.path }),
        ...(plan.files === undefined ? {} : { files: plan.files }),
        key: policy.rememberApprovals ? grantKey(exec.name, plan.path) : null,
      }
      const detail = await describe(ctx, exec, plan, previewBudget(policy), detailBudget(policy))
      ledger.noteAsk(callIdOf(exec), askSession, meta)
      ledger.noteDetail(callIdOf(exec), detail)
      const hasHunks = (detail.hunks?.length ?? 0) > 0
      return mergeAsk(downstream, hasHunks ? (detail.summary ?? detail.text) : plan.displayReason)
    }
    if (downstream.kind !== 'allow') return downstream
    const session = sessionOf(exec.agent)
    const meta: CallMeta = {
      tool: exec.name,
      ...(plan.path === undefined ? {} : { path: plan.path }),
      ...(plan.files === undefined ? {} : { files: plan.files }),
      key: policy.rememberApprovals ? grantKey(exec.name, plan.path) : null,
    }
    if (meta.key !== null && session !== undefined && ledger.allows(session, meta.key)) {
      ledger.noteRemembered(session, meta)
      return downstream
    }
    // Only now spend an I/O round-trip: a denied call never reads the target file.
    const detail = await describe(ctx, exec, plan, previewBudget(policy), detailBudget(policy))
    // Park the key before the platform appends the audit pair that will confirm or drop it.
    if (session !== undefined) ledger.noteAsk(callIdOf(exec), session, meta)
    ledger.noteDetail(callIdOf(exec), detail)
    // Structured hunks mean the card body has the diff: keep the title to one line. Without
    // hunks the title is the only surface left, so it keeps the plain-text preview.
    const hasHunks = (detail.hunks?.length ?? 0) > 0
    return { kind: 'ask', reason: plan.reason, displayReason: { en: hasHunks ? (detail.summary ?? detail.text) : detail.text } }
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
   * @returns the ledger the gate writes into (the loader ignores it; smoke checks read it).
   */
  apply(ctx: Context, config: GateConfig): SessionLedger {
    const ledger = installGate(ctx, config)
    // The audit surface is optional: a deployment without the Typert gateway keeps the gate.
    try {
      new WriteGateService(ctx, ledger)
    } catch {
      // No Remote surface; the gate itself is unaffected.
    }
    return ledger
  },
}
