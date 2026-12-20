import { readLatestGithubCliRelease } from '@/http/github-cli-release.ts';
import type { CliReleaseAsset, HttpOptions, ReadLatestCliRelease } from '@/http/respond.ts';
import { json } from '@/http/respond.ts';

const latestDownload = 'https://github.com/gauthamchandra/agent-hivemind/releases/latest/download';

const targets = [
  { os: 'darwin', arch: 'x64', name: 'hivemind-darwin-x64' },
  { os: 'darwin', arch: 'arm64', name: 'hivemind-darwin-arm64' },
  { os: 'windows', arch: 'x64', name: 'hivemind-windows-x64.exe' },
  { os: 'linux', arch: 'x64', name: 'hivemind-linux-x64' },
  { os: 'linux', arch: 'arm64', name: 'hivemind-linux-arm64' },
] as const;

type CliBinary = {
  os: (typeof targets)[number]['os'];
  arch: (typeof targets)[number]['arch'];
  name: (typeof targets)[number]['name'];
  url: string;
  sha256: string;
};

export async function cliDownloadCatalogRoute(
  options: HttpOptions,
  request: Request,
  path: string
): Promise<Response | null> {
  if (request.method !== 'GET' || path !== '/hivemind-cli/catalog') return null;

  const assets = await readRelease(options);

  return json(200, { binaries: binariesFrom(assets) });
}

function readRelease(options: HttpOptions): Promise<readonly CliReleaseAsset[]> {
  const read: ReadLatestCliRelease = options.readLatestCliRelease ?? readLatestGithubCliRelease;

  return read();
}

function binariesFrom(assets: readonly CliReleaseAsset[]): CliBinary[] {
  const byName = new Map(assets.map(asset => [asset.name, asset]));

  return targets.flatMap(target => {
    const sha256 = sha256Hex(byName.get(target.name)?.digest ?? null);

    if (sha256 === null) return [];

    return [
      {
        os: target.os,
        arch: target.arch,
        name: target.name,
        url: `${latestDownload}/${target.name}`,
        sha256,
      },
    ];
  });
}

function sha256Hex(digest: string | null): string | null {
  if (digest === null) return null;

  const hex = digest.startsWith('sha256:') ? digest.substring('sha256:'.length) : digest;

  return /^[0-9a-f]{64}$/.test(hex) ? hex : null;
}
