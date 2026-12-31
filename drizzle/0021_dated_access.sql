CREATE TABLE "access_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"user_id" text,
	"office_id" uuid,
	"role" text NOT NULL,
	"action" text NOT NULL,
	"property_id" text,
	"mailbox_id" text,
	CONSTRAINT "access_interval" CHECK ("access_grant"."ends_at" is null or "access_grant"."ends_at">"access_grant"."starts_at"),
	CONSTRAINT "access_subject" CHECK (case
 when "access_grant"."role"='visitor' then "access_grant"."user_id" is null and "access_grant"."office_id" is null and "access_grant"."action"='site.view'
 when "access_grant"."role" in ('officer','committee') then "access_grant"."office_id" is not null and "access_grant"."user_id" is null
 when "access_grant"."role" in ('administrator','board','resident','owner','accountant') then "access_grant"."user_id" is not null and "access_grant"."office_id" is null
 else false end),
	CONSTRAINT "access_scope" CHECK (num_nonnulls("access_grant"."property_id","access_grant"."mailbox_id")<=1),
	CONSTRAINT "access_readonly" CHECK ("access_grant"."role"!='accountant' or "access_grant"."action" in ('accounting.view','accounting.export')),
	CONSTRAINT "access_manage" CHECK ("access_grant"."action"!='access.manage' or ("access_grant"."role"='administrator' and "access_grant"."ends_at" is null and "access_grant"."mailbox_id" is null and "access_grant"."property_id" is null))
);
--> statement-breakpoint
CREATE TABLE "delegation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"user_id" text NOT NULL,
	"grant_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	CONSTRAINT "delegate_interval" CHECK ("delegation"."ends_at" is not null and "delegation"."ends_at">"delegation"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "office_term" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"office_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "office_term_interval" CHECK ("office_term"."ends_at" is not null and "office_term"."ends_at">"office_term"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "office" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "office_title_unique" UNIQUE("title"),
	CONSTRAINT "office_kind" CHECK ("office"."kind" in ('officer','committee'))
);
--> statement-breakpoint
CREATE TABLE "session_office" (
	"session_id" text PRIMARY KEY NOT NULL,
	"office_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_grant_id_access_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_term_id_office_term_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."office_term"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_office" ADD CONSTRAINT "session_office_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_office" ADD CONSTRAINT "session_office_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grant_user_action_idx" ON "access_grant" USING btree ("user_id","action");--> statement-breakpoint
CREATE INDEX "grant_office_action_idx" ON "access_grant" USING btree ("office_id","action");--> statement-breakpoint
CREATE INDEX "grant_property_idx" ON "access_grant" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "grant_mailbox_idx" ON "access_grant" USING btree ("mailbox_id");--> statement-breakpoint
CREATE INDEX "delegate_user_idx" ON "delegation" USING btree ("user_id","grant_id");--> statement-breakpoint
CREATE INDEX "delegate_term_idx" ON "delegation" USING btree ("term_id");--> statement-breakpoint
CREATE INDEX "delegate_grant_idx" ON "delegation" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "term_office_idx" ON "office_term" USING btree ("office_id","starts_at");--> statement-breakpoint
CREATE INDEX "term_user_idx" ON "office_term" USING btree ("user_id","office_id");--> statement-breakpoint
CREATE INDEX "session_office_idx" ON "session_office" USING btree ("office_id");
--> statement-breakpoint
-- Preserve a handover accepted before dated grants became available.
INSERT INTO "access_grant" ("user_id","role","action","starts_at")
SELECT "administrator_id",'administrator','access.manage',"accepted_at"
FROM "association" WHERE "accepted_at" IS NOT NULL;
