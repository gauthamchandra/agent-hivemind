import { expect, test } from 'bun:test';
import { SQL } from 'bun';
import { defaultWorkspaceId } from '@/domain/ids.ts';
import { openPostgresStore } from '@/storage/postgres/postgres.ts';
import { requirePresent } from '@/testing/assertions.ts';
import { testResponseKey } from '@/testing/deps.ts';
import { runAfterTest } from '@/testing/teardown.ts';
import { startHivemind } from './index.ts';

const hivemindPostgresUrl = process.env.HIVEMIND_POSTGRES_URL;

test.skipIf(hivemindPostgresUrl === undefined)(
  'DATABASE_URL migrates that Postgres server and a restart keeps the connection row',
  async () => {
    const adminUrl = requirePresent(hivemindPostgresUrl, 'HIVEMIND_POSTGRES_URL should be set');
    const name = emptyDatabaseName();
    const admin = new SQL(adminUrl);

    runAfterTest(async () => {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.close();
    });

    await admin.unsafe(`CREATE DATABASE ${name}`);

    const databaseUrl = databaseUrlWithName(adminUrl, name);
    const first = await startHivemind({
      port: 0,
      dataDir: null,
      responseKey: testResponseKey,
      env: { DATABASE_URL: databaseUrl },
    });
    let firstStopped = false;

    async function stopFirst(): Promise<void> {
      if (firstStopped) return;

      firstStopped = true;
      await first.stop();
    }

    runAfterTest(stopFirst);

    const health = await fetch(`${first.url}/healthz`);
    const reader = openPostgresStore(databaseUrl);

    runAfterTest(() => reader.close());

    const firstConnection = requirePresent(
      await reader.connection(defaultWorkspaceId),
      'the first start should save a connection row'
    );

    expect(health.status).toBe(200);
    expect(first.bootstrapSecret?.startsWith('opk_')).toBe(true);

    await stopFirst();

    const second = await startHivemind({
      port: 0,
      dataDir: null,
      responseKey: testResponseKey,
      env: { DATABASE_URL: databaseUrl },
    });

    runAfterTest(() => second.stop());

    const again = await fetch(`${second.url}/healthz`);
    const secondConnection = requirePresent(
      await reader.connection(defaultWorkspaceId),
      'the restart should still see the connection row'
    );

    expect(again.status).toBe(200);
    expect(second.bootstrapSecret).toBeNull();
    expect(secondConnection.id).toBe(firstConnection.id);
    expect(secondConnection.adapter).toBe(firstConnection.adapter);
  }
);

function emptyDatabaseName(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');

  return `hivemind_start_${hex}`;
}

function databaseUrlWithName(base: string, name: string): string {
  const url = new URL(base);

  url.pathname = `/${name}`;

  return url.toString();
}
