import { expect, test } from 'bun:test';
import {
  agentIdFor,
  classForStatus,
  createBody,
  errorCode,
  mapAgentStatus,
  tokenTotal,
} from '@/platform/cursor/map.ts';
import { usageRecord } from '@/platform/cursor/reply.ts';
import type { StartSessionInput } from '@/ports/platform.ts';

test('an agent id is a stable bc- id derived from the key', () => {
  const first = agentIdFor('ses_planner');

  expect(agentIdFor('ses_planner')).toBe(first);
  expect(first.startsWith('bc-')).toBe(true);
  expect(first).not.toContain('plat_');
  expect(agentIdFor('ses_other')).not.toBe(first);
});

test('a running turn is working, and a finished turn is idle', () => {
  expect(mapAgentStatus('ACTIVE', 'CREATING')).toBe('working');
  expect(mapAgentStatus('ACTIVE', 'RUNNING')).toBe('working');
  expect(mapAgentStatus('ACTIVE', 'FINISHED')).toBe('idle');
  expect(mapAgentStatus('ACTIVE', 'CANCELLED')).toBe('idle');
  expect(mapAgentStatus('ACTIVE', 'EXPIRED')).toBe('idle');
  expect(mapAgentStatus('ACTIVE', 'ERROR')).toBe('idle');
  expect(mapAgentStatus('ACTIVE', null)).toBe('working');
  expect(mapAgentStatus('IDLE', null)).toBe('idle');
  expect(mapAgentStatus('ARCHIVED', null)).toBe('stopped');
  expect(mapAgentStatus('NOT-A-STATUS', null)).toBe('working');
});

test('a server error stays unavailable even when the body names a quota', () => {
  expect(classForStatus(503, 'quota_exceeded')).toBe('unavailable');
  expect(errorCode({ error: { code: 'agent_busy', message: 'busy' } })).toBe('agent_busy');
  expect(errorCode({ code: 'agent_id_conflict' })).toBe('agent_id_conflict');
});

test('usage is the sum of input, output, and cache tokens', () => {
  expect(
    tokenTotal({
      inputTokens: 3,
      outputTokens: 5,
      cacheWriteTokens: 7,
      cacheReadTokens: 11,
      totalTokens: 999,
    })
  ).toBe(26);
  expect(tokenTotal({ inputTokens: 4 })).toBe(4);
  expect(tokenTotal({})).toBeNull();
  expect(tokenTotal({ inputTokens: -1 })).toBeNull();
  expect(
    tokenTotal(
      usageRecord({
        totalUsage: { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 1, cacheReadTokens: 1 },
        runs: [{ usage: { inputTokens: 99 } }],
      })
    )
  ).toBe(4);
});

test('a start body sends the agent id and the caller model id, and does not send a session secret', () => {
  const body = createBody(startInput());
  const encoded = JSON.stringify(body);

  expect(body.agentId).toBe(agentIdFor('ses_planner'));
  expect(body.model).toEqual({ id: 'composer-2' });
  expect(body).not.toHaveProperty('envVars');
  expect(encoded).not.toContain('secret-value');
  expect(encoded).not.toContain('on-behalf');
  expect(encoded).not.toContain('other-tier');
});

function startInput(): StartSessionInput {
  return {
    prompt: 'Plan the work. Enrollment code enr_once.',
    title: 'Checkout - Planner 1',
    idempotencyKey: 'ses_planner',
    modelId: 'composer-2',
    settings: {
      model_tier: 'other-tier',
      repositories: ['https://github.com/example/repo'],
      platform_settings: {},
      role_tiers: {},
    },
    secret: { name: 'HIVEMIND_TOKEN', value: 'secret-value' },
    onBehalfOf: 'on-behalf',
    usageCeiling: 10,
    tags: { workspaceId: 'ws_default', groupId: 'grp', sessionId: 'ses_planner', role: 'planner' },
  };
}
