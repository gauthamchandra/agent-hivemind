import { expect, test } from 'bun:test';
import { HivemindError } from '@/domain/errors.ts';
import type { CliReleaseAsset } from '@/http/respond.ts';
import { bootHttpService } from '@/testing/boot.ts';
import { bearer, bootstrapCreatorKey, expectStatus, sendJson } from '@/testing/http.ts';

const versionedDownload =
  'https://github.com/gauthamchandra/agent-hivemind/releases/download/v0.2.0';

function asset(name: string, digest: string | null): CliReleaseAsset {
  return { name, digest, url: `${versionedDownload}/${name}` };
}

const fiveAssets: CliReleaseAsset[] = [
  asset('hivemind-darwin-x64', `sha256:${'a'.repeat(64)}`),
  asset('hivemind-darwin-arm64', `sha256:${'b'.repeat(64)}`),
  asset('hivemind-windows-x64.exe', `sha256:${'c'.repeat(64)}`),
  asset('hivemind-linux-x64', `sha256:${'d'.repeat(64)}`),
  asset('hivemind-linux-arm64', `sha256:${'e'.repeat(64)}`),
];

const fiveBinaries = [
  {
    os: 'darwin',
    arch: 'x64',
    name: 'hivemind-darwin-x64',
    url: `${versionedDownload}/hivemind-darwin-x64`,
    sha256: 'a'.repeat(64),
  },
  {
    os: 'darwin',
    arch: 'arm64',
    name: 'hivemind-darwin-arm64',
    url: `${versionedDownload}/hivemind-darwin-arm64`,
    sha256: 'b'.repeat(64),
  },
  {
    os: 'windows',
    arch: 'x64',
    name: 'hivemind-windows-x64.exe',
    url: `${versionedDownload}/hivemind-windows-x64.exe`,
    sha256: 'c'.repeat(64),
  },
  {
    os: 'linux',
    arch: 'x64',
    name: 'hivemind-linux-x64',
    url: `${versionedDownload}/hivemind-linux-x64`,
    sha256: 'd'.repeat(64),
  },
  {
    os: 'linux',
    arch: 'arm64',
    name: 'hivemind-linux-arm64',
    url: `${versionedDownload}/hivemind-linux-arm64`,
    sha256: 'e'.repeat(64),
  },
];

function fakeRelease(
  assets: readonly CliReleaseAsset[]
): () => Promise<readonly CliReleaseAsset[]> {
  return () => Promise.resolve(assets);
}

test('GET /hivemind-cli/catalog lists the five binaries, download URLs, and hashes', async () => {
  const ctx = await bootHttpService({ readLatestCliRelease: fakeRelease(fiveAssets) });
  const listed = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog');
  const curl = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog', undefined, {
    'user-agent': 'curl/8.5.0',
  });
  const browser = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog', undefined, {
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  });

  expectStatus(listed, 200);
  expectStatus(curl, 200);
  expectStatus(browser, 200);
  expect(listed.body).toEqual({ binaries: fiveBinaries });
  expect(curl.body).toEqual(listed.body);
  expect(browser.body).toEqual(listed.body);
});

test('GET /hivemind-cli/catalog needs no credential', async () => {
  const ctx = await bootHttpService({ readLatestCliRelease: fakeRelease(fiveAssets) });
  const listed = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog');

  expectStatus(listed, 200);
  expect(listed.body).toEqual({ binaries: fiveBinaries });
});

test('an asset with a missing or malformed digest is left out of the catalog', async () => {
  const ctx = await bootHttpService({
    readLatestCliRelease: fakeRelease([
      asset('hivemind-darwin-x64', null),
      asset('hivemind-darwin-arm64', 'sha256:not-a-hash'),
      asset('hivemind-windows-x64.exe', `sha256:${'c'.repeat(64)}`),
      asset('hivemind-linux-x64', `sha256:${'d'.repeat(64)}`),
      asset('hivemind-linux-arm64', `sha256:${'e'.repeat(64)}`),
    ]),
  });
  const listed = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog');

  expectStatus(listed, 200);
  expect(listed.body).toEqual({
    binaries: fiveBinaries.filter(
      binary => binary.name !== 'hivemind-darwin-x64' && binary.name !== 'hivemind-darwin-arm64'
    ),
  });
});

test('a latest release with none of the CLI assets returns an empty binaries list', async () => {
  const ctx = await bootHttpService({
    readLatestCliRelease: fakeRelease([asset('notes.txt', `sha256:${'f'.repeat(64)}`)]),
  });
  const listed = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog');

  expectStatus(listed, 200);
  expect(listed.body).toEqual({ binaries: [] });
});

test('GET /healthz still returns 200 and GET /v1/models still needs a credential', async () => {
  const ctx = await bootHttpService({ readLatestCliRelease: fakeRelease(fiveAssets) });
  const health = await fetch(`${ctx.server.url}/healthz`);
  const missing = await sendJson(ctx.server, 'GET', '/v1/models');
  const key = await bootstrapCreatorKey(ctx.server, ctx.bootstrap);
  const listed = await sendJson(ctx.server, 'GET', '/v1/models', undefined, bearer(key));

  expect(health.status).toBe(200);
  expectStatus(missing, 401);
  expectStatus(listed, 200);
});

test('GET /hivemind-cli is not the catalog', async () => {
  const ctx = await bootHttpService({ readLatestCliRelease: fakeRelease(fiveAssets) });
  const missing = await sendJson(ctx.server, 'GET', '/hivemind-cli');

  expectStatus(missing, 404);
});

test('catalog url and sha256 describe the same release payload', async () => {
  const ctx = await bootHttpService({ readLatestCliRelease: fakeRelease(fiveAssets) });
  const listed = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog');

  expectStatus(listed, 200);
  expect(listed.body).toEqual({ binaries: fiveBinaries });
  expect(JSON.stringify(listed.body)).not.toContain('/releases/latest/download/');
});

test('an asset with no versioned download URL is left out of the catalog', async () => {
  const ctx = await bootHttpService({
    readLatestCliRelease: fakeRelease([
      { name: 'hivemind-darwin-x64', digest: `sha256:${'a'.repeat(64)}`, url: null },
      ...fiveAssets.filter(item => item.name !== 'hivemind-darwin-x64'),
    ]),
  });
  const listed = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog');

  expectStatus(listed, 200);
  expect(listed.body).toEqual({
    binaries: fiveBinaries.filter(binary => binary.name !== 'hivemind-darwin-x64'),
  });
});

test('a GitHub Release read that fails is unavailable', async () => {
  const ctx = await bootHttpService({
    readLatestCliRelease: () =>
      Promise.reject(
        new HivemindError('unavailable', 'The service could not complete the request.')
      ),
  });
  const listed = await sendJson(ctx.server, 'GET', '/hivemind-cli/catalog');

  expectStatus(listed, 503);
});
