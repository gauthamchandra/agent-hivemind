import type { PlatformErrorClass, SendResult } from '@/domain/platform.ts';
import { cursorCapabilities } from '@/platform/cursor/map.ts';
import { asRecord, authorized, callName, json, readJson } from '@/platform/cursor/recorded-http.ts';
import type { ConformanceControls } from '@/ports/conformance.ts';

type TokenParts = {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
};
type StoredAgent = {
  id: string;
  name: string;
  status: string;
  url: string;
  runId: string;
  runStatus: string;
  usage: TokenParts;
};
type RecordedRequest = { method: string; path: string; body: unknown };
type World = {
  agents: StoredAgent[];
  calls: string[];
  requests: RecordedRequest[];
  queued: { operation: string; errorClass: PlatformErrorClass } | null;
  loseStart: boolean;
  sendResult: SendResult;
  failCancel: boolean;
  credential: string;
  modelItems: unknown;
};

const errorStatus: Record<PlatformErrorClass, number> = {
  auth: 401,
  rate_limited: 429,
  quota: 402,
  invalid: 400,
  not_found: 404,
  unavailable: 503,
};

/** Local Cloud Agents responses. The controls drive the next reply. Nothing here calls Cursor. */
export function startRecordedCursor(options: { credential: string; logs: string[] }) {
  const world: World = {
    agents: [],
    calls: [],
    requests: [],
    queued: null,
    loseStart: false,
    sendResult: 'accepted',
    failCancel: false,
    credential: options.credential,
    modelItems: [{ id: 'composer-2' }, { id: 'claude-4.6-sonnet-thinking' }],
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      return handle(world, request);
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
    requests: () => world.requests,
    setRunStatus(status: string) {
      const latest = world.agents.at(-1);

      if (latest !== undefined) latest.runStatus = status;
    },
    failNextCancel() {
      world.failCancel = true;
    },
    setTokens(tokens: TokenParts) {
      const latest = world.agents.at(-1);

      if (latest !== undefined) latest.usage = tokens;
    },
    setModelItems(items: unknown) {
      world.modelItems = items;
    },
    controls: controls(world, options.logs),
  };
}

function controls(world: World, logs: string[]): ConformanceControls {
  return {
    documentedCapabilities: cursorCapabilities,
    documentedStatuses: [
      { platform: 'ACTIVE', neutral: 'working' },
      { platform: 'IDLE', neutral: 'idle' },
      { platform: 'ARCHIVED', neutral: 'stopped' },
    ],
    unrecognizedStatus: 'not-a-status',
    credential: world.credential,
    promptMarker: 'PROMPT-MARKER-VALUE',
    messageMarker: 'MESSAGE-MARKER-VALUE',
    setPlatformStatus(status) {
      const latest = world.agents.at(-1);

      if (latest === undefined) return;

      latest.status = status;

      if (status === 'ACTIVE') latest.runStatus = 'RUNNING';
    },
    queueError(operation, errorClass) {
      world.queued = { operation, errorClass };
    },
    setSendResult(result) {
      world.sendResult = result;
    },
    setReportedUsage(value) {
      const latest = world.agents.at(-1);

      if (latest !== undefined) {
        latest.usage = {
          inputTokens: value,
          outputTokens: 0,
          cacheWriteTokens: 0,
          cacheReadTokens: 0,
        };
      }
    },
    logs: () => logs,
    calls: () => world.calls,
    loseNextStartResponse() {
      world.loseStart = true;
    },
  };
}

async function handle(world: World, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const body = await readJson(request);
  const name = callName(request.method, url.pathname);

  world.calls.push(name);
  world.requests.push({ method: request.method, path: url.pathname, body });

  if (!authorized(request, world.credential)) return json(401, { code: 'unauthorized' });

  const queued = queuedResponse(world, name);

  if (queued !== null) return queued;

  return route(world, request.method, url.pathname, body);
}

function queuedResponse(world: World, name: string): Response | null {
  if (world.queued?.operation !== name) return null;

  const errorClass = world.queued.errorClass;

  world.queued = null;

  if (errorClass === 'rate_limited') {
    return new Response(JSON.stringify({ code: 'rate_limited' }), {
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': '2' },
    });
  }

  return json(errorStatus[errorClass], { code: errorClass });
}

function route(world: World, method: string, path: string, body: unknown): Response {
  if (method === 'GET' && path === '/v1/me') return json(200, { apiKeyName: 'recorded' });
  if (method === 'GET' && path === '/v1/models') return json(200, { items: world.modelItems });
  if (method === 'POST' && path === '/v1/agents') return createAgent(world, body);

  const agent = world.agents.find(item => path.startsWith(`/v1/agents/${item.id}`));

  if (agent === undefined) return json(404, { code: 'not_found' });

  const rest = path.slice(`/v1/agents/${agent.id}`.length);

  if (method === 'GET' && rest === '') return json(200, agentJson(agent));
  if (method === 'GET' && rest === `/runs/${agent.runId}`) {
    return json(200, { id: agent.runId, status: agent.runStatus });
  }

  if (method === 'GET' && rest === '/usage') return json(200, agent.usage);
  if (method === 'POST' && rest === '/runs') return followUp(world, agent);
  if (method === 'POST' && rest === `/runs/${agent.runId}/cancel`) return cancel(world, agent);
  if (method === 'POST' && rest === '/archive') return archive(agent);

  return json(404, { code: 'not_found' });
}

function createAgent(world: World, body: unknown): Response {
  const record = asRecord(body);
  const id = typeof record?.agentId === 'string' ? record.agentId : '';

  if (!id.startsWith('bc-')) return json(400, { code: 'invalid' });
  if (world.agents.some(item => item.id === id)) return json(409, { code: 'agent_id_conflict' });

  const agent: StoredAgent = {
    id,
    name: typeof record?.name === 'string' ? record.name : '',
    status: 'ACTIVE',
    url: `https://cursor.com/agents/${id}`,
    runId: `run-${world.agents.length + 1}`,
    runStatus: 'FINISHED',
    usage: { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 },
  };

  world.agents.push(agent);

  if (world.loseStart) {
    world.loseStart = false;

    return json(503, { code: 'unavailable' });
  }

  return json(200, {
    agent: agentJson(agent),
    run: { id: agent.runId, agentId: agent.id, status: agent.runStatus },
  });
}

function followUp(world: World, agent: StoredAgent): Response {
  if (world.sendResult === 'rate_limited') {
    return new Response(JSON.stringify({ code: 'rate_limited' }), {
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': '2' },
    });
  }

  if (world.sendResult === 'gone') return json(404, { code: 'not_found' });

  if (
    world.sendResult === 'busy' ||
    agent.runStatus === 'CREATING' ||
    agent.runStatus === 'RUNNING'
  ) {
    return json(409, { code: 'agent_busy' });
  }

  agent.runStatus = 'CREATING';

  return json(200, { run: { id: agent.runId, status: 'CREATING' } });
}

function cancel(world: World, agent: StoredAgent): Response {
  if (world.failCancel) {
    world.failCancel = false;

    return json(404, { code: 'not_found' });
  }

  if (agent.runStatus !== 'CREATING' && agent.runStatus !== 'RUNNING') {
    return json(409, { code: 'run_not_cancellable' });
  }

  agent.runStatus = 'CANCELLED';

  return json(200, { id: agent.runId });
}

function archive(agent: StoredAgent): Response {
  agent.status = 'ARCHIVED';

  return json(200, { id: agent.id });
}

function agentJson(agent: StoredAgent) {
  return {
    id: agent.id,
    name: agent.name,
    status: agent.status,
    url: agent.url,
    latestRunId: agent.runId,
  };
}
