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
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import { GATE_NAMESPACE } from '../shared'
import type {
  AuditPayload,
  AuditRequest,
  DetailPayload,
  DetailRequest,
  RememberPayload,
  RememberRequest,
  RememberState,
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
    /** A non-owner Peer tried to read or change a session-scoped surface. */
    'write-gate/forbidden': { readonly endpoint: string }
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

/**
 * Refuse a non-owner Peer on a session-scoped Remote method.
 *
 * `RemoteInvocation` carries the calling Peer and its fixed principal, but no session
 * identity (a Peer is a connection and may hold several sessions), so there is no safe way
 * to bind a wire `sessionId` / `callId` to "the caller's session". The platform's own
 * `remoteAccess` policy may still admit a non-owner principal (for example a share-viewer);
 * this gate adds the stronger invariant that every `writeGate` surface is owner-only. The
 * owner is never checked, and in-process calls outside a Remote invocation (tests, internal
 * callers) see no invocation and pass.
 * @param ctx - the service context, rebound to the current invocation by the Gateway.
 * @param endpoint - endpoint name for the error detail.
 */
export function assertOwnerCaller(ctx: Context, endpoint: string): void {
  let principal: unknown
  try {
    principal = principalOf(ctx.invocation)
  } catch {
    // A malformed invocation cannot prove owner; fail closed.
    throw new RemoteError('write-gate/forbidden', `write-gate/${endpoint}: only the owner may use this surface`, { endpoint })
  }
  if (principal !== undefined) {
    throw new RemoteError('write-gate/forbidden', `write-gate/${endpoint}: only the owner may use this surface`, { endpoint })
  }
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
  /**
   * Remember opt-in state for one tool call, as the approval card's detail payload reports.
   * @param callId - pending (or just allowed) tool call id.
   */
  rememberState(callId: string): RememberState
  /**
   * Set the user's explicit remember opt-in for one pending call.
   * @param callId - pending tool call id.
   * @param remember - whether the user checked the remember option.
   */
  remember(callId: string, remember: boolean): RememberState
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
    assertOwnerCaller(this.ctx, 'audit')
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
    assertOwnerCaller(this.ctx, 'detail')
    const callId = requireString(request?.callId, 'callId')
    const preview = this.ledger.detail(callId) ?? { text: '' }
    return { ...preview, remember: this.source.rememberState(callId) }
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
    assertOwnerCaller(this.ctx, 'status')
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
    assertOwnerCaller(this.ctx, 'revoke')
    const sessionId = requireString(request?.sessionId, 'sessionId')
    const tool = requireString(request?.tool, 'tool')
    const path = requireString(request?.path, 'path')
    return this.source.revoke(sessionId, tool, path)
  }

  /**
   * Set the explicit “remember this tool and file for this session” opt-in for one call.
   *
   * The card's Allow button always returns `allowed-once`; without this opt-in (and the
   * `rememberApprovals` setting) that one-shot never becomes a session grant.
   * @param request - call id and whether the remember option is checked.
   * @param signal - cancellation channel owned by the gateway.
   * @returns whether the call can be remembered and whether it is now opted in.
   */
  @Remote
  async remember(request: RememberRequest, signal: AbortSignal): Promise<RememberPayload> {
    signal.throwIfAborted()
    assertOwnerCaller(this.ctx, 'remember')
    const callId = requireString(request?.callId, 'callId')
    if (typeof request?.remember !== 'boolean') {
      throw new RemoteError('write-gate/bad-request', 'remember must be a boolean', { field: 'remember' })
    }
    return this.source.remember(callId, request.remember)
  }
}
