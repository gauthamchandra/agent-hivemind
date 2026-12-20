import { HivemindError } from '@/domain/errors.ts';
import type { CliReleaseAsset } from '@/http/respond.ts';

const defaultApiBase = 'https://api.github.com';
const latestReleasePath = '/repos/gauthamchandra/agent-hivemind/releases/latest';
const versionedDownloadPrefix =
  'https://github.com/gauthamchandra/agent-hivemind/releases/download/';
const readTimeoutMs = 10_000;
/** Unauthenticated GitHub allows 60 reads an hour. Five minutes keeps this process under that. */
export const cliReleaseCacheMs = 5 * 60 * 1000;

type CachedRelease = {
  apiBase: string;
  readAt: number;
  assets: readonly CliReleaseAsset[];
};

let cachedRelease: CachedRelease | null = null;
let inFlight: { apiBase: string; read: Promise<readonly CliReleaseAsset[]> } | null = null;

/**
 * Read the asset names, versioned download URLs, and GitHub SHA-256 digests
 * on the latest GitHub Release.
 *
 * <p>The catalog cannot bake those hashes into the image of the same release: the image is
 * built from the tag, and the binaries are uploaded after that release exists. A missing
 * latest release is an empty list. Any other failure is unavailable, and the error does not
 * repeat the GitHub address. A successful read is reused for {@link cliReleaseCacheMs} so a
 * public catalog cannot burn the unauthenticated GitHub quota. Concurrent callers
 * share one in-flight read.
 */
export async function readLatestGithubCliRelease(options?: {
  apiBase?: string;
}): Promise<readonly CliReleaseAsset[]> {
  const apiBase = options?.apiBase ?? defaultApiBase;
  const cached = cachedAssets(apiBase);

  if (cached !== null) return cached;
  if (inFlight !== null && inFlight.apiBase === apiBase) return inFlight.read;

  const read = fetchLatestAssets(apiBase).then(assets => {
    cachedRelease = { apiBase, readAt: Date.now(), assets };

    return assets;
  });

  inFlight = { apiBase, read };

  return read.finally(() => {
    if (inFlight?.read === read) inFlight = null;
  });
}

function cachedAssets(apiBase: string): readonly CliReleaseAsset[] | null {
  if (cachedRelease === null || cachedRelease.apiBase !== apiBase) return null;
  if (Date.now() - cachedRelease.readAt >= cliReleaseCacheMs) return null;

  return cachedRelease.assets;
}

async function fetchLatestAssets(apiBase: string): Promise<readonly CliReleaseAsset[]> {
  const target = new URL(latestReleasePath, checkedBase(apiBase));

  let response: Response;

  try {
    response = await fetch(target, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(readTimeoutMs),
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'agent-hivemind',
        'x-github-api-version': '2022-11-28',
      },
    });
  } catch {
    throw new HivemindError('unavailable', 'The service could not complete the request.');
  }

  if (response.status === 404) return [];

  if (response.status !== 200) {
    throw new HivemindError('unavailable', 'The service could not complete the request.');
  }

  return assetsFrom(await readJson(response));
}

function checkedBase(apiBase: string): URL {
  let url: URL;

  try {
    url = new URL(apiBase);
  } catch {
    throw new HivemindError('unavailable', 'The service could not complete the request.');
  }

  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';

  if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) return url;

  throw new HivemindError('unavailable', 'The service could not complete the request.');
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new HivemindError('unavailable', 'The service could not complete the request.');
  }
}

function assetsFrom(body: unknown): CliReleaseAsset[] {
  if (!isRow(body) || !Array.isArray(body.assets)) {
    throw new HivemindError('unavailable', 'The service could not complete the request.');
  }

  return body.assets.flatMap(asset => {
    if (!isRow(asset) || typeof asset.name !== 'string') return [];

    const digest = typeof asset.digest === 'string' ? asset.digest : null;
    const url = versionedDownloadUrl(asset.browser_download_url);

    return [{ name: asset.name, digest, url }];
  });
}

function versionedDownloadUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!value.startsWith(versionedDownloadPrefix)) return null;

  return value;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
