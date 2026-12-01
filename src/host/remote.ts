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
import type { AuditPayload, AuditRequest, DetailPayload, DetailRequest } from '../shared'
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

/** Host half of the audit surface. */
export class WriteGateService extends TypertRemoteService {
  /** Ledger shared with the gate itself. */
  private readonly ledger: SessionLedger

  /**
   * @param ctx - owning Cordis context; the service is rejected when it is disposed.
   * @param ledger - the session ledger the gate writes into.
   */
  constructor(ctx: Context, ledger: SessionLedger) {
    super(ctx, GATE_NAMESPACE)
    this.ledger = ledger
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
}
