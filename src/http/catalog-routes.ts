import { requireCatalogKey } from '@/core/installation.ts';
import { loadModelCatalog } from '@/core/model-catalog.ts';
import { noteActivity } from '@/core/session-activity.ts';
import { HivemindError } from '@/domain/errors.ts';
import type { ConnectionId } from '@/domain/ids.ts';
import type { HttpOptions } from '@/http/respond.ts';
import { json, requireBearer } from '@/http/respond.ts';
import { requireSession } from '@/http/session-auth.ts';

export async function catalogRoute(
  options: HttpOptions,
  request: Request,
  path: string
): Promise<Response | null> {
  if (request.method !== 'GET' || path !== '/v1/models') return null;

  const connectionId = await connectionForCatalog(options, request);
  const modelIds = await loadModelCatalog(options.deps, options.platforms, connectionId);

  return json(200, { model_ids: modelIds });
}

async function connectionForCatalog(options: HttpOptions, request: Request): Promise<ConnectionId> {
  const token = requireBearer(request);

  if (token.startsWith('ses_')) return sessionConnection(options, request);

  await requireCatalogKey(options.deps, token);

  return options.connectionId;
}

async function sessionConnection(options: HttpOptions, request: Request): Promise<ConnectionId> {
  const caller = await requireSession(options, request);
  const active = await noteActivity(options.deps, caller.workspace_id, caller.id, false);
  const group = await options.deps.store.group(active.workspace_id, active.group_id);

  if (group === null) {
    throw new HivemindError('not_found', 'No group with that identifier is in this workspace.');
  }

  return group.connection_id;
}
