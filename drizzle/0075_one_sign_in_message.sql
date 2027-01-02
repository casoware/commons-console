ALTER TABLE "session" DROP COLUMN "signed_in_by";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "password_by_mail";--> statement-breakpoint
-- ---- Written by hand ----
-- An emailed code is no second factor any more. An account that shows one
-- without an authenticator behind it would meet a question it cannot answer.
-- From now on it has none, so a role that needs one asks for the setup at the
-- next sign-in, and no session of it counts as having shown a second factor.
UPDATE "session" s SET "factor_verified" = false WHERE s."factor_verified"
 AND NOT EXISTS(SELECT 1 FROM "two_factor" f WHERE f."user_id" = s."user_id" AND f."verified");--> statement-breakpoint
UPDATE "user" u SET "two_factor_enabled" = false WHERE u."two_factor_enabled"
 AND NOT EXISTS(SELECT 1 FROM "two_factor" f WHERE f."user_id" = u."id" AND f."verified");--> statement-breakpoint
-- Links of earlier messages name the address and open nothing any more.
DELETE FROM "verification" WHERE "value" LIKE '{"type":"magic-link",%';--> statement-breakpoint
UPDATE "held_mail" SET "kind" = 'account.signin' WHERE "kind" = 'account.link';
