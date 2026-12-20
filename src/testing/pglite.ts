import { PGlite } from '@electric-sql/pglite';
import { openPgliteStore } from '@/storage/postgres/store.ts';
import { runAfterTest } from '@/testing/teardown.ts';

let migratedSnapshot: Promise<Blob> | null = null;

type FileDatabases = {
  file: string;
  empty: PGlite | null;
  migrated: PGlite | null;
};

let openForFile: FileDatabases | null = null;

const resetsPending = new WeakSet<PGlite>();

/**
 * Open an empty in-memory database for the current test file.
 *
 * <p>Reach for this only when the test needs a database with no tables. The first call in a
 * file runs Postgres {@code initdb}, which costs about 600ms. Later calls reuse that instance.
 * Teardown drops every table the test created. Use {@link openMigratedDatabase} otherwise.
 */
export async function openEmptyDatabase(): Promise<PGlite> {
  const databases = await databasesForCurrentFile();

  databases.empty ??= await ready(new PGlite());

  const database = databases.empty;

  resetAfterTest(database, resetEmptyDatabase);

  return database;
}

/**
 * Open an in-memory database with every migration applied for the current test file.
 *
 * <p>The migrated state is built once per process and restored from a snapshot, which skips
 * {@code initdb} and the migrations and costs about 100ms instead of 650ms. Later calls in the
 * same file reuse that instance. Teardown restores the migrated schema and clears every row.
 */
export async function openMigratedDatabase(): Promise<PGlite> {
  migratedSnapshot ??= buildMigratedSnapshot();

  const databases = await databasesForCurrentFile();

  databases.migrated ??= await ready(new PGlite({ loadDataDir: await migratedSnapshot }));

  const database = databases.migrated;

  resetAfterTest(database, resetMigratedDatabase);

  return database;
}

/**
 * Close the databases this process still holds for the current test file, then collect the
 * closed WASM heaps. The suite preload calls this after the last test.
 */
export async function closeOpenTestDatabases(): Promise<void> {
  if (openForFile === null) return;

  await closeFileDatabases(openForFile);
  openForFile = null;
}

async function databasesForCurrentFile(): Promise<FileDatabases> {
  const file = currentTestFile();

  if (openForFile !== null && openForFile.file !== file) {
    await closeFileDatabases(openForFile);
    openForFile = null;
  }

  openForFile ??= { file, empty: null, migrated: null };

  return openForFile;
}

async function closeFileDatabases(databases: FileDatabases): Promise<void> {
  await closeDatabase(databases.empty);
  await closeDatabase(databases.migrated);
  Bun.gc(true);
}

async function closeDatabase(database: PGlite | null): Promise<void> {
  if (database !== null && !database.closed) await database.close();
}

function resetAfterTest(database: PGlite, reset: (database: PGlite) => Promise<void>): void {
  if (resetsPending.has(database)) return;

  resetsPending.add(database);

  runAfterTest(async () => {
    resetsPending.delete(database);
    await reset(database);
  });
}

async function resetEmptyDatabase(database: PGlite): Promise<void> {
  if (database.closed) return;

  await clearSession(database);
  await database.exec('DROP SCHEMA IF EXISTS public CASCADE');
  await database.exec('CREATE SCHEMA public');
}

async function resetMigratedDatabase(database: PGlite): Promise<void> {
  if (database.closed) return;

  await clearSession(database);
  await database.exec('DROP SCHEMA IF EXISTS public CASCADE');
  await database.exec('CREATE SCHEMA public');
  await openPgliteStore(database).migrate();
}

async function clearSession(database: PGlite): Promise<void> {
  await database.exec('ROLLBACK');
  await database.exec('DISCARD ALL');
}

/**
 * Bun 1.3.4 does not expose the running test path, so the helper reads it from the stack.
 * A call through {@code bootService} or {@code team} still has the {@code *.test.ts} frame.
 */
function currentTestFile(): string {
  const stack = new Error().stack ?? '';
  const match = /([^\s()]+?\.test\.ts)/.exec(stack);

  if (match?.[1] === undefined) {
    throw new Error('A test database can only open while a test file is running.');
  }

  return match[1];
}

async function ready(database: PGlite): Promise<PGlite> {
  await database.waitReady;

  return database;
}

async function buildMigratedSnapshot(): Promise<Blob> {
  const seed = new PGlite();

  try {
    await openPgliteStore(seed).migrate();

    return await seed.dumpDataDir('none');
  } finally {
    await seed.close();
    Bun.gc(true);
  }
}
