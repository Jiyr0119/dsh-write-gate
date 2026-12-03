/**
 * Browser half of the client plugin: the audit tab and the approval-card diff detail.
 *
 * Both contributions share one Host Remote (`writeGate`). The namespace is mounted by the
 * plugin itself with a handwritten contribution, because the platform only mounts built-in
 * namespaces statically.
 *
 * @module @jiyr0119/dsh-write-gate/client
 */
import type { AuditEntry, DetailPayload, DiffHunk, DiffLine } from '../shared'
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
}

/** The outcomes the Host can report. */
const OUTCOMES = new Set(['asked', 'allowed-once', 'rejected', 'cancelled', 'unavailable', 'remembered'])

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

const DETAIL_RESULT = codec(`${PACKAGE_NAME}#${GATE_NAMESPACE}/detail:result`, (value) => {
  const raw = asRecord(value, 'detail.result')
  return {
    text: asString(raw.text, 'detail.result.text'),
    ...(raw.summary === undefined ? {} : { summary: asString(raw.summary, 'detail.result.summary') }),
    ...(Array.isArray(raw.hunks) ? { hunks: raw.hunks.map(parseHunk) } : {}),
    ...(Array.isArray(raw.files) ? { files: raw.files.map((entry) => asString(entry, 'detail.files[]')) } : {}),
    ...(raw.truncated === true ? { truncated: true } : {}),
  }
}, 'captured preview text plus structured hunks when available.')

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
