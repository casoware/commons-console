ALTER TABLE "document_release" ADD COLUMN "audience_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "approved_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "published_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "withdrawn_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "withdrawn_reason" text;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "office_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_audience_office_id_office_id_fk" FOREIGN KEY ("audience_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_approved_office_id_office_id_fk" FOREIGN KEY ("approved_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_published_office_id_office_id_fk" FOREIGN KEY ("published_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_withdrawn_office_id_office_id_fk" FOREIGN KEY ("withdrawn_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_office_idx" ON "document" USING btree ("office_id");--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "release_withdrawn_reason" CHECK ("document_release"."withdrawn_reason" is null or ("document_release"."withdrawn_at" is not null and btrim("document_release"."withdrawn_reason")<>''));--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "release_office" CHECK ("document_release"."audience_office_id" is null or "document_release"."audience" in ('committee','officer'));--> statement-breakpoint
-- Hand-written from here to the end of the file.
-- A document belongs to the one office its uploader held, by term or delegation, when it was
-- uploaded, provided that office still holds a right to manage documents. Every other document
-- keeps an empty office, so each office that manages documents can reach it. Releases keep an
-- empty audience office, which means all committees or all officers, as before.
UPDATE "document" d SET "office_id"=held."office_id" FROM (
	SELECT h."document_id", min(h."office_id"::text)::uuid AS "office_id" FROM (
		SELECT x."id" AS "document_id", t."office_id" FROM "document" x
		JOIN "office_term" t ON t."user_id"=x."created_by"
			AND t."starts_at"<=x."created_at" AND t."ends_at">x."created_at" AND (t."revoked_at" IS NULL OR t."revoked_at">x."created_at")
		UNION
		SELECT x."id", t."office_id" FROM "document" x
		JOIN "delegation" g ON g."user_id"=x."created_by"
			AND g."starts_at"<=x."created_at" AND g."ends_at">x."created_at" AND (g."revoked_at" IS NULL OR g."revoked_at">x."created_at")
		JOIN "office_term" t ON t."id"=g."term_id"
			AND t."starts_at"<=x."created_at" AND t."ends_at">x."created_at" AND (t."revoked_at" IS NULL OR t."revoked_at">x."created_at")
	) h GROUP BY h."document_id" HAVING count(*)=1
) held WHERE held."document_id"=d."id" AND EXISTS(
	SELECT 1 FROM "access_grant" a WHERE a."office_id"=held."office_id" AND a."action" IN ('documents.correct','documents.publish')
		AND a."property_id" IS NULL AND a."mailbox_id" IS NULL AND a."revoked_at" IS NULL
		AND a."starts_at"<=now() AND (a."ends_at" IS NULL OR a."ends_at">now())
);
