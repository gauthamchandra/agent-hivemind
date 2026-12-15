import { createHmac } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { webhookTimeoutMs } from '@/domain/background-jobs.ts';
import { checkedAddresses } from '@/notify/address.ts';

type RequestInitWithTls = RequestInit & { tls?: { serverName?: string; ca?: string } };

export type SignedPostOptions = {
  url: string;
  secret: string;
  timeoutMs?: number;
  fetch?: (input: string, init: RequestInitWithTls) => Promise<Response>;
  lookupHost?: (host: string) => Promise<string[]>;
  /** For tests only: a certificate to trust in addition to the system's, so a test server can answer over https. */
  trustedCertificate?: string;
  /** For tests only: replaces the check that an address is public, so a test server on loopback can answer over https. */
  checkAddresses?: (target: URL) => Promise<string[]>;
  /** Noun in a failure sentence. The webhook uses "webhook". */
  subject: string;
  /** What was sent, in a failure sentence. The webhook uses "notification". */
  payload: string;
  extraHeaders?: Record<string, string>;
};

/** Sign `timestamp.body` so a receiver can reject a request it did not expect. */
export function webhookSignature(secret: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/** The error code on a failure, or the error name when it has no code. Never the message. */
export function failureCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const name = error instanceof Error ? error.name : 'unknown';
  const candidate = typeof code === 'string' ? code : name;

  return /^[A-Za-z0-9_]{1,64}$/.test(candidate) ? candidate : 'unknown';
}

/**
 * POST one signed JSON body to an address that passed the webhook address check.
 *
 * <p>The whole call, from the name lookup to the headers of the response, is cut off after
 * {@code timeoutMs}. A redirect is refused. The request connects to an address that was checked
 * and verifies the certificate against the original host name. On https the Host header carries
 * that name without the port, because Bun checks the certificate against the Host header and the
 * port would make every name fail. A failure names an error code or a status, never the address,
 * the host, or the body.
 */
export function postSigned(
  options: SignedPostOptions,
  body: string,
  timestamp: string
): Promise<void> {
  const resolve = lookupFailingWithCodeOnly(options.lookupHost ?? defaultLookup, options.subject);
  const timeoutMs = options.timeoutMs ?? webhookTimeoutMs;

  return withinTime(timeoutMs, options.subject, signal =>
    send(options, resolve, body, timestamp, signal)
  );
}

/**
 * A resolver error can carry the host name, as Node's `getaddrinfo ENOTFOUND <host>` does, and a
 * receiver address can be a secret, so only the error code of a failed lookup is kept.
 */
function lookupFailingWithCodeOnly(
  lookUp: (host: string) => Promise<string[]>,
  subject: string
): (host: string) => Promise<string[]> {
  return async host => {
    try {
      return await lookUp(host);
    } catch (error) {
      const code = failureCode(error);

      throw Object.assign(new Error(`The ${subject} name could not be resolved (${code}).`), {
        code,
      });
    }
  };
}

async function send(
  options: SignedPostOptions,
  resolve: (host: string) => Promise<string[]>,
  body: string,
  timestamp: string,
  signal: AbortSignal
): Promise<void> {
  const target = new URL(options.url);
  const addresses = await (options.checkAddresses ?? (url => checkedAddresses(url, resolve)))(
    target
  );
  const headers = {
    host: target.protocol === 'https:' ? target.hostname : target.host,
    'content-type': 'application/json',
    ...options.extraHeaders,
    'hivemind-timestamp': timestamp,
    'hivemind-signature': `v1=${webhookSignature(options.secret, timestamp, body)}`,
  };
  const status = await postToFirstAddress(options, target, addresses, headers, body, signal);

  if (status >= 300 && status < 400) {
    throw coded(`The ${options.subject} refused to follow a redirect.`, 'redirect');
  }

  if (status < 200 || status > 299) {
    throw coded(
      `The ${options.subject} did not accept the ${options.payload} (HTTP ${status}).`,
      `HTTP_${status}`
    );
  }
}

/** Try each address in turn. Only a connection that fails moves on: an answer, even an error, ends it. */
async function postToFirstAddress(
  options: SignedPostOptions,
  target: URL,
  addresses: string[],
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal
): Promise<number> {
  const fetchOnce = options.fetch ?? fetch;
  let failure = coded(`The ${options.subject} request failed (no address).`, 'no_address');

  for (const address of addresses) {
    const requestUrl = new URL(target.toString());

    requestUrl.hostname = address.includes(':') ? `[${address}]` : address;

    try {
      const response = await fetchOnce(requestUrl.toString(), {
        method: 'POST',
        redirect: 'manual',
        keepalive: false,
        headers,
        body,
        signal,
        ...tlsFor(target, options.trustedCertificate),
      });

      response.body?.cancel().catch(() => undefined);

      return response.status;
    } catch (error) {
      const code = failureCode(error);

      failure = coded(`The ${options.subject} request failed (${code}).`, code);
    }
  }

  throw failure;
}

function tlsFor(target: URL, trustedCertificate: string | undefined): RequestInitWithTls {
  if (target.protocol !== 'https:') return {};

  const host = target.hostname.replace(/^\[|\]$/g, '');

  return {
    tls: {
      ...(isIP(host) === 0 ? { serverName: host } : {}),
      ...(trustedCertificate === undefined ? {} : { ca: trustedCertificate }),
    },
  };
}

function coded(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

async function withinTime<T>(
  timeoutMs: number,
  subject: string,
  work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(coded(`The ${subject} did not answer in time.`, 'timeout'));
    }, timeoutMs);
  });
  const workPromise = work(controller.signal);

  try {
    return await Promise.race([workPromise, expired]);
  } finally {
    clearTimeout(timer);
    workPromise.catch(() => undefined);
  }
}

async function defaultLookup(host: string): Promise<string[]> {
  const rows = await lookup(host, { all: true, verbatim: true });

  return rows.map(row => row.address);
}
