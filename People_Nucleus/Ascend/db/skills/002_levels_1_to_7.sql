-- Levels run 1..7 (the Nucleus skills taxonomy and SFIA, one to one).
-- 001 wrote "BETWEEN 1 AND 5" checks inline; replace every level check in this
-- schema with the 1..7 form, whatever name Postgres gave it.
DO $levels$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT con.conname, rel.relname, att.attname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    JOIN pg_attribute att ON att.attrelid = rel.oid AND att.attnum = con.conkey[1]
    WHERE con.contype = 'c'
      AND ns.nspname = current_schema()
      AND array_length(con.conkey, 1) = 1
      AND att.attname IN ('level', 'target_level')
      AND pg_get_constraintdef(con.oid) LIKE '%<= 5)%'
  LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', c.relname, c.conname);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%I BETWEEN 1 AND 7)', c.relname, c.conname, c.attname);
  END LOOP;
END
$levels$;
