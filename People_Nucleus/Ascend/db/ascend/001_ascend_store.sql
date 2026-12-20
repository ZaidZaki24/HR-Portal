-- ===========================================================================
-- Ascend's own records in Postgres (Ascend BRD v2.0 N-13), tenant on every
-- row (N-12).
--
-- The platform's store already split its data into collections of documents
-- (people, learner records, the library, the bank, Tempo). Each document is
-- one row here, keyed by collection and id, so a write touches the rows that
-- changed and not a whole file. Nothing about a person's skill level is kept
-- here: that lives in the skills layer only.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS ascend_record (
  collection text NOT NULL,
  id         text NOT NULL,
  tenant_id  text NOT NULL DEFAULT 'shared',
  pos        integer NOT NULL DEFAULT 0,          -- order within the collection
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS ascend_record_tenant_idx ON ascend_record (collection, tenant_id);

-- Evidence the skills layer could not take yet (N-15). Retried until it
-- lands, and counted on the health endpoint; never dropped.
CREATE TABLE IF NOT EXISTS evidence_outbox (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  payload    jsonb NOT NULL,
  attempts   int NOT NULL DEFAULT 0,
  last_error text,
  done_at    timestamptz
);
CREATE INDEX IF NOT EXISTS evidence_outbox_open_idx ON evidence_outbox (id) WHERE done_at IS NULL;
