import type { ModelCatalog } from '@/domain/model-catalog.ts';
import type { UnitOfWork } from '@/ports/storage.ts';
import { timeText } from '@/storage/postgres/job-parse.ts';
import {
  json,
  one,
  type Row,
  readJson,
  readStringList,
  run,
  type Sql,
} from '@/storage/postgres/store-query.ts';

type ModelCatalogWork = Pick<UnitOfWork, 'modelCatalog' | 'saveModelCatalog'>;

export function modelCatalogWork(sql: Sql): ModelCatalogWork {
  return {
    async modelCatalog(connectionId) {
      const row = await one(
        sql,
        'SELECT model_ids, fetched_at FROM model_catalog WHERE connection_id = $1',
        [connectionId]
      );

      return row === null ? null : parseCatalog(row);
    },

    async saveModelCatalog(row) {
      await run(
        sql,
        `INSERT INTO model_catalog (connection_id, model_ids, fetched_at)
         VALUES ($1, ${jsonArray('$2')}, $3::timestamptz)
         ON CONFLICT (connection_id) DO UPDATE
         SET model_ids = EXCLUDED.model_ids,
             fetched_at = EXCLUDED.fetched_at`,
        [row.connectionId, json(row.modelIds), row.fetchedAt]
      );
    },
  };
}

/**
 * A JSON array as jsonb.
 *
 * <p>Bun's client JSON-encodes a string parameter, so the text of an array is stored as a
 * jsonb string and {@code model_catalog_model_ids_check} rejects it. PGlite stores that same
 * text as an array. A string is parsed again. An array is kept.
 */
function jsonArray(parameter: string): string {
  return `CASE WHEN jsonb_typeof(${parameter}::jsonb) = 'string'
    THEN (${parameter}::jsonb #>> '{}')::jsonb
    ELSE ${parameter}::jsonb END`;
}

function parseCatalog(row: Row): ModelCatalog {
  return {
    modelIds: readStringList(readJson(row, 'model_ids')),
    fetchedAt: timeText(row, 'fetched_at'),
  };
}
