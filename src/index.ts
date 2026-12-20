import { PGlite } from '@electric-sql/pglite';
import { runDueJobs } from '@/core/background-jobs.ts';
import { drainOutbox } from '@/core/delivery.ts';
import type { ServiceDeps } from '@/core/deps.ts';
import { openInstallation } from '@/core/installation.ts';
import { createWorkerId } from '@/core/job-run.ts';
import {
  closedGroupRetentionMs as defaultClosedGroupRetentionMs,
  jobLockCheckMs,
} from '@/domain/background-jobs.ts';
import { HivemindError } from '@/domain/errors.ts';
import { type ConnectionId, createIds, defaultWorkspaceId } from '@/domain/ids.ts';
import { formatTime } from '@/domain/time.ts';
import { startHttp } from '@/http/server.ts';
import { humanChannelFromEnv } from '@/human-channel/client.ts';
import { webhookNotifierFromEnv } from '@/notify/webhook.ts';
import { adapterNameForNewConnection, platformsFor } from '@/platform/select.ts';
import { systemClock } from '@/ports/clock.ts';
import { systemRandom } from '@/ports/random.ts';
import { closedGroupRetentionFrom } from '@/service-config.ts';
import { openPgliteStore } from '@/storage/postgres/store.ts';

/**
 * Start hivemind-svc. A directory keeps the PGlite record. `dataDir: null` keeps it in memory.
 */
export async function startHivemind(options?: {
  port?: number;
  dataDir?: string | null;
  responseKey?: string;
  /** Already resolved: flag, then the configured value, then 90 days. */
  closedGroupRetentionMs?: number;
  /** Set only for a new database. An existing row keeps the adapter it was saved with. */
  cursorApiKey?: string;
  /** Tests point this at a local server. The process entry leaves it unset. */
  cursorBaseUrl?: string;
  /** Tests pass an environment so they do not change `process.env`. */
  env?: Record<string, string | undefined>;
}): Promise<{
  url: string;
  port: number;
  bootstrapSecret: string | null;
  stop: () => Promise<void>;
}> {
  const env = options?.env ?? process.env;
  const notifier = webhookNotifierFromEnv(env);
  const humanChannel = humanChannelFromEnv(env);
  const dataDir = options?.dataDir === undefined ? '.hivemind' : options.dataDir;
  const database = dataDir === null ? new PGlite() : new PGlite(dataDir);

  try {
    return await listen(database, options, notifier, humanChannel, listenHost(env));
  } catch (error) {
    await database.close();
    throw error;
  }
}

async function listen(
  database: PGlite,
  options:
    | {
        port?: number;
        responseKey?: string;
        closedGroupRetentionMs?: number;
        cursorApiKey?: string;
        cursorBaseUrl?: string;
      }
    | undefined,
  notifier: ReturnType<typeof webhookNotifierFromEnv>,
  humanChannel: ReturnType<typeof humanChannelFromEnv>,
  hostname: string
): Promise<{
  url: string;
  port: number;
  bootstrapSecret: string | null;
  stop: () => Promise<void>;
}> {
  const store = openPgliteStore(database);
  const deps: ServiceDeps = {
    store,
    clock: systemClock,
    random: systemRandom,
    ids: createIds(systemClock, systemRandom),
    responseKey: configuredResponseKey(options?.responseKey),
    closedGroupRetentionMs: options?.closedGroupRetentionMs ?? defaultClosedGroupRetentionMs,
    ...(humanChannel === null ? {} : { humanChannel }),
  };
  const apiKey = options?.cursorApiKey?.trim() || null;

  await store.migrate();
  await refuseCursorWithoutKey(deps, apiKey);

  const installation = await openInstallation(deps);
  const saved = await ensureConnection(deps, adapterNameForNewConnection(apiKey));
  const platforms = platformsFor({
    connectionId: saved.id,
    adapterName: saved.adapter,
    apiKey,
    ...(options?.cursorBaseUrl === undefined ? {} : { baseUrl: options.cursorBaseUrl }),
  });
  const server = await startHttp({
    deps,
    platforms,
    connectionId: saved.id,
    hostname,
    ...(options?.port === undefined ? {} : { port: options.port }),
  });
  const workerId = createWorkerId(systemRandom.bytes(8));
  const jobOptions = notifier === null ? { workerId } : { workerId, notifier };
  let draining = false;
  let backgroundJobsRunning = false;
  let activeDrain: Promise<void> = Promise.resolve();
  let activeBackgroundJobs: Promise<void> = Promise.resolve();
  const runBackgroundJobs = () => {
    if (backgroundJobsRunning) return;

    backgroundJobsRunning = true;
    activeBackgroundJobs = runDueJobs(deps, platforms, jobOptions)
      .then(() => undefined)
      .catch(error => {
        console.error('Background jobs failed. Each job runs again after its interval.', error);
      })
      .finally(() => {
        backgroundJobsRunning = false;
      });
  };
  const timer = setInterval(() => {
    if (!draining) {
      draining = true;
      activeDrain = drainOutbox(deps, platforms, { workerId })
        .catch(() => {
          console.error('Delivery will retry on the next tick.');
        })
        .finally(() => {
          draining = false;
        });
    }
  }, 1000);
  const backgroundJobsTimer = setInterval(runBackgroundJobs, jobLockCheckMs);

  runBackgroundJobs();

  return {
    url: server.url,
    port: server.port,
    bootstrapSecret: installation.bootstrapSecret,
    async stop() {
      clearInterval(timer);
      clearInterval(backgroundJobsTimer);
      await activeDrain;
      await activeBackgroundJobs;
      server.stop();
      await database.close();
    },
  };
}

function listenHost(env: Record<string, string | undefined>): string {
  const host = env.HOST?.trim() ?? '';

  return host.length === 0 ? '127.0.0.1' : host;
}

function configuredResponseKey(given: string | undefined): string {
  const key = given ?? process.env.HIVEMIND_RESPONSE_KEY ?? '';

  if (key.length === 0) {
    throw new HivemindError('unavailable', 'HIVEMIND_RESPONSE_KEY is not set.');
  }

  return key;
}

async function refuseCursorWithoutKey(deps: ServiceDeps, apiKey: string | null): Promise<void> {
  const existing = await deps.store.connection(defaultWorkspaceId);

  if (existing?.adapter === 'cursor' && apiKey === null) {
    throw new HivemindError('unavailable', 'CURSOR_API_KEY is not set.');
  }
}

async function ensureConnection(
  deps: ServiceDeps,
  adapterName: 'cursor' | 'simulated'
): Promise<{ id: ConnectionId; adapter: string }> {
  const existing = await deps.store.connection(defaultWorkspaceId);

  if (existing !== null) return existing;

  const id = deps.ids.connection();

  try {
    await deps.store.saveConnection({
      workspaceId: defaultWorkspaceId,
      id,
      adapter: adapterName,
      createdAt: formatTime(deps.clock.now()),
    });

    return { id, adapter: adapterName };
  } catch (error) {
    const saved = await deps.store.connection(defaultWorkspaceId);

    if (saved !== null) return saved;

    throw error;
  }
}

if (import.meta.main) {
  const port = process.env.PORT === undefined ? undefined : Number(process.env.PORT);
  const started = await startHivemind({
    ...(port === undefined ? {} : { port }),
    dataDir: process.env.HIVEMIND_DATA ?? '.hivemind',
    closedGroupRetentionMs: closedGroupRetentionFrom({
      args: process.argv.slice(2),
      env: process.env,
    }),
    ...(process.env.CURSOR_API_KEY === undefined
      ? {}
      : { cursorApiKey: process.env.CURSOR_API_KEY }),
  });

  if (started.bootstrapSecret) {
    console.log(`Bootstrap key (shown once): ${started.bootstrapSecret}`);
  }

  console.log(`hivemind-svc listening on ${started.url}`);
}
