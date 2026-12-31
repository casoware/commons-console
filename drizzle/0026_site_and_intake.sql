CREATE TABLE "submission_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"field" uuid NOT NULL,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"byte_count" integer NOT NULL,
	"content_type" text NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "submission_file_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "form_submission" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nonce" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"user_id" text,
	"answers" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_submission_nonce_unique" UNIQUE("nonce")
);
--> statement-breakpoint
CREATE TABLE "publication" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"section" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"email" text NOT NULL,
	"audience" text NOT NULL,
	"fields" jsonb NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"published_at" timestamp with time zone,
	"published_by" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	CONSTRAINT "publication_window" CHECK ("publication"."ends_at" is null or "publication"."starts_at" is null or "publication"."starts_at"<"publication"."ends_at"),
	CONSTRAINT "publication_urgent" CHECK ("publication"."section"!='urgent' or "publication"."ends_at" is not null),
	CONSTRAINT "publication_review" CHECK ("publication"."published_at" is null or "publication"."reviewed_at" is not null),
	CONSTRAINT "publication_audience" CHECK ("publication"."section"='form' or "publication"."audience"='public')
);
--> statement-breakpoint
ALTER TABLE "submission_file" ADD CONSTRAINT "submission_file_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_revision_id_publication_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."publication"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_withdrawn_by_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "submission_file_idx" ON "submission_file" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "submission_revision_idx" ON "form_submission" USING btree ("revision_id","created_at");--> statement-breakpoint
CREATE INDEX "submission_user_idx" ON "form_submission" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "publication_revision_idx" ON "publication" USING btree ("family_id","revision");--> statement-breakpoint
CREATE INDEX "publication_visible_idx" ON "publication" USING btree ("section","audience","published_at") WHERE "publication"."withdrawn_at" is null;