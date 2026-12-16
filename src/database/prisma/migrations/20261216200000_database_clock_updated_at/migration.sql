-- "Now" is the database clock. Prisma stamps created_at (@default(now())) and updated_at (@updatedAt) with the clock of the host that writes, so the database stamps them itself: created_at on insert, updated_at on insert and update, for every table of the service that has the column (the tables of the bus library excepted). clock_timestamp() rather than now(), so that rows written in one transaction keep the order in which they were written.
CREATE OR REPLACE FUNCTION "operations"."stamp_updated_at"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW."updated_at" := clock_timestamp();
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION "operations"."stamp_created_at"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW."created_at" := clock_timestamp();
    RETURN NEW;
END;
$$;

DO $$
DECLARE
    target record;
BEGIN
    FOR target IN
        SELECT c.table_schema, c.table_name, c.column_name
        FROM information_schema.columns c
        JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
        WHERE c.column_name IN ('created_at', 'updated_at')
          AND c.table_schema NOT IN ('public', 'resilientmq', 'pg_catalog', 'information_schema')
    LOOP
        IF target.column_name = 'updated_at' THEN
            EXECUTE format('DROP TRIGGER IF EXISTS "stamp_updated_at" ON %I.%I', target.table_schema, target.table_name);
            EXECUTE format('CREATE TRIGGER "stamp_updated_at" BEFORE INSERT OR UPDATE ON %I.%I FOR EACH ROW EXECUTE FUNCTION "operations"."stamp_updated_at"()', target.table_schema, target.table_name);
        ELSE
            EXECUTE format('DROP TRIGGER IF EXISTS "stamp_created_at" ON %I.%I', target.table_schema, target.table_name);
            EXECUTE format('CREATE TRIGGER "stamp_created_at" BEFORE INSERT ON %I.%I FOR EACH ROW EXECUTE FUNCTION "operations"."stamp_created_at"()', target.table_schema, target.table_name);
        END IF;
    END LOOP;
END $$;
