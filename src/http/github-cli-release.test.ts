import { expect, test } from 'bun:test';
import { HivemindError } from '@/domain/errors.ts';
import { readLatestGithubCliRelease } from '@/http/github-cli-release.ts';
import { runAfterTest } from '@/testing/teardown.ts';

function serveRelease(handler: (request: Request) => Response | Promise<Response>): {
  apiBase: string;
  calls: () => number;
} {
  let calls = 0;
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      calls += 1;

      return handler(request);
    },
  });

  runAfterTest(() => server.stop(true));

  return {
    apiBase: `http://127.0.0.1:${server.port}`,
    calls: () => calls,
  };
}

async function expectUnavailable(read: Promise<unknown>): Promise<void> {
  const error = await read.then(
    () => null,
    (caught: unknown) => caught
  );

  expect(error).toBeInstanceOf(HivemindError);
  expect(error).toMatchObject({
    code: 'unavailable',
    message: 'The service could not complete the request.',
  });
  expect(String(error)).not.toContain('127.0.0.1');
  expect(String(error)).not.toContain('api.github.com');
  expect(String(error)).not.toContain('example.invalid');
}

test('the GitHub Release read copies each asset name and digest from the latest release', async () => {
  const release = serveRelease(request => {
    const path = new URL(request.url).pathname;

    if (path !== '/repos/gauthamchandra/agent-hivemind/releases/latest') {
      return new Response('missing', { status: 404 });
    }

    return Response.json({
      tag_name: 'v0.2.0',
      assets: [
        {
          name: 'hivemind-linux-x64',
          digest: `sha256:${'d'.repeat(64)}`,
          browser_download_url:
            'https://github.com/gauthamchandra/agent-hivemind/releases/download/v0.2.0/hivemind-linux-x64',
        },
      ],
    });
  });
  const assets = await readLatestGithubCliRelease({ apiBase: release.apiBase });

  expect(assets).toEqual([
    {
      name: 'hivemind-linux-x64',
      digest: `sha256:${'d'.repeat(64)}`,
      url: 'https://github.com/gauthamchandra/agent-hivemind/releases/download/v0.2.0/hivemind-linux-x64',
    },
  ]);
});

test('concurrent reads of a cold cache share one GitHub read', async () => {
  const release = serveRelease(async () => {
    await Bun.sleep(50);

    return Response.json({
      assets: [
        {
          name: 'hivemind-linux-x64',
          digest: `sha256:${'d'.repeat(64)}`,
          browser_download_url:
            'https://github.com/gauthamchandra/agent-hivemind/releases/download/v0.2.0/hivemind-linux-x64',
        },
      ],
    });
  });
  const [first, second] = await Promise.all([
    readLatestGithubCliRelease({ apiBase: release.apiBase }),
    readLatestGithubCliRelease({ apiBase: release.apiBase }),
  ]);

  expect(first).toEqual([
    {
      name: 'hivemind-linux-x64',
      digest: `sha256:${'d'.repeat(64)}`,
      url: 'https://github.com/gauthamchandra/agent-hivemind/releases/download/v0.2.0/hivemind-linux-x64',
    },
  ]);
  expect(second).toEqual(first);
  expect(release.calls()).toBe(1);
});

test('a second read of the same GitHub base reuses the cached asset list', async () => {
  const release = serveRelease(() =>
    Response.json({
      assets: [
        {
          name: 'hivemind-linux-x64',
          digest: `sha256:${'d'.repeat(64)}`,
          browser_download_url:
            'https://github.com/gauthamchandra/agent-hivemind/releases/download/v0.2.0/hivemind-linux-x64',
        },
      ],
    })
  );

  await readLatestGithubCliRelease({ apiBase: release.apiBase });
  const again = await readLatestGithubCliRelease({ apiBase: release.apiBase });

  expect(again).toEqual([
    {
      name: 'hivemind-linux-x64',
      digest: `sha256:${'d'.repeat(64)}`,
      url: 'https://github.com/gauthamchandra/agent-hivemind/releases/download/v0.2.0/hivemind-linux-x64',
    },
  ]);
  expect(release.calls()).toBe(1);
});

test('a missing latest GitHub Release is an empty asset list', async () => {
  const release = serveRelease(() => new Response('missing', { status: 404 }));
  const assets = await readLatestGithubCliRelease({ apiBase: release.apiBase });

  expect(assets).toEqual([]);
});

test('a refused GitHub Release read is unavailable and does not name the address', async () => {
  const release = serveRelease(() => new Response('no', { status: 403 }));

  await expectUnavailable(readLatestGithubCliRelease({ apiBase: release.apiBase }));
});

test('a GitHub Release body that is not JSON is unavailable', async () => {
  const release = serveRelease(() => new Response('not-json', { status: 200 }));

  await expectUnavailable(readLatestGithubCliRelease({ apiBase: release.apiBase }));
});

test('a GitHub Release body with no assets list is unavailable', async () => {
  const release = serveRelease(() => Response.json({ tag_name: 'v0.1.0' }));

  await expectUnavailable(readLatestGithubCliRelease({ apiBase: release.apiBase }));
});

test('a GitHub Release address that is not https or loopback is unavailable', async () => {
  await expectUnavailable(readLatestGithubCliRelease({ apiBase: 'http://example.invalid' }));
});
