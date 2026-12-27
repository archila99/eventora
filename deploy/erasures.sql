-- The erasure record: what must be repeated if an older backup is ever restored. Account and text numbers and times only.
-- Comments withdrawn by their authors are part of it, or a restore would publish them again.
-- Read by deploy/erasures.sh. The format is checked in backend/src/services/retentionService.ts.
SELECT 'erased ' || u.id || ' ' || to_char(u."anonymisedAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    || CASE WHEN EXISTS (SELECT 1 FROM "EventComment" c WHERE c."userId" = u.id AND c.content <> '') THEN '' ELSE ' comments' END
  FROM "User" u WHERE u."anonymisedAt" IS NOT NULL
UNION ALL SELECT 'closing ' || id || ' ' || to_char("closureDueAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM "User" WHERE "closureDueAt" IS NOT NULL
UNION ALL SELECT CASE action WHEN 'EVENT_REDACTED' THEN 'event ' ELSE 'comment ' END || "entityId" || ' ' || to_char("createdAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  FROM "AuditLog" WHERE action IN ('EVENT_REDACTED', 'COMMENT_REDACTED')
UNION ALL SELECT 'withdrawn ' || id || ' ' || to_char("withdrawnAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM "EventComment"
  WHERE "withdrawnAt" > now() AT TIME ZONE 'UTC' - interval '46 days';
