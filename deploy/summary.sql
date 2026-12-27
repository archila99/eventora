-- What a database contains: migrations, rules, and the number of rows in every table. Compares a restored copy with its source.
SELECT 'finished migrations: ' || count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
SELECT 'unfinished migrations: ' || count(*) FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL;
SELECT 'constraints: ' || count(*) FROM pg_constraint WHERE connamespace = 'public'::regnamespace;
SELECT 'indexes: ' || count(*) FROM pg_indexes WHERE schemaname = 'public';
SELECT 'application rights: ' || count(*) || ' ' || md5(string_agg(table_name || privilege_type, ',' ORDER BY table_name, privilege_type))
  FROM information_schema.role_table_grants WHERE grantee = 'eventora_app' AND table_schema = 'public';
SELECT 'application can change the schema: ' || has_schema_privilege('eventora_app', 'public', 'CREATE');
SELECT 'rows in ' || tablename || ': ' || (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', tablename), false, true, '')))[1]
  FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
