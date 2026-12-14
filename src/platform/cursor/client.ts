import { PlatformError } from '@/domain/platform.ts';

export type CursorReply = {
  status: number;
  body: unknown;
  retryAfterSeconds: number | null;
};

export type CursorCall = {
  apiKey: string;
  method: string;
  path: string;
  body?: unknown;
  timeoutMs: number;
};

const startTimeoutMs = 30_000;
const otherTimeoutMs = 15_000;

export function timeoutFor(operation: 'start' | 'other'): number {
  return operation === 'start' ? startTimeoutMs : otherTimeoutMs;
}

/**
 * One call to the Cloud Agents API. A redirect is not followed: the key is on the
 * request, and the next host must not receive it.
 */
export function createCursorClient(options: { baseUrl: string; fetchImpl?: typeof fetch }): {
  call(input: CursorCall): Promise<CursorReply>;
} {
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    async call(input) {
      const target = new URL(input.path, checkedBase(options.baseUrl));

      try {
        const response = await fetchImpl(target, {
          method: input.method,
          redirect: 'manual',
          signal: AbortSignal.timeout(input.timeoutMs),
          headers: headers(input.apiKey, input.body !== undefined),
          ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
        });

        return {
          status: response.status,
          body: await readBody(response),
          retryAfterSeconds: retryAfter(response.headers.get('retry-after')),
        };
      } catch (error) {
        if (error instanceof PlatformError) throw error;

        throw new PlatformError('unavailable', 'The platform did not answer.');
      }
    },
  };
}

function checkedBase(baseUrl: string): URL {
  let url: URL;

  try {
    url = new URL(baseUrl);
  } catch {
    throw new PlatformError('invalid', 'The platform address is not a valid address.');
  }

  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';

  if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) return url;

  throw new PlatformError('invalid', 'The platform address must use https.');
}

function headers(apiKey: string, hasBody: boolean): Headers {
  const value = new Headers({
    authorization: `Basic ${Buffer.from(`${apiKey}:`).toString('base64')}`,
    accept: 'application/json',
  });

  if (hasBody) value.set('content-type', 'application/json');

  return value;
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();

  if (text.length === 0) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function retryAfter(header: string | null): number | null {
  if (header === null) return null;

  const seconds = Number(header);

  if (!Number.isInteger(seconds) || seconds < 0) return null;

  return seconds;
}
