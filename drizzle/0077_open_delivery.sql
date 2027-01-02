DROP TABLE "notice_rule" CASCADE;--> statement-breakpoint
ALTER TABLE "announcement" ADD COLUMN "channels" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "association" DROP COLUMN "notice_channels";--> statement-breakpoint
ALTER TABLE "announcement" DROP COLUMN "rule_id";--> statement-breakpoint
-- ---- Written by hand ----
-- The right to record delivery rules ends with them.
UPDATE "access_grant" SET "revoked_at" = now() WHERE "action" = 'announcements.policy' AND "revoked_at" IS NULL;--> statement-breakpoint
UPDATE "office_preset" SET "actions" = array_remove("actions", 'announcements.policy'), "revision" = "revision" + 1, "updated_at" = now()
WHERE 'announcements.policy' = ANY("actions");
