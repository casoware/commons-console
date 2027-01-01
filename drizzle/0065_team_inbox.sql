CREATE TABLE "mail_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"kind" text NOT NULL,
	"person_id" text,
	"state" text,
	"reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_person" (
	"user_id" text PRIMARY KEY NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"notify_new" boolean DEFAULT true NOT NULL,
	"notify_assigned" boolean DEFAULT true NOT NULL,
	"notify_followed" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_message" ADD COLUMN "signature" text;--> statement-breakpoint
ALTER TABLE "mail_message" ADD COLUMN "formatted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_read" ADD COLUMN "following" boolean;--> statement-breakpoint
ALTER TABLE "mail_thread" ADD COLUMN "message_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_thread" ADD COLUMN "last_message_at" timestamp (3) with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_person_id_user_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_person" ADD CONSTRAINT "mail_person_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_event_thread_idx" ON "mail_event" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_event_actor_idx" ON "mail_event" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_event_office_idx" ON "mail_event" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "mail_event_person_idx" ON "mail_event" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "mail_message_search_idx" ON "mail_message" USING gin ((setweight(to_tsvector('simple', coalesce("subject", '')), 'A') || setweight(to_tsvector('simple', coalesce(left("body", 100000), '')), 'B')));--> statement-breakpoint
CREATE INDEX "mail_read_thread_idx" ON "mail_read" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "mail_thread_recent_idx" ON "mail_thread" USING btree ("mailbox_id","state","last_message_at");--> statement-breakpoint
-- Hand-written from here. Add it again after generating this file anew.
-- Replies are now written against the number of messages instead of against
-- every change. It starts at the old number, so a draft that was up to date
-- still is, and one that was not still has to be read again.
UPDATE "mail_thread" t SET "message_version" = t."version", "last_message_at" = coalesce(
 (SELECT max(m."received_at") FROM "mail_message" m WHERE m."thread_id" = t."id" AND m."status" <> 'draft'), t."updated_at");
--> statement-breakpoint
-- The outcome of a message counted as a change of its conversation and no longer
-- does. One that waits for a decision can go on from there.
UPDATE "mail_message" SET "thread_version" = "thread_version" + 1
WHERE "status" IN ('restricted', 'held', 'failed', 'partial', 'uncertain');
--> statement-breakpoint
-- The signature of the mailbox was part of the text of a draft. It is now added
-- when somebody sends, so it must not be there twice.
UPDATE "mail_message" m SET "body" = rtrim(left(m."body", length(m."body") - length(b."signature")), E' \n')
FROM "mailbox" b WHERE b."id" = m."mailbox_id" AND m."status" = 'draft' AND b."signature" <> ''
 AND right(m."body", length(b."signature")) = b."signature" AND length(rtrim(left(m."body", length(m."body") - length(b."signature")), E' \n')) > 0;
