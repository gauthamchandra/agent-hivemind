import { createHash } from 'node:crypto';
import type { NeutralStatus } from '@/domain/model.ts';
import type { Capability, PlatformErrorClass } from '@/domain/platform.ts';
import type { AdapterDescription, StartSessionInput } from '@/ports/platform.ts';

/**
 * What this account can do together. Secret delivery cannot be combined with the
 * client-supplied agent id, and create-run has no steer field, so those stay off.
 * There is no reversible pause: archive ends the agent. `wake_on_message` stays
 * off so the reaper does not record a pause that did not happen.
 */
export const cursorCapabilities = [
  'idempotent_start',
  'usage_reading',
] as const satisfies readonly Capability[];

export function cursorDescription(): AdapterDescription {
  return {
    name: 'cursor',
    usageUnit: 'token',
    usageUnitDisplay: 'Tokens',
    modelTiers: [],
    platformSettingKeys: [],
    roleCeilings: {},
    repositoriesRequired: false,
  };
}

/** Namespace for the name-based agent id. It is not itself an agent id. */
const agentIdNamespace = '6f4b9c2e-1a70-5d3b-8e91-0c4a7b2d6f10';

/**
 * A stable `bc-` id. The platform stores this id, so a lost create response can be read back.
 *
 * This is the UUID version 5 of the key: SHA-1 of the namespace and the name, with the
 * version and variant nibbles set. `Bun.randomUUIDv5` returns the same string. The CI
 * runner dies with an illegal instruction when the test process calls that function.
 */
export function agentIdFor(idempotencyKey: string): string {
  const namespace = Buffer.from(agentIdNamespace.replaceAll('-', ''), 'hex');
  const hash = createHash('sha1')
    .update(namespace)
    .update(`hivemind cursor agent\0${idempotencyKey}`)
    .digest();
  const bytes = Buffer.from(hash.subarray(0, 16));

  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = bytes.toString('hex');

  return `bc-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isAgentId(ref: string): boolean {
  return /^bc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
}

const runningRun = new Set(['CREATING', 'RUNNING']);
const finishedRun = new Set(['FINISHED', 'CANCELLED', 'EXPIRED', 'ERROR']);

/**
 * `ACTIVE` means the agent is not archived. The run says whether a turn is in progress.
 * A finished run can take another message, so it is idle.
 */
export function mapAgentStatus(agentStatus: string, runStatus: string | null): NeutralStatus {
  if (agentStatus === 'ARCHIVED') return 'stopped';
  if (agentStatus === 'IDLE') return 'idle';
  if (agentStatus === 'ACTIVE' && runStatus !== null && finishedRun.has(runStatus)) return 'idle';

  return 'working';
}

export function statusIsRecognized(agentStatus: string, runStatus: string | null): boolean {
  if (agentStatus !== 'ACTIVE' && agentStatus !== 'IDLE' && agentStatus !== 'ARCHIVED') {
    return false;
  }

  if (agentStatus !== 'ACTIVE' || runStatus === null) return true;

  return runningRun.has(runStatus) || finishedRun.has(runStatus);
}

/** Input, output, and both cache counts. A missing field is zero. A bad field is unreadable. */
export function tokenTotal(usage: Record<string, unknown>): number | null {
  const names = ['inputTokens', 'outputTokens', 'cacheWriteTokens', 'cacheReadTokens'] as const;
  let present = false;
  let total = 0;

  for (const name of names) {
    const value = usage[name];

    if (value == null) continue;

    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;

    present = true;
    total += value;
  }

  return present ? total : null;
}

export function createBody(input: StartSessionInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    prompt: { text: input.prompt },
    agentId: agentIdFor(input.idempotencyKey),
  };
  const name = input.title.slice(0, 100);

  if (name.length > 0) body.name = name;

  if (input.settings.model_tier !== null) body.model = { id: input.settings.model_tier };

  if (input.settings.repositories.length > 0) {
    body.repos = input.settings.repositories.map(url => ({ url }));
  }

  return body;
}

export function errorCode(body: unknown): string | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;

  const record = body as Record<string, unknown>;
  const nested = record.error;

  if (nested !== null && typeof nested === 'object' && !Array.isArray(nested)) {
    const code = (nested as Record<string, unknown>).code;

    if (typeof code === 'string') return code;
  }

  return typeof record.code === 'string' ? record.code : null;
}

export function classForStatus(status: number, code: string | null): PlatformErrorClass {
  if (status === 408 || status >= 500 || (status >= 300 && status < 400)) return 'unavailable';

  if (code === 'usage_limit_exceeded' || code === 'quota_exceeded' || status === 402) {
    return 'quota';
  }

  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';

  return 'invalid';
}
