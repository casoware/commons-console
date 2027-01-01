CREATE TABLE "mail_quarantine" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"folder" text NOT NULL,
	"validity" text NOT NULL,
	"uid" bigint NOT NULL,
	"bytes" bigint,
	"received_at" timestamp (3) with time zone,
	"sender" text,
	"subject" text,
	"reason" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp (3) with time zone,
	"resolved_by" text,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "mail_message" ADD COLUMN "bcc" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_message" ADD COLUMN "bounced" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_message" ADD COLUMN "incomplete" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_message" ADD COLUMN "sent_copy" text;--> statement-breakpoint
ALTER TABLE "mail_message" ADD COLUMN "sent_copy_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "mailbox" ADD COLUMN "sync_problem" text;--> statement-breakpoint
ALTER TABLE "mailbox" ADD COLUMN "failing_since" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "mail_quarantine" ADD CONSTRAINT "mail_quarantine_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_quarantine" ADD CONSTRAINT "mail_quarantine_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_quarantine_uid_idx" ON "mail_quarantine" USING btree ("mailbox_id","folder","validity","uid");--> statement-breakpoint
CREATE INDEX "mail_quarantine_state_idx" ON "mail_quarantine" USING btree ("mailbox_id","state");--> statement-breakpoint
CREATE INDEX "mail_sent_copy_idx" ON "mail_message" USING btree ("mailbox_id") WHERE "mail_message"."sent_copy"='pending';