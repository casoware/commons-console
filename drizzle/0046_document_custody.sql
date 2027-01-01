ALTER TABLE "document_release" ADD COLUMN "audience_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "approved_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "published_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "withdrawn_office_id" uuid;--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "withdrawn_reason" text;--> statement-breakpoint
ALTER TABLE "document_version" ADD COLUMN "office_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "office_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "evidence" text;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "held" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_audience_office_id_office_id_fk" FOREIGN KEY ("audience_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_approved_office_id_office_id_fk" FOREIGN KEY ("approved_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_published_office_id_office_id_fk" FOREIGN KEY ("published_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_withdrawn_office_id_office_id_fk" FOREIGN KEY ("withdrawn_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_held_idx" ON "document" USING btree ("evidence") WHERE "document"."held";--> statement-breakpoint
CREATE INDEX "document_office_idx" ON "document" USING btree ("office_id");--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "release_withdrawn_reason" CHECK ("document_release"."withdrawn_reason" is null or ("document_release"."withdrawn_at" is not null and btrim("document_release"."withdrawn_reason")<>''));--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "release_office" CHECK ("document_release"."audience_office_id" is null or "document_release"."audience" in ('committee','officer'));--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_evidence" CHECK ("document"."evidence" is null or ("document"."evidence" in ('recovery','property','journal','invoice','proxy','contact','task') and "document"."office_id" is null));--> statement-breakpoint
-- Hand-written from here to the end of the file.
-- Until now only the accounts in document_access could open a file that was not released to them.
-- No file may open for more accounts because of this upgrade, so every document starts as held:
-- it stays with those accounts until an administrator hands it over.
UPDATE "document" SET "held"=true;--> statement-breakpoint
-- A file that a record refers to is evidence for that record. Recovery evidence always is. Any
-- other file with a release that is not withdrawn is library material and stays so. A file used by
-- several kinds of record belongs to the first in this order.
UPDATE "document" d SET "evidence"=x."kind" FROM (
	SELECT v."document_id", (array_agg(r."kind" ORDER BY r."place"))[1] AS "kind" FROM "document_version" v JOIN (
		SELECT 1 AS "place", 'recovery' AS "kind", "evidence_id" AS "version_id" FROM "account_recovery"
		UNION ALL SELECT 2, 'proxy', "evidence_id" FROM "vote_proxy"
		UNION ALL SELECT 3, 'property', "document_version_id" FROM "property_record"
		UNION ALL SELECT 4, 'invoice', "attachment_id" FROM "invoice"
		UNION ALL SELECT 5, 'journal', "evidence_version_id" FROM "journal_entry"
		UNION ALL SELECT 6, 'contact', "evidence_id" FROM "correspondence"
		UNION ALL SELECT 7, 'task', "evidence_id" FROM "office_task_update"
	) r ON r."version_id"=v."id" GROUP BY v."document_id"
) x WHERE x."document_id"=d."id" AND (x."kind"='recovery' OR NOT EXISTS(
	SELECT 1 FROM "document_version" v JOIN "document_release" l ON l."version_id"=v."id"
	WHERE v."document_id"=d."id" AND l."withdrawn_at" IS NULL
));--> statement-breakpoint
-- Note the one office the uploader held, by term or delegation, at the time of the upload, provided
-- that office still holds a right to manage documents. Releases keep an empty audience office, which
-- means all committees or all officers, as before.
UPDATE "document" d SET "office_id"=was."office_id" FROM (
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
) was WHERE was."document_id"=d."id" AND d."evidence" IS NULL AND EXISTS(
	SELECT 1 FROM "access_grant" a WHERE a."office_id"=was."office_id" AND a."action" IN ('documents.correct','documents.publish')
		AND a."property_id" IS NULL AND a."mailbox_id" IS NULL AND a."revoked_at" IS NULL
		AND a."starts_at"<=now() AND (a."ends_at" IS NULL OR a."ends_at">now())
);--> statement-breakpoint
-- That office takes the document over at once when nobody new would gain it: everyone who now acts
-- for the office, by term or delegation, could already open the file. An empty office qualifies, and
-- its next holder gains the file with the office.
UPDATE "document" d SET "held"=false WHERE d."office_id" IS NOT NULL AND NOT EXISTS(
	SELECT 1 FROM (
		SELECT t."user_id" FROM "office_term" t WHERE t."office_id"=d."office_id"
			AND t."starts_at"<=now() AND t."ends_at">now() AND (t."revoked_at" IS NULL OR t."revoked_at">now())
		UNION
		SELECT g."user_id" FROM "delegation" g JOIN "office_term" t ON t."id"=g."term_id" WHERE t."office_id"=d."office_id"
			AND t."starts_at"<=now() AND t."ends_at">now() AND (t."revoked_at" IS NULL OR t."revoked_at">now())
			AND g."starts_at"<=now() AND g."ends_at">now() AND (g."revoked_at" IS NULL OR g."revoked_at">now())
	) m WHERE NOT EXISTS(SELECT 1 FROM "document_access" a WHERE a."document_id"=d."id" AND a."user_id"=m."user_id")
);
