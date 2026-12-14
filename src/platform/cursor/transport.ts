import { PlatformError } from '@/domain/platform.ts';
import type { CursorReply } from '@/platform/cursor/client.ts';
import { type createCursorClient, timeoutFor } from '@/platform/cursor/client.ts';
import { errorCode } from '@/platform/cursor/map.ts';
import {
  type AgentSnapshot,
  agentPath,
  failure,
  readAgent,
  runStatusFrom,
} from '@/platform/cursor/reply.ts';
import type { PlatformConnection } from '@/ports/platform.ts';

export type Client = ReturnType<typeof createCursorClient>;

export function call(
  client: Client,
  connection: PlatformConnection,
  method: string,
  path: string,
  operation: 'start' | 'other',
  body?: unknown
): Promise<CursorReply> {
  return client.call({
    apiKey: connection.secret,
    method,
    path,
    timeoutMs: timeoutFor(operation),
    ...(body === undefined ? {} : { body }),
  });
}

export async function requireAgent(
  client: Client,
  connection: PlatformConnection,
  ref: string
): Promise<AgentSnapshot> {
  const agent = await readOptionalAgent(client, connection, ref);

  if (agent === null) {
    throw new PlatformError('not_found', 'The platform does not know that session.');
  }

  return agent;
}

export async function readOptionalAgent(
  client: Client,
  connection: PlatformConnection,
  ref: string
): Promise<AgentSnapshot | null> {
  const reply = await call(client, connection, 'GET', agentPath(ref), 'other');

  if (reply.status === 404) return null;
  if (reply.status < 200 || reply.status >= 300) throw failure(reply);

  const agent = readAgent(reply.body);

  if (agent === null) {
    throw new PlatformError('unavailable', 'The platform did not return the session.');
  }

  return agent;
}

export async function runStatusOf(
  client: Client,
  connection: PlatformConnection,
  ref: string,
  agent: AgentSnapshot
): Promise<string | null> {
  if (agent.status !== 'ACTIVE' || agent.runId === null) return agent.runStatus;

  const reply = await call(
    client,
    connection,
    'GET',
    `${agentPath(ref)}/runs/${encodeURIComponent(agent.runId)}`,
    'other'
  );

  if (reply.status === 404) return agent.runStatus;
  if (reply.status < 200 || reply.status >= 300) throw failure(reply);

  return runStatusFrom(reply.body) ?? agent.runStatus;
}

export async function cancelRun(
  client: Client,
  connection: PlatformConnection,
  ref: string,
  runId: string
): Promise<void> {
  const reply = await call(
    client,
    connection,
    'POST',
    `${agentPath(ref)}/runs/${encodeURIComponent(runId)}/cancel`,
    'other'
  );

  if (reply.status === 404) return;
  if (reply.status === 409 && errorCode(reply.body) === 'run_not_cancellable') return;
  if (reply.status < 200 || reply.status >= 300) throw failure(reply);
}
