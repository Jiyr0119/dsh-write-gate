/**
 * Browser half of the client plugin: the audit tab and the approval-card diff detail.
 *
 * Both contributions share one Host Remote (`writeGate`). The namespace is mounted by the
 * plugin itself with a handwritten contribution, because the platform only mounts built-in
 * namespaces statically.
 *
 * @module @jiyr0119/dsh-write-gate/client
 */
import type { AuditEntry, DegradedReason, DetailPayload, DiffHunk, DiffLine, GrantView, RememberPayload, RememberState, RevokePayload, StatusPayload } from '../shared'
import { GATE_NAMESPACE, PACKAGE_NAME } from '../shared'

/** One Remote failure as it crosses the wire. */
export interface RemoteFailureLike {
  readonly code?: string
  readonly message?: string
}

/** Wire envelope of one Remote call. */
export type RemoteResultLike<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error?: RemoteFailureLike }

/** A strict codec: shape mirrors what the Typert generator produces. */
interface StrictCodec<Value = unknown> {
  readonly mode: 'strict'
  readonly typeSymbol: string
  readonly create: () => { parse(value: unknown): Value }
  readonly description?: string
}

/** One invocation parameter. */
interface Parameter {
  readonly name: string
  readonly wire: string
  readonly source: 'json'
  readonly codec: StrictCodec
}

/** One direct Remote method descriptor. */
interface Descriptor {
  readonly id: string
  readonly service: string
  readonly namespace: string
  readonly method: string
  readonly invocation: { readonly kind: 'direct' }
  readonly parameters: readonly Parameter[]
  readonly cancellation?: { readonly parameter: 'signal' }
  readonly result: StrictCodec
  readonly description?: string
}

/** Host-for-Client contribution consumed by `ctx.remote.$mount()`. */
export interface GateContribution {
  readonly package: string
  readonly descriptors: readonly Descriptor[]
}

/** Structural subset of `ctx.remote`. */
export interface RemoteLike {
  $mount(contribution: GateContribution): Promise<() => Promise<void>>
  readonly writeGate?: GateFace
}

/** The mounted namespace face. */
export interface GateFace {
  audit(request: { readonly sessionId: string }, signal?: AbortSignal): Promise<RemoteResultLike<{ readonly entries: readonly AuditEntry[] }>>
  detail(request: { readonly callId: string }, signal?: AbortSignal): Promise<RemoteResultLike<DetailPayload>>
  status(request: { readonly sessionId: string }, signal?: AbortSignal): Promise<RemoteResultLike<StatusPayload>>
  revoke(request: { readonly sessionId: string; readonly tool: string; readonly path: string }, signal?: AbortSignal): Promise<RemoteResultLike<RevokePayload>>
  remember(request: { readonly callId: string; readonly remember: boolean }, signal?: AbortSignal): Promise<RemoteResultLike<RememberPayload>>
}

/** The outcomes the Host can report. */
const OUTCOMES = new Set(['asked', 'allowed-once', 'allowed-degraded', 'rejected', 'cancelled', 'unavailable', 'remembered'])

/** The degraded reasons the Host can report. */
const DEGRADED_REASONS = new Set<DegradedReason>(['no-approval-seat', 'no-agent', 'policy-never', 'policy-error'])

/** Assert a plain object. */
function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${field} must be an object`)
  return value as Record<string, unknown>
}

/** Assert a string. */
function asString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new TypeError(`${field} must be a string`)
  return value
}

/** One audit entry off the wire. */
function parseEntry(value: unknown): AuditEntry {
  const raw = asRecord(value, 'audit.entry')
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at)) throw new TypeError('audit.entry.at must be a number')
  const outcome = asString(raw.outcome, 'audit.entry.outcome')
  return {
    at: raw.at,
    tool: asString(raw.tool, 'audit.entry.tool'),
    ...(raw.path === undefined ? {} : { path: asString(raw.path, 'audit.entry.path') }),
    outcome: OUTCOMES.has(outcome) ? (outcome as AuditEntry['outcome']) : 'asked',
    ...(raw.callId === undefined ? {} : { callId: asString(raw.callId, 'audit.entry.callId') }),
    ...(Array.isArray(raw.files) ? { files: raw.files.map((entry) => asString(entry, 'audit.entry.files[]')) } : {}),
    ...(raw.reason === undefined ? {} : { reason: asString(raw.reason, 'audit.entry.reason') }),
  }
}

/** Build a strict codec. */
function codec<Value>(typeSymbol: string, parse: (value: unknown) => Value, description?: string): StrictCodec<Value> {
  return { mode: 'strict', typeSymbol, create: () => ({ parse }), ...(description === undefined ? {} : { description }) }
}

const AUDIT_REQUEST = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/audit:request`, (value) => {
  const raw = asRecord(value, 'audit.request')
  return { sessionId: asString(raw.sessionId, 'audit.request.sessionId') }
}, 'session whose trail is requested.')

const AUDIT_RESULT = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/audit:result`, (value) => {
  const raw = asRecord(value, 'audit.result')
  const entries = Array.isArray(raw.entries) ? raw.entries.map(parseEntry) : []
  return { entries }
}, 'audit entries, oldest first.')

const DETAIL_REQUEST = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/detail:request`, (value) => {
  const raw = asRecord(value, 'detail.request')
  return { callId: asString(raw.callId, 'detail.request.callId') }
}, 'tool call whose captured preview is requested.')

/** Assert a finite number. */
function asNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${field} must be a number`)
  return value
}

/** One diff line off the wire. */
function parseLine(value: unknown): DiffLine {
  const raw = asRecord(value, 'detail.line')
  const kind = asString(raw.kind, 'detail.line.kind')
  if (kind !== 'context' && kind !== 'add' && kind !== 'del') throw new TypeError('detail.line.kind is not a diff line kind')
  return {
    kind,
    text: asString(raw.text, 'detail.line.text'),
    ...(raw.oldLine === undefined ? {} : { oldLine: asNumber(raw.oldLine, 'detail.line.oldLine') }),
    ...(raw.newLine === undefined ? {} : { newLine: asNumber(raw.newLine, 'detail.line.newLine') }),
  }
}

/** One remembered grant off the wire. */
function parseGrant(value: unknown): GrantView {
  const raw = asRecord(value, 'status.grant')
  return { tool: asString(raw.tool, 'status.grant.tool'), path: asString(raw.path, 'status.grant.path') }
}

/** One hunk off the wire. */
function parseHunk(value: unknown): DiffHunk {
  const raw = asRecord(value, 'detail.hunk')
  return {
    header: asString(raw.header, 'detail.hunk.header'),
    ...(raw.path === undefined ? {} : { path: asString(raw.path, 'detail.hunk.path') }),
    oldStart: asNumber(raw.oldStart, 'detail.hunk.oldStart'),
    oldCount: asNumber(raw.oldCount, 'detail.hunk.oldCount'),
    newStart: asNumber(raw.newStart, 'detail.hunk.newStart'),
    newCount: asNumber(raw.newCount, 'detail.hunk.newCount'),
    lines: Array.isArray(raw.lines) ? raw.lines.map(parseLine) : [],
  }
}

/** Remember opt-in state off the wire; `undefined` when an older Host does not offer it. */
function parseRemember(value: unknown): RememberState | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.available !== 'boolean' || typeof raw.requested !== 'boolean') return undefined
  return { available: raw.available, requested: raw.requested }
}

const DETAIL_RESULT = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/detail:result`, (value) => {
  const raw = asRecord(value, 'detail.result')
  const remember = parseRemember(raw.remember)
  return {
    text: asString(raw.text, 'detail.result.text'),
    ...(raw.summary === undefined ? {} : { summary: asString(raw.summary, 'detail.result.summary') }),
    ...(Array.isArray(raw.hunks) ? { hunks: raw.hunks.map(parseHunk) } : {}),
    ...(Array.isArray(raw.files) ? { files: raw.files.map((entry) => asString(entry, 'detail.files[]')) } : {}),
    ...(raw.truncated === true ? { truncated: true } : {}),
    ...(remember === undefined ? {} : { remember }),
  }
}, 'captured preview text plus structured hunks when available.')

const REMEMBER_REQUEST = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/remember:request`, (value) => {
  const raw = asRecord(value, 'remember.request')
  const remember = raw.remember
  if (typeof remember !== 'boolean') throw new TypeError('remember.request.remember must be a boolean')
  return { callId: asString(raw.callId, 'remember.request.callId'), remember }
}, 'explicit remember opt-in for one pending call.')

const REMEMBER_RESULT = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/remember:result`, (value) => {
  const raw = asRecord(value, 'remember.result')
  if (typeof raw.available !== 'boolean' || typeof raw.requested !== 'boolean') {
    throw new TypeError('remember.result must report available and requested booleans')
  }
  return { available: raw.available, requested: raw.requested } satisfies RememberState
}, 'whether the call can be remembered and whether it is now opted in.')

const STATUS_RESULT = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/status:result`, (value) => {
  const raw = asRecord(value, 'status.result')
  const policy = asString(raw.policy, 'status.result.policy')
  const degradedReason = raw.degradedReason === undefined ? undefined : asString(raw.degradedReason, 'status.result.degradedReason')
  return {
    enabled: raw.enabled === true,
    tools: Array.isArray(raw.tools) ? raw.tools.map((entry) => asString(entry, 'status.result.tools[]')) : [],
    allowPaths: Array.isArray(raw.allowPaths) ? raw.allowPaths.map((entry) => asString(entry, 'status.result.allowPaths[]')) : [],
    previewChars: asNumber(raw.previewChars, 'status.result.previewChars'),
    detailChars: asNumber(raw.detailChars, 'status.result.detailChars'),
    rememberApprovals: raw.rememberApprovals === true,
    policy: policy === 'never' ? 'never' : 'ask',
    canPrompt: raw.canPrompt === true,
    grants: Array.isArray(raw.grants) ? raw.grants.map(parseGrant) : [],
    degraded: raw.degraded === true,
    ...(degradedReason !== undefined && DEGRADED_REASONS.has(degradedReason as DegradedReason)
      ? { degradedReason: degradedReason as DegradedReason }
      : {}),
  } satisfies StatusPayload
}, 'gate state for the "why is nothing asking" diagnostic.')

const REVOKE_REQUEST = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/revoke:request`, (value) => {
  const raw = asRecord(value, 'revoke.request')
  return {
    sessionId: asString(raw.sessionId, 'revoke.request.sessionId'),
    tool: asString(raw.tool, 'revoke.request.tool'),
    path: asString(raw.path, 'revoke.request.path'),
  }
}, 'grant to drop.')

const REVOKE_RESULT = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/revoke:result`, (value) => {
  const raw = asRecord(value, 'revoke.result')
  return {
    removed: raw.removed === true,
    grants: Array.isArray(raw.grants) ? raw.grants.map(parseGrant) : [],
  } satisfies RevokePayload
}, 'remaining grants after the revoke.')

/** The contribution mounted once per client context. */
export const GATE_CONTRIBUTION: GateContribution = {
  package: PACKAGE_NAME,
  descriptors: [
    {
      id: `${PACKAGE_NAME}#${GATE_NAMESPACE}/audit`,
      service: GATE_NAMESPACE,
      namespace: GATE_NAMESPACE,
      method: 'audit',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: AUDIT_REQUEST }],
      cancellation: { parameter: 'signal' },
      result: AUDIT_RESULT,
      description: 'Read one session audit trail.',
    },
    {
      id: `${PACKAGE_NAME}#${GATE_NAMESPACE}/detail`,
      service: GATE_NAMESPACE,
      namespace: GATE_NAMESPACE,
      method: 'detail',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: DETAIL_REQUEST }],
      cancellation: { parameter: 'signal' },
      result: DETAIL_RESULT,
      description: 'Read the captured preview for one tool call.',
    },
    {
      id: `${PACKAGE_NAME}#${GATE_NAMESPACE}/status`,
      service: GATE_NAMESPACE,
      namespace: GATE_NAMESPACE,
      method: 'status',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/status:request`, (value) => ({ sessionId: asString(asRecord(value, 'status.request').sessionId, 'status.request.sessionId') })) }],
      cancellation: { parameter: 'signal' },
      result: STATUS_RESULT,
      description: 'Read why the gate would or would not ask in this session.',
    },
    {
      id: `${PACKAGE_NAME}#${GATE_NAMESPACE}/revoke`,
      service: GATE_NAMESPACE,
      namespace: GATE_NAMESPACE,
      method: 'revoke',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: REVOKE_REQUEST }],
      cancellation: { parameter: 'signal' },
      result: REVOKE_RESULT,
      description: 'Drop one remembered grant.',
    },
    {
      id: `${PACKAGE_NAME}#${GATE_NAMESPACE}/remember`,
      service: GATE_NAMESPACE,
      namespace: GATE_NAMESPACE,
      method: 'remember',
      invocation: { kind: 'direct' },
      parameters: [{ name: 'request', wire: 'request', source: 'json', codec: REMEMBER_REQUEST }],
      cancellation: { parameter: 'signal' },
      result: REMEMBER_RESULT,
      description: 'Set the explicit remember opt-in for one pending approval.',
    },
  ],
}

let face: GateFace | null = null

/**
 * Publish the mounted namespace for the components.
 * @param next - face, or `null` when the Remote went away.
 */
export function setGateFace(next: GateFace | null): void {
  face = next
}

/** The current face, for component render paths. */
export function gateFace(): GateFace | null {
  return face
}
