import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function readRepoFile(path: string): Promise<string> {
  return readFile(`${root}${path}`, 'utf8');
}

function actionRefs(workflow: string): string[] {
  return [...workflow.matchAll(/uses: \S+@(\S+)/g)].flatMap(match => {
    const ref = match[1];
    return ref == null ? [] : [ref];
  });
}

test('a push to main asks the shared releaser app for the release pull request', async () => {
  const workflow = await readRepoFile('.github/workflows/release.yml');

  expect(workflow).toContain('branches: [main]');
  expect(workflow).toContain('secrets.RELEASE_APP_ID');
  expect(workflow).toContain('secrets.RELEASE_APP_PRIVATE_KEY');
  expect(workflow).toContain('actions/create-github-app-token@');
  expect(workflow).toContain('googleapis/release-please-action@');
  expect(workflow).toContain(`token: \${{ steps.app-token.outputs.token }}`);
  expect(actionRefs(workflow).every(ref => /^[0-9a-f]{40}$/.test(ref))).toBe(true);
  expect(workflow.toLowerCase()).not.toContain('fly');
});

test('a created release publishes the container image tagged with the release version', async () => {
  const workflow = await readRepoFile('.github/workflows/release.yml');
  const releases = await readRepoFile('docs/releases.md');

  expect(workflow).toContain('release_created');
  expect(workflow).toContain("needs.release-please.outputs.release_created == 'true'");
  const publishJob = workflow.slice(workflow.indexOf('  publish-image:'));
  expect(publishJob).toContain('needs: release-please');
  expect(workflow).toContain('packages: write');
  expect(workflow).toContain('ghcr.io/gauthamchandra/agent-hivemind');
  expect(workflow).toContain('docker/login-action@');
  expect(workflow).toContain('docker/build-push-action@');
  expect(workflow).toContain('secrets.GITHUB_TOKEN');
  expect(workflow).toContain(`ref: \${{ needs.release-please.outputs.tag_name }}`);
  expect(workflow).toContain('push: true');
  expect(workflow).toContain(
    `tags: ghcr.io/gauthamchandra/agent-hivemind:\${{ needs.release-please.outputs.version }}`
  );
  expect(workflow).not.toContain(':latest');
  expect(releases).toContain('ghcr.io/gauthamchandra/agent-hivemind:X.Y.Z');
  expect(releases).toContain('without the `v` prefix');
  expect(workflow.toLowerCase()).not.toContain('fly');
});

test('a created release compiles and uploads the five CLI binaries', async () => {
  const workflow = await readRepoFile('.github/workflows/release.yml');
  const releases = await readRepoFile('docs/releases.md');
  const publishCli = workflow.slice(workflow.indexOf('  publish-cli:'));

  expect(publishCli).toContain("needs.release-please.outputs.release_created == 'true'");
  expect(publishCli).toContain('needs: release-please');
  expect(publishCli).toContain('contents: write');
  expect(publishCli).toContain(`ref: \${{ needs.release-please.outputs.tag_name }}`);
  expect(workflow).toContain('bun-darwin-x64');
  expect(workflow).toContain('bun-darwin-arm64');
  expect(workflow).toContain('bun-windows-x64');
  expect(workflow).toContain('bun-linux-x64');
  expect(workflow).toContain('bun-linux-arm64');
  expect(workflow).not.toContain('bun-windows-arm64');
  expect(workflow).not.toContain('musl');
  expect(publishCli).toContain('bun build --compile --target=bun-darwin-x64');
  expect(publishCli).toContain('bun build --compile --target=bun-darwin-arm64');
  expect(publishCli).toContain('bun build --compile --target=bun-windows-x64');
  expect(publishCli).toContain('bun build --compile --target=bun-linux-x64');
  expect(publishCli).toContain('bun build --compile --target=bun-linux-arm64');
  const upload = publishCli.slice(
    publishCli.indexOf('gh release upload'),
    publishCli.indexOf('--clobber')
  );
  expect(upload).toContain('hivemind-darwin-x64');
  expect(upload).toContain('hivemind-darwin-arm64');
  expect(upload).toContain('hivemind-windows-x64.exe');
  expect(upload).toContain('hivemind-linux-x64');
  expect(upload).toContain('hivemind-linux-arm64');
  expect(publishCli).toContain('--clobber');
  expect(actionRefs(workflow).every(ref => /^[0-9a-f]{40}$/.test(ref))).toBe(true);
  expect(workflow.toLowerCase()).not.toContain('fly');
  expect(releases).toContain('GET /hivemind-cli/catalog');
  expect(releases).toContain('first install');
  expect(releases).toContain('hivemind-client-version');
  expect(releases).toContain('unsupported_client');
});

test('release-please versions this package from the manifest and writes a changelog', async () => {
  const manifest = JSON.parse(await readRepoFile('.release-please-manifest.json')) as {
    '.': string;
  };
  const pkg = JSON.parse(await readRepoFile('package.json')) as { version: string };
  const config = JSON.parse(await readRepoFile('release-please-config.json')) as {
    'release-type': string;
    'pull-request-title-pattern': string;
    'include-v-in-tag': boolean;
    'changelog-sections': { type: string; section: string }[];
  };
  const changelog = await readRepoFile('CHANGELOG.md');

  expect(manifest['.']).toBe(pkg.version);
  expect(config['release-type']).toBe('node');
  const versionPlaceholder = '$' + '{version}';

  expect(config['pull-request-title-pattern']).toBe(`chore: release ${versionPlaceholder}`);
  expect(config['include-v-in-tag']).toBe(true);
  expect(config['changelog-sections']).toContainEqual({ type: 'feat', section: 'Features' });
  expect(config['changelog-sections']).toContainEqual({ type: 'fix', section: 'Bug Fixes' });
  expect(changelog.startsWith('# Changelog\n')).toBe(true);
});
