CREATE TABLE human_asks (
  id text PRIMARY KEY,
  workspace_id text NOT NULL,
  alert_id text NOT NULL UNIQUE,
  session_id text NOT NULL,
  owner_person_id text NOT NULL,
  group_name text NOT NULL,
  reason text NOT NULL,
  opened_at timestamptz NOT NULL,
  accepted_at timestamptz
);
--> statement-breakpoint
COMMENT ON TABLE human_asks IS 'One attempt to ask the person who opened the group about an escalation. It stays pending until the channel accepts the send, and an alert has one attempt.';
