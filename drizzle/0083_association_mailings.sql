CREATE TABLE "mailing_rule" (
	"revision" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"settings" jsonb NOT NULL,
	"since" date NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mailing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"issue" integer DEFAULT 1 NOT NULL,
	"revision" integer NOT NULL,
	"state" text NOT NULL,
	"title" text NOT NULL,
	"text" text,
	"text_by" text,
	"meeting_id" uuid,
	"starts_at" timestamp with time zone,
	"place" text,
	"notice_id" uuid,
	"made_on" date,
	"actor_id" text,
	"office_id" uuid,
	"reason" text,
	"pack_key" text,
	"pack_hash" text,
	"file_key" text,
	"file_hash" text,
	"ownerless" text[] DEFAULT '{}' NOT NULL,
	"asked_on" date,
	"mailed_on" date,
	"mailed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mailing_notice_id_unique" UNIQUE("notice_id"),
	CONSTRAINT "mailing_pack_key_unique" UNIQUE("pack_key"),
	CONSTRAINT "mailing_file_key_unique" UNIQUE("file_key"),
	CONSTRAINT "mailing_made" CHECK (("mailing"."state"='made')=("mailing"."made_on" is not null)),
	CONSTRAINT "mailing_skipped" CHECK ("mailing"."state"<>'skipped' or ("mailing"."actor_id" is not null and "mailing"."reason" is not null)),
	CONSTRAINT "mailing_files" CHECK (num_nonnulls("mailing"."pack_key","mailing"."pack_hash") in (0,2) and num_nonnulls("mailing"."file_key","mailing"."file_hash") in (0,2)),
	CONSTRAINT "mailing_mailed" CHECK (num_nonnulls("mailing"."mailed_on","mailing"."mailed_by") in (0,2) and ("mailing"."mailed_on" is null or "mailing"."pack_key" is not null))
);
--> statement-breakpoint
DROP INDEX "notice_delivery_once";--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD COLUMN "property_id" uuid;--> statement-breakpoint
ALTER TABLE "announcement" ADD COLUMN "rule_revision" integer;--> statement-breakpoint
ALTER TABLE "meeting" ADD COLUMN "send_notice" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mailing_rule" ADD CONSTRAINT "mailing_rule_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing_rule" ADD CONSTRAINT "mailing_rule_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_revision_mailing_rule_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."mailing_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_text_by_user_id_fk" FOREIGN KEY ("text_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_notice_id_announcement_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."announcement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_mailed_by_user_id_fk" FOREIGN KEY ("mailed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mailing_rule_kind" ON "mailing_rule" USING btree ("kind","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "mailing_once" ON "mailing" USING btree ("kind","key","issue");--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD CONSTRAINT "notice_delivery_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_rule_revision_mailing_rule_revision_fk" FOREIGN KEY ("rule_revision") REFERENCES "public"."mailing_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notice_delivery_home" ON "notice_delivery" USING btree ("notice_id","property_id","person_id") WHERE "notice_delivery"."former_person_id" is null;--> statement-breakpoint
CREATE INDEX "notice_delivery_property" ON "notice_delivery" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notice_delivery_once" ON "notice_delivery" USING btree ("notice_id","person_id") WHERE "notice_delivery"."former_person_id" is null and "notice_delivery"."property_id" is null;