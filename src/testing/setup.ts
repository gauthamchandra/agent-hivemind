import { afterAll, afterEach } from 'bun:test';
import { closeOpenTestDatabases } from '@/testing/pglite.ts';
import { runPendingTeardowns } from '@/testing/teardown.ts';

afterEach(runPendingTeardowns);
afterAll(closeOpenTestDatabases);
