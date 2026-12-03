/**
 * The `writeGate` Typert Remote: read-only views over the session ledger.
 *
 * The gateway discovers these endpoints through source-mode reflection, so the method
 * signatures stay `(request, signal)` and every method validates its own input. Both
 * methods are reads into in-memory state; nothing here mutates a file.
 *
 * @module @jiyr0119/dsh-write-gate/host/remote
 */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { GATE_NAMESPACE } from '../shared'
import type {
  AuditPayload,
  AuditRequest,
  DetailPayload,
  DetailRequest,
  RevokePayload,
  RevokeRequest,
  StatusPayload,
  StatusRequest,
} from '../shared'
import type { SessionLedger } from './ledger'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The owner refused a payload that failed business validation. */
    'write-gate/bad-request': { readonly field?: string }
  }
}

/**
 * Require a non-empty string field.
 * @param value - wire value.
 * @param field - field name for the error detail.
 */
function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new RemoteError('write-gate/bad-request', `${field} must be a non-empty string`, { field })
  }
  return value
}

/** What the service needs from the gate to answer `status` and `revoke`. */
export interface StatusSource {
  /**
   * @param sessionId - session whose gate state is requested.
   * @returns the effective policy, budgets and grants.
   */
  describe(sessionId: string): StatusPayload
  /**
   * @param sessionId - session the grant belongs to.
   * @param tool - tool the grant covers.
   * @param path - path the grant covers.
   * @returns whether it was removed, plus what is left.
   */
  revoke(sessionId: string, tool: string, path: string): RevokePayload
}

/** Host half of the audit surface. */
export class WriteGateService extends TypertRemoteService {
  /** Ledger shared with the gate itself. */
  private readonly ledger: SessionLedger
  /** Gate state, for the "why is nothing asking" diagnostic. */
  private readonly source: StatusSource

  /**
   * @param ctx - owning Cordis context; the service is rejected when it is disposed.
   * @param ledger - the session ledger the gate writes into.
   * @param source - gate state the settings surfaces read.
   */
  constructor(ctx: Context, ledger: SessionLedger, source: StatusSource) {
    super(ctx, GATE_NAMESPACE)
    this.ledger = ledger
    this.source = source
  }

  /**
   * Read one session's audit trail.
   * @param request - session id.
   * @param signal - cancellation channel owned by the gateway.
   * @returns entries, oldest first.
   */
  @Remote
  async audit(request: AuditRequest, signal: AbortSignal): Promise<AuditPayload> {
    signal.throwIfAborted()
    const sessionId = requireString(request?.sessionId, 'sessionId')
    return { entries: this.ledger.entries(sessionId) }
  }

  /**
   * Read the preview captured for one tool call, for the approval-card detail slot.
   * @param request - tool call id.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the captured text, or an empty string when nothing was captured.
   */
  @Remote
  async detail(request: DetailRequest, signal: AbortSignal): Promise<DetailPayload> {
    signal.throwIfAborted()
    const callId = requireString(request?.callId, 'callId')
    return this.ledger.detail(callId) ?? { text: '' }
  }

  /**
   * Read why the gate would or would not ask in this session.
   * @param request - session id.
   * @param signal - cancellation channel owned by the gateway.
   * @returns the effective policy, budgets and grants.
   */
  @Remote
  async status(request: StatusRequest, signal: AbortSignal): Promise<StatusPayload> {
    signal.throwIfAborted()
    const sessionId = requireString(request?.sessionId, 'sessionId')
    return this.source.describe(sessionId)
  }

  /**
   * Drop one remembered grant so the next matching call asks again.
   * @param request - session, tool and path of the grant.
   * @param signal - cancellation channel owned by the gateway.
   * @returns whether it was removed and what is left.
   */
  @Remote
  async revoke(request: RevokeRequest, signal: AbortSignal): Promise<RevokePayload> {
    signal.throwIfAborted()
    const sessionId = requireString(request?.sessionId, 'sessionId')
    const tool = requireString(request?.tool, 'tool')
    const path = requireString(request?.path, 'path')
    return this.source.revoke(sessionId, tool, path)
  }
}
