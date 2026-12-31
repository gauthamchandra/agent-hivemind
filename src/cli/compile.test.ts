import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTemporaryDirectory } from '@/testing/files.ts';
import { runAfterTest } from '@/testing/teardown.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const usage =
  'Run hivemind enroll, whoami, models, task, member, release, resume, send, ask, answer, relay, inbox, escalation create, or escalate.';

async function compileHostBinary(): Promise<string> {
  const directory = await createTemporaryDirectory('hivemind-compile-');
  const outfile = join(directory, 'hivemind');
  const built = Bun.spawn(['bun', 'build', '--compile', 'src/cli/main.ts', '--outfile', outfile], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const buildOutput = `${await new Response(built.stdout).text()}${await new Response(built.stderr).text()}`;
  const buildCode = await built.exited;

  expect({ buildCode, buildOutput }).toMatchObject({ buildCode: 0 });

  return outfile;
}

test(
  'a compile of src/cli/main.ts for this host prints the hivemind usage line',
  async () => {
    const outfile = await compileHostBinary();
    const ran = Bun.spawn([outfile], {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const stderr = await new Response(ran.stderr).text();
    const code = await ran.exited;

    expect(code).toBe(12);
    expect(stderr).toContain(usage);
  },
  { timeout: 30_000 }
);

test(
  'a compiled host binary sends the package.json version on a request',
  async () => {
    const outfile = await compileHostBinary();
    const packageVersion = (
      JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { version: string }
    ).version;
    let seen = '';
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        seen = request.headers.get('hivemind-client-version') ?? '';

        return Response.json(
          {
            error: {
              code: 'unauthenticated',
              message: 'The request has no credential.',
              details: {},
            },
          },
          { status: 401 }
        );
      },
    });

    runAfterTest(() => server.stop(true));

    const ran = Bun.spawn([outfile, 'whoami'], {
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        ...process.env,
        HIVEMIND_URL: `http://127.0.0.1:${server.port}`,
        HIVEMIND_TOKEN: 'ses_token',
      },
    });
    await ran.exited;

    expect(seen).toBe(packageVersion);
  },
  { timeout: 30_000 }
);
