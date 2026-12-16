import type { NeutralStatus } from '@/domain/model.ts';
import { PlatformError, type SendResult } from '@/domain/platform.ts';
import { createCursorClient } from '@/platform/cursor/client.ts';
import {
  agentIdFor,
  createBody,
  cursorCapabilities,
  cursorDescription,
  mapAgentStatus,
  statusIsRecognized,
  tokenTotal,
} from '@/platform/cursor/map.ts';
import { listCursorModels } from '@/platform/cursor/models.ts';
import {
  type AgentSnapshot,
  agentPath,
  failure,
  readAgent,
  sendResult,
  started,
  usageRecord,
} from '@/platform/cursor/reply.ts';
import {
  type Client,
  call,
  cancelRun,
  readOptionalAgent,
  requireAgent,
  runStatusOf,
} from '@/platform/cursor/transport.ts';
import type {
  FindResult,
  PlatformAdapter,
  PlatformConnection,
  StartSessionInput,
  StartSessionResult,
} from '@/ports/platform.ts';

const defaultBaseUrl = 'https://api.cursor.com';

type Log = (line: string) => void;

/**
 * The Cursor Cloud Agents adapter. Session refs are the platform's `bc-` ids.
 * An archived agent is an ended session: this adapter never unarchives one.
 */
export function createCursorAdapter(options?: {
  baseUrl?: string;
  log?: (line: string) => void;
}): PlatformAdapter {
  const client = createCursorClient({
    baseUrl: options?.baseUrl ?? defaultBaseUrl,
  });
  const log = options?.log ?? (line => console.warn(line));
  const floors = new Map<string, number>();
  const ended = new Set<string>();

  return {
    probe: connection => probe(client, connection),
    start: (connection, input) => start(client, connection, input),
    readStatus: (connection, ref) => readStatus(client, connection, ref, log),
    readMany: (connection, refs) => readMany(client, connection, refs, log),
    send: (connection, ref, body) => send(client, connection, ref, body, ended),
    suspend: () => Promise.resolve(),
    end: (connection, ref) => end(client, connection, ref, ended),
    readUsage: (connection, ref) => readUsage(client, connection, ref, floors, log),
    describe: () => cursorDescription(),
    findByKey: (connection, key) => findByKey(client, connection, key),
    listModels: connection => listCursorModels(client, connection),
  };
}

async function probe(client: Client, connection: PlatformConnection) {
  const reply = await call(client, connection, 'GET', '/v1/me', 'other');

  if (reply.status >= 200 && reply.status < 300) return { capabilities: cursorCapabilities };

  throw failure(reply);
}

async function start(
  client: Client,
  connection: PlatformConnection,
  input: StartSessionInput
): Promise<StartSessionResult> {
  const body = createBody(input);
  const reply = await call(client, connection, 'POST', '/v1/agents', 'start', body);

  if (reply.status === 409) return started(await agentAfterConflict(client, connection, body));

  if (reply.status < 200 || reply.status >= 300) throw failure(reply);

  const agent = readAgent(reply.body);

  if (agent === null) {
    throw new PlatformError('unavailable', 'The platform did not return the session.');
  }

  return started(agent);
}

async function agentAfterConflict(
  client: Client,
  connection: PlatformConnection,
  body: Record<string, unknown>
): Promise<AgentSnapshot> {
  try {
    const existing = await readOptionalAgent(client, connection, String(body.agentId));

    if (existing !== null) return existing;
  } catch (error) {
    if (!(error instanceof PlatformError)) throw error;
  }

  throw new PlatformError('unavailable', 'The platform did not return the session.');
}

async function readMany(
  client: Client,
  connection: PlatformConnection,
  refs: readonly string[],
  log: Log
) {
  const rows: { platformSessionRef: string; status: NeutralStatus }[] = [];

  for (const ref of refs) {
    const status = await readStatus(client, connection, ref, log);

    rows.push({ platformSessionRef: ref, status: status.status });
  }

  return rows;
}

async function readStatus(
  client: Client,
  connection: PlatformConnection,
  ref: string,
  log: Log
): Promise<{ status: NeutralStatus }> {
  const agent = await requireAgent(client, connection, ref);
  const runStatus = await runStatusOf(client, connection, ref, agent);
  const status = mapAgentStatus(agent.status, runStatus);

  if (!statusIsRecognized(agent.status, runStatus)) {
    log(`Unrecognized platform status ${agent.status}/${runStatus ?? 'none'} mapped to working.`);
  }

  if (runStatus === 'ERROR') log('A run in error left the session idle.');

  return { status };
}

async function send(
  client: Client,
  connection: PlatformConnection,
  ref: string,
  body: string,
  ended: Set<string>
): Promise<SendResult> {
  if (ended.has(ref)) return 'gone';

  const agent = await readOptionalAgent(client, connection, ref);

  if (ended.has(ref) || agent === null || agent.status === 'ARCHIVED') return 'gone';

  const reply = await call(client, connection, 'POST', `${agentPath(ref)}/runs`, 'other', {
    prompt: { text: body },
  });

  return sendResult(reply);
}

async function end(
  client: Client,
  connection: PlatformConnection,
  ref: string,
  ended: Set<string>
): Promise<void> {
  if (ended.has(ref)) return;

  const agent = await readOptionalAgent(client, connection, ref);

  if (agent === null || agent.status === 'ARCHIVED') {
    ended.add(ref);

    return;
  }

  const runStatus = await runStatusOf(client, connection, ref, agent);

  if (agent.runId !== null && (runStatus === 'CREATING' || runStatus === 'RUNNING')) {
    await cancelRun(client, connection, ref, agent.runId);
  }

  const reply = await call(client, connection, 'POST', `${agentPath(ref)}/archive`, 'other');

  if (reply.status < 200 || reply.status >= 300) throw failure(reply);

  ended.add(ref);
}

async function readUsage(
  client: Client,
  connection: PlatformConnection,
  ref: string,
  floors: Map<string, number>,
  log: Log
): Promise<number> {
  const reply = await call(client, connection, 'GET', `${agentPath(ref)}/usage`, 'other');

  if (reply.status < 200 || reply.status >= 300) throw failure(reply);

  const reading = tokenTotal(usageRecord(reply.body));

  if (reading === null) {
    throw new PlatformError(
      'unavailable',
      'The platform sent a usage reading that is not a number.'
    );
  }

  const earlier = floors.get(ref) ?? 0;

  if (reading < earlier) {
    log('A usage reading went backwards. The earlier reading was kept.');

    return earlier;
  }

  floors.set(ref, reading);

  return reading;
}

async function findByKey(
  client: Client,
  connection: PlatformConnection,
  idempotencyKey: string
): Promise<FindResult> {
  try {
    const ref = agentIdFor(idempotencyKey);
    const reply = await call(client, connection, 'GET', `/v1/agents/${ref}`, 'other');

    if (reply.status === 404) return { outcome: 'absent' };
    if (reply.status < 200 || reply.status >= 300) return { outcome: 'inconclusive' };

    const agent = readAgent(reply.body);

    if (agent === null) return { outcome: 'inconclusive' };

    return { outcome: 'found', platformSessionRef: agent.id, address: agent.url };
  } catch (error) {
    if (error instanceof PlatformError) return { outcome: 'inconclusive' };

    throw error;
  }
}
