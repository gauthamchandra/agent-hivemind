import {
  hivemindCliCatalogPath,
  hivemindClientVersionHeader,
  isSupportedClientVersion,
  minimumSupportedClientVersion,
} from '@/domain/client-version.ts';
import { HivemindError } from '@/domain/errors.ts';

/** Refuse a session or enroll request whose client version is missing, unreadable, or too old. */
export function requireSupportedClient(request: Request, path: string): void {
  if (!enforcesClientVersion(path)) return;

  const version = request.headers.get(hivemindClientVersionHeader);

  if (isSupportedClientVersion(version)) return;

  throw new HivemindError(
    'unsupported_client',
    `This hivemind client is below ${minimumSupportedClientVersion}, or ${hivemindClientVersionHeader} is missing or unreadable. Read GET ${hivemindCliCatalogPath}. Download a supported binary. Check that its SHA-256 hash matches the catalog. Then retry.`,
    { minimum: minimumSupportedClientVersion, catalog: hivemindCliCatalogPath }
  );
}

function enforcesClientVersion(path: string): boolean {
  if (path === '/v1/models' || path === '/v1/session/enroll') return true;

  return (
    path.startsWith('/v1/session') ||
    path.startsWith('/v1/tasks') ||
    path.startsWith('/v1/sessions') ||
    path === '/v1/group' ||
    path === '/v1/messages' ||
    path.startsWith('/v1/waits')
  );
}
