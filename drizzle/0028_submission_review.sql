CREATE TABLE "form_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"user_id" text,
	"office_id" uuid,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"reviewer_id" text,
	"mailbox_id" uuid,
	"due_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempted_at" timestamp with time zone,
	"followup_digest" text,
	"expires_at" timestamp with time zone,
	CONSTRAINT "form_notice_followup_digest_unique" UNIQUE("followup_digest")
);
--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "origin_office_id" uuid;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "receipt_email" text;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "reviewer_id" text;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "mailbox_id" uuid;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "due_on" date;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "form_submission" ADD COLUMN "status" text DEFAULT 'submitted' NOT NULL;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "reviewer_id" text;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "mailbox_id" uuid;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "template" text;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_notice" ADD CONSTRAINT "form_notice_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "form_event_submission_idx" ON "form_event" USING btree ("submission_id","created_at");--> statement-breakpoint
CREATE INDEX "form_notice_submission_idx" ON "form_notice" USING btree ("submission_id","created_at");--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_origin_office_id_office_id_fk" FOREIGN KEY ("origin_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submission_reviewer_idx" ON "form_submission" USING btree ("reviewer_id","status");--> statement-breakpoint
CREATE INDEX "submission_mailbox_idx" ON "form_submission" USING btree ("mailbox_id","status");--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "submission_status" CHECK ("form_submission"."status" in ('submitted','requested','answered','approved','denied'));--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "submission_route" CHECK (num_nonnulls("form_submission"."reviewer_id","form_submission"."mailbox_id")<=1);--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_route" CHECK (num_nonnulls("publication"."reviewer_id","publication"."mailbox_id")<=1);