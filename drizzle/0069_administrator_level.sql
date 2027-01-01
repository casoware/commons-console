ALTER TABLE "access_grant" ADD CONSTRAINT "access_accounts" CHECK ("access_grant"."action" not like 'accounts.%' or ("access_grant"."role"='administrator' and "access_grant"."mailbox_id" is null and "access_grant"."property_id" is null));--> statement-breakpoint
-- ---- Written by hand ----
-- "personal" means from now on that somebody chose nothing. Whoever set it on
-- purpose, which the history of the account tells, keeps what it meant.
UPDATE "personal_setting" p SET "acting_as" = CASE WHEN EXISTS(SELECT 1 FROM "access_grant" g WHERE g."user_id" = p."user_id"
 AND g."role" NOT IN ('owner','resident') AND g."revoked_at" IS NULL) THEN 'administrator' ELSE 'homeowner' END
 WHERE p."acting_as" = 'personal' AND EXISTS(SELECT 1 FROM "audit_event" e WHERE e."action" = 'account.settings'
 AND e."subject_id" = p."user_id" AND e."metadata"->'changes' @> '[{"setting":"actingAs"}]');
