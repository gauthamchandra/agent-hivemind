import { expect, spyOn, test } from 'bun:test';
import { PGlite } from '@electric-sql/pglite';
import { requirePresent } from '@/testing/assertions.ts';
import {
  closeOpenTestDatabases,
  openEmptyDatabase,
  openMigratedDatabase,
} from '@/testing/pglite.ts';
import { runAfterTest, runPendingTeardowns } from '@/testing/teardown.ts';

async function leftoverTable(db: PGlite, table: string): Promise<string | null> {
  const found = await db.query<{ name: string | null }>('SELECT to_regclass($1) AS name', [
    `public.${table}`,
  ]);

  return found.rows[0]?.name ?? null;
}

async function workspaceCount(db: PGlite): Promise<number> {
  const found = await db.query<{ count: number }>('SELECT count(*)::int AS count FROM workspaces');

  return requirePresent(found.rows[0], 'workspaces count').count;
}

async function columnNames(db: PGlite, table: string): Promise<string[]> {
  const found = await db.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY column_name`,
    [table]
  );

  return found.rows.map(row => row.column_name);
}

test('teardown reuses the migrated instance and hides the last test from the next open', async () => {
  const first = await openMigratedDatabase();

  await first.exec('CREATE TABLE reuse_probe (id int)');
  await first.query(
    `INSERT INTO workspaces (id, name, status, limits, created_at)
     VALUES ('ws_reuse', 'Reuse', 'active', '{}'::jsonb, '2026-11-16T00:00:00.000Z')`
  );
  await runPendingTeardowns();

  expect(first.closed).toBe(false);
  expect(await workspaceCount(first)).toBe(0);
  expect(await leftoverTable(first, 'reuse_probe')).toBeNull();

  const second = await openMigratedDatabase();

  expect(second === first).toBe(true);
});

test('teardown restores migrated schema after a column add and a dropped table', async () => {
  const db = await openMigratedDatabase();

  await db.exec('ALTER TABLE workspaces ADD COLUMN leak_probe text');
  await db.exec('DROP TABLE accounts CASCADE');
  await runPendingTeardowns();

  expect(await columnNames(db, 'workspaces')).not.toContain('leak_probe');
  expect(await leftoverTable(db, 'accounts')).toBe('accounts');
});

test('teardown recovers a migrated database left in an aborted transaction', async () => {
  const db = await openMigratedDatabase();

  await db.exec('BEGIN');
  await expect(db.exec('SELECT 1/0')).rejects.toThrow();
  await runPendingTeardowns();

  expect(await workspaceCount(db)).toBe(0);
});

test('teardown reuses the empty instance and hides the last test from the next open', async () => {
  const first = await openEmptyDatabase();

  await first.exec('CREATE TABLE empty_reuse_probe (id int)');
  await runPendingTeardowns();

  expect(first.closed).toBe(false);
  expect(await leftoverTable(first, 'empty_reuse_probe')).toBeNull();
  expect(await leftoverTable(first, 'workspaces')).toBeNull();

  const second = await openEmptyDatabase();

  expect(second === first).toBe(true);
});

test('opening the migrated helper twice in one test remigrates once', async () => {
  const first = await openMigratedDatabase();
  const second = await openMigratedDatabase();

  expect(second === first).toBe(true);

  const exec = spyOn(PGlite.prototype, 'exec');

  try {
    await runPendingTeardowns();

    const drops = exec.mock.calls.filter(call => String(call[0]).includes('DROP SCHEMA'));

    expect(drops).toHaveLength(1);
  } finally {
    exec.mockRestore();
  }

  expect(await leftoverTable(first, 'workspaces')).toBe('workspaces');
});

test('opening the empty helper twice in one test drops the schema once', async () => {
  const first = await openEmptyDatabase();
  const second = await openEmptyDatabase();

  expect(second === first).toBe(true);

  await first.exec('CREATE TABLE empty_double_open_probe (id int)');

  const exec = spyOn(PGlite.prototype, 'exec');

  try {
    await runPendingTeardowns();

    const drops = exec.mock.calls.filter(call => String(call[0]).includes('DROP SCHEMA'));

    expect(drops).toHaveLength(1);
  } finally {
    exec.mockRestore();
  }

  expect(await leftoverTable(first, 'empty_double_open_probe')).toBeNull();
});

test('closing the file databases runs Bun.gc(true)', async () => {
  const migrated = await openMigratedDatabase();
  const empty = await openEmptyDatabase();
  const gc = spyOn(Bun, 'gc');

  runAfterTest(() => gc.mockRestore());

  await closeOpenTestDatabases();

  expect(migrated.closed).toBe(true);
  expect(empty.closed).toBe(true);
  expect(gc).toHaveBeenCalledWith(true);
});
