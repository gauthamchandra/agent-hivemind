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
         VALUES ($1, $2::jsonb, $3::timestamptz)
         ON CONFLICT (connection_id) DO UPDATE
         SET model_ids = EXCLUDED.model_ids,
             fetched_at = EXCLUDED.fetched_at`,
        [row.connectionId, json(row.modelIds), row.fetchedAt]
      );
    },
  };
}

function parseCatalog(row: Row): ModelCatalog {
  return {
    modelIds: readStringList(readJson(row, 'model_ids')),
    fetchedAt: timeText(row, 'fetched_at'),
  };
}
