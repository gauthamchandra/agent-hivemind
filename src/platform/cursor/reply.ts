import { PlatformError, type SendResult } from '@/domain/platform.ts';
import type { CursorReply } from '@/platform/cursor/client.ts';
import { classForStatus, errorCode, isAgentId } from '@/platform/cursor/map.ts';
import type { StartSessionResult } from '@/ports/platform.ts';

export type AgentSnapshot = {
  id: string;
  url: string | null;
  status: string;
  runId: string | null;
  runStatus: string | null;
};

export function failure(reply: CursorReply): PlatformError {
  return new PlatformError(
    classForStatus(reply.status, errorCode(reply.body)),
    'The platform rejected the request.',
    reply.retryAfterSeconds
  );
}

export function sendResult(reply: CursorReply): SendResult {
  if (reply.status >= 200 && reply.status < 300) return 'accepted';
  if (reply.status === 429) return 'rate_limited';
  if (reply.status === 404) return 'gone';

  const code = errorCode(reply.body);

  if (reply.status === 409 && code === 'agent_archived') return 'gone';
  if (reply.status === 409 && code === 'agent_busy') return 'busy';

  throw failure(reply);
}

export function started(agent: AgentSnapshot): StartSessionResult {
  return {
    platformSessionRef: agent.id,
    address: agent.url,
    attributedTo: 'service',
    secretDelivered: 'no',
  };
}

export function agentPath(ref: string): string {
  if (ref.length === 0 || /[/?#\s]/.test(ref)) {
    throw new PlatformError('invalid', 'The platform session reference is not an agent id.');
  }

  return `/v1/agents/${encodeURIComponent(ref)}`;
}

export function readAgent(body: unknown): AgentSnapshot | null {
  const record = asRecord(body);
  const agent = record === null ? null : (asRecord(record.agent) ?? record);

  if (agent === null || typeof agent.id !== 'string' || !isAgentId(agent.id)) return null;

  const run = record === null ? null : asRecord(record.run);

  return {
    id: agent.id,
    url: typeof agent.url === 'string' ? agent.url : null,
    status: typeof agent.status === 'string' ? agent.status : '',
    runId: stringOrNull(agent.latestRunId) ?? stringOrNull(run?.id),
    runStatus: stringOrNull(run?.status),
  };
}

export function runStatusFrom(body: unknown): string | null {
  const record = asRecord(body);

  if (record === null || typeof record.status !== 'string') return null;

  return record.status;
}

export function usageRecord(body: unknown): Record<string, unknown> {
  const record = asRecord(body);

  if (record === null) return {};

  const nested = asRecord(record.usage) ?? asRecord(record.totalUsage);

  return nested ?? record;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;

  return value as Record<string, unknown>;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
