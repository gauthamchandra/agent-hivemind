import type { HumanAsk } from '@/domain/human-channel.ts';
import {
  requireAlertId,
  requireHumanAskId,
  requirePersonId,
  requireSessionId,
  requireWorkspaceId,
} from '@/domain/ids.ts';
import type { UnitOfWork } from '@/ports/storage.ts';
import { timeText } from '@/storage/postgres/job-parse.ts';
import {
  one,
  type Row,
  readNullableTime,
  readString,
  run,
  type Sql,
} from '@/storage/postgres/store-query.ts';

type HumanAskWork = Pick<
  UnitOfWork,
  'humanAskForAlert' | 'insertHumanAsk' | 'updateHumanAskReason' | 'acceptHumanAsk'
>;

export function humanAsks(sql: Sql): HumanAskWork {
  return {
    async humanAskForAlert(alertId) {
      const row = await one(sql, 'SELECT * FROM human_asks WHERE alert_id = $1', [alertId]);

      return row === null ? null : parseHumanAsk(row);
    },

    async insertHumanAsk(ask) {
      await run(
        sql,
        `INSERT INTO human_asks (
           id, workspace_id, alert_id, session_id, owner_person_id, group_name, reason, opened_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)`,
        [
          ask.id,
          ask.workspaceId,
          ask.alertId,
          ask.sessionId,
          ask.ownerPersonId,
          ask.groupName,
          ask.reason,
          ask.openedAt,
        ]
      );
    },

    async updateHumanAskReason(id, reason) {
      await run(sql, 'UPDATE human_asks SET reason = $2 WHERE id = $1 AND accepted_at IS NULL', [
        id,
        reason,
      ]);
    },

    async acceptHumanAsk(id, acceptedAt) {
      await run(
        sql,
        'UPDATE human_asks SET accepted_at = $2::timestamptz WHERE id = $1 AND accepted_at IS NULL',
        [id, acceptedAt]
      );
    },
  };
}

function parseHumanAsk(row: Row): HumanAsk {
  return {
    id: requireHumanAskId(readString(row, 'id')),
    workspaceId: requireWorkspaceId(readString(row, 'workspace_id')),
    alertId: requireAlertId(readString(row, 'alert_id')),
    sessionId: requireSessionId(readString(row, 'session_id')),
    ownerPersonId: requirePersonId(readString(row, 'owner_person_id')),
    groupName: readString(row, 'group_name'),
    reason: readString(row, 'reason'),
    openedAt: timeText(row, 'opened_at'),
    acceptedAt: readNullableTime(row.accepted_at),
  };
}
