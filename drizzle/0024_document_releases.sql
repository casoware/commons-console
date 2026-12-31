CREATE TABLE "document_release" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"recipient_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" text NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	CONSTRAINT "release_scope" CHECK ("document_release"."audience" in ('public','member','board','committee','officer','individual')
 and ("document_release"."audience"='individual')=("document_release"."recipient_id" is not null)),
	CONSTRAINT "release_state" CHECK (("document_release"."published_by" is null)=("document_release"."published_at" is null) and ("document_release"."withdrawn_by" is null)=("document_release"."withdrawn_at" is null))
);
--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "category" text DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "folder" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "effective_on" date;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "expires_on" date;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "remind_on" date;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce("name", '')), 'A') || setweight(to_tsvector('simple', coalesce("category" || ' ' || "folder", '')), 'B')) STORED;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_version_id_document_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_recipient_id_user_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_withdrawn_by_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "release_version_idx" ON "document_release" USING btree ("version_id","audience");--> statement-breakpoint
CREATE INDEX "release_recipient_idx" ON "document_release" USING btree ("recipient_id");--> statement-breakpoint
CREATE INDEX "document_version_search_idx" ON "document_version" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "document_version_remind_idx" ON "document_version" USING btree ("remind_on") WHERE "document_version"."reminded_at" is null;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_dates" CHECK (("document_version"."expires_on" is null or "document_version"."effective_on" is null or "document_version"."expires_on">"document_version"."effective_on") and
 ("document_version"."remind_on" is null or ("document_version"."expires_on" is not null and "document_version"."remind_on"<"document_version"."expires_on")));