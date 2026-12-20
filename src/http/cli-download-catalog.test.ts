import { expect, test } from 'bun:test';
import { HivemindError } from '@/domain/errors.ts';
import type { CliReleaseAsset } from '@/http/respond.ts';
import { bootHttpService } from '@/testing/boot.ts';
import { bearer, bootstrapCreatorKey, expectStatus, sendJson } from '@/testing/http.ts';

const latestDownload = 'https://github.com/gauthamchandra/agent-hivemind/releases/latest/download';

const fiveAssets: CliReleaseAsset[] = [
  { name: 'hivemind-darwin-x64', digest: `sha256:${'a'.repeat(64)}` },
  { name: 'hivemind-darwin-arm64', digest: `sha256:${'b'.repeat(64)}` },
  { name: 'hivemind-windows-x64.exe', digest: `sha256:${'c'.repeat(64)}` },
  { name: 'hivemind-linux-x64', digest: `sha256:${'d'.repeat(64)}` },
  { name: 'hivemind-linux-arm64', digest: `sha256:${'e'.repeat(64)}` },
];

const fiveBinaries = [
  {
    os: 'darwin',
    arch: 'x64',
    name: 'hivemind-darwin-x64',
    url: `${latestDownload}/hivemind-darwin-x64`,
    sha256: 'a'.repeat(64),
  },
  {
    os: 'darwin',
    arch: 'arm64',
    name: 'hivemind-darwin-arm64',
    url: `${latestDownload}/hivemind-darwin-arm64`,
    sha256: 'b'.repeat(64),
  },
  {
    os: 'windows',
    arch: 'x64',
    name: 'hivemind-windows-x64.exe',
    url: `${latestDownload}/hivemind-windows-x64.exe`,
    sha256: 'c'.repeat(64),
  },
  {
    os: 'linux',
    arch: 'x64',
    name: 'hivemind-linux-x64',
    url: `${latestDownload}/hivemind-linux-x64`,
    sha256: 'd'.repeat(64),
  },
  {
    os: 'linux',
    arch: 'arm64',
    name: 'hivemind-linux-arm64',
    url: `${latestDownload}/hivemind-linux-arm64`,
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
      { name: 'hivemind-darwin-x64', digest: null },
      { name: 'hivemind-darwin-arm64', digest: 'sha256:not-a-hash' },
      { name: 'hivemind-windows-x64.exe', digest: `sha256:${'c'.repeat(64)}` },
      { name: 'hivemind-linux-x64', digest: `sha256:${'d'.repeat(64)}` },
      { name: 'hivemind-linux-arm64', digest: `sha256:${'e'.repeat(64)}` },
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
    readLatestCliRelease: fakeRelease([{ name: 'notes.txt', digest: `sha256:${'f'.repeat(64)}` }]),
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
