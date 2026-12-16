CREATE TABLE model_catalog (
  connection_id text PRIMARY KEY REFERENCES connections (id),
  model_ids jsonb NOT NULL CHECK (jsonb_typeof(model_ids) = 'array'),
  fetched_at timestamptz NOT NULL
);
--> statement-breakpoint
COMMENT ON TABLE model_catalog IS 'The model ids last fetched for one connection, and when that fetch was stored.';
