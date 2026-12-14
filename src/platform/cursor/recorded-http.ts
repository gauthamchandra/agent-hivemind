export function callName(method: string, path: string): string {
  if (method === 'POST' && path === '/v1/agents') return 'start';
  if (method === 'GET' && path === '/v1/me') return 'probe';
  if (method === 'POST' && path.endsWith('/runs')) return 'send';
  if (method === 'POST' && path.endsWith('/archive')) return 'end';
  if (method === 'POST' && path.endsWith('/unarchive')) return 'unarchive';
  if (method === 'POST' && path.endsWith('/cancel')) return 'cancel';
  if (method === 'GET' && path.endsWith('/usage')) return 'readUsage';
  if (method === 'GET' && /^\/v1\/agents\/[^/]+$/.test(path)) return 'readStatus';

  return 'other';
}

export function authorized(request: Request, credential: string): boolean {
  const expected = `Basic ${Buffer.from(`${credential}:`).toString('base64')}`;

  return request.headers.get('authorization') === expected;
}

export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();

  if (text.length === 0) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;

  return value as Record<string, unknown>;
}
