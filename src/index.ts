/**
 * dsh-write-gate — Host half.
 *
 * One `tools/pre-execute` waterfall listener sits in front of the file-writing tools and
 * turns them into an approval question. The decision logic lives in `host/gate.ts`; this
 * module only adapts it to Cordis and to the platform's approval seam.
 *
 * The listener never denies on its own: it asks, and the approval seam decides. When no
 * approval channel or agent exists (headless runs), it stands aside instead of failing
 * closed — a gate that silently blocks automation is worse than no gate.
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_PREVIEW_CHARS, DEFAULT_TOOLS } from './shared'
import { planGate, resolvePolicy } from './host/gate'
import type { GateConfig } from './host/gate'

/** Persisted settings. Order here is the order in the settings form. */
export const Config = z.object({
  enabled: z.boolean().default(false).volatile(),
  tools: z.array(z.string()).default([...DEFAULT_TOOLS]).volatile(),
  allowPaths: z.array(z.string()).default([]).volatile(),
  previewChars: z.number().min(80).max(4000).default(DEFAULT_PREVIEW_CHARS).volatile(),
})

/** One tool execution as handed to `tools/pre-execute`. */
interface ToolExecution {
  /** Tool name, for example `write`. */
  readonly name: string
  /** Frozen JSON arguments. */
  readonly arguments?: unknown
  /** Agent that owns the call; absent in automation paths. */
  readonly agent?: unknown
}

/** Waterfall decision. `ask` routes through the platform approval seam. */
interface GateDecision {
  readonly kind: 'allow' | 'deny' | 'cancel' | 'ask'
  readonly reason?: string
  readonly displayReason?: string
}

type Next = () => Promise<GateDecision>
type Listener = (exec: ToolExecution, next: Next) => Promise<GateDecision>
type On = (event: string, listener: Listener, options?: { prepend?: boolean }) => () => void

/** Is an approval channel composed in this profile? */
function hasApproval(ctx: Context): boolean {
  try {
    return ctx.get('approval') !== undefined
  } catch {
    return false
  }
}

/**
 * Install the gate.
 * @param ctx - plugin context.
 * @param config - resolved settings from `Config`.
 */
export function installGate(ctx: Context, config: GateConfig): void {
  const on = (ctx as unknown as { on: On }).on
  const dispose = on.call(ctx, 'tools/pre-execute', async (exec, next) => {
    const plan = planGate({
      tool: exec.name,
      args: exec.arguments,
      policy: resolvePolicy(config),
      canAsk: exec.agent !== undefined && hasApproval(ctx),
    })
    if (plan === null) return next()
    // Let downstream policy decide first: a denial stays a denial, and we only ask when
    // the call would otherwise be allowed.
    const downstream = await next()
    if (downstream.kind !== 'allow') return downstream
    return { kind: 'ask', reason: plan.reason, displayReason: plan.displayReason }
  }, { prepend: true })
  ctx.effect(() => dispose)
}

/** Plugin entry consumed by the Cordis Loader. */
export default {
  Config,
  /**
   * @param ctx - the plugin's Cordis context.
   * @param config - resolved settings.
   */
  apply(ctx: Context, config: GateConfig): void {
    installGate(ctx, config)
  },
}
