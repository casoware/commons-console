CREATE TABLE "document_alias" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"slug" text NOT NULL,
	"folder_id" uuid,
	"document_id" uuid,
	CONSTRAINT "document_alias_target" CHECK (num_nonnulls("document_alias"."folder_id", "document_alias"."document_id")=1)
);
--> statement-breakpoint
CREATE TABLE "document_folder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_id" uuid,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"audience" text DEFAULT 'board' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_folder_audience" CHECK ("document_folder"."audience" in ('public','member','board')),
	CONSTRAINT "document_folder_names" CHECK (btrim("document_folder"."name")<>'' and "document_folder"."slug"<>'' and "document_folder"."parent_id" is distinct from "document_folder"."id")
);
--> statement-breakpoint
ALTER TABLE "document_release" DROP CONSTRAINT "release_scope";--> statement-breakpoint
ALTER TABLE "document_release" ADD COLUMN "property_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "folder_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "slug" text;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', coalesce("name", ''))) STORED;--> statement-breakpoint
ALTER TABLE "document_alias" ADD CONSTRAINT "document_alias_parent_id_document_folder_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."document_folder"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_alias" ADD CONSTRAINT "document_alias_folder_id_document_folder_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."document_folder"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_alias" ADD CONSTRAINT "document_alias_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_folder" ADD CONSTRAINT "document_folder_parent_id_document_folder_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."document_folder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_folder" ADD CONSTRAINT "document_folder_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_alias_address" ON "document_alias" USING btree (coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),"slug");--> statement-breakpoint
CREATE INDEX "document_alias_folder_idx" ON "document_alias" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "document_alias_document_idx" ON "document_alias" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_folder_address" ON "document_folder" USING btree (coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),"slug");--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_folder_id_document_folder_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."document_folder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "release_property_idx" ON "document_release" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_address" ON "document" USING btree (coalesce("folder_id", '00000000-0000-0000-0000-000000000000'::uuid),"slug");--> statement-breakpoint
CREATE INDEX "document_name_idx" ON "document" USING gin ("search_vector");--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "release_scope" CHECK ("document_release"."audience" in ('public','member','household','board','committee','officer','individual')
 and ("document_release"."audience"='individual')=("document_release"."recipient_id" is not null) and ("document_release"."audience"='household')=("document_release"."property_id" is not null));--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_place" CHECK (("document"."name" is null)=("document"."slug" is null) and ("document"."evidence" is null or ("document"."name" is null and "document"."folder_id" is null)));--> statement-breakpoint
-- ---- Written by hand ----
-- Hand-written from here to the end of the file.
-- The board opens every document from now on. What was held for its uploader until a superuser
-- handed it over goes to the board. Evidence keeps its own rule.
UPDATE "document" SET "held"=false WHERE "evidence" IS NULL;--> statement-breakpoint
-- The starting tree, from the category and the folder that each document had. Releases, versions and
-- their files stay as they are, and nothing opens for members or visitors that did not before:
-- * The name and the place come from the version that most people can open, not from a newer draft.
-- * A folder is as public as the most public of these versions in it, so that its name is known to
--   no more people than before. Every other document in it stays what it was.
-- * The documents with the widest release go first. A number after a name goes to the narrower one.
DO $$
DECLARE
	item record;
	part record;
	inside uuid;
	found_id uuid;
	stem text;
	ending text;
	title text;
	address text;
	n integer;
BEGIN
	FOR item IN
		SELECT d."id", v."name", v."category",
			CASE v."category" WHEN 'rules' THEN 'Governing documents' WHEN 'policies' THEN 'Policies' WHEN 'minutes' THEN 'Meeting minutes'
				WHEN 'budgets' THEN 'Budgets' WHEN 'insurance' THEN 'Insurance' WHEN 'contracts' THEN 'Contracts' WHEN 'forms' THEN 'Forms'
				ELSE CASE WHEN btrim(v."folder",' /')='' THEN 'Other documents' END END AS "top",
			coalesce(array_position(ARRAY['rules','policies','minutes','budgets','insurance','contracts','forms'],v."category"),100) AS "position",
			v."folder",
			CASE v."width" WHEN 1 THEN 'public' WHEN 2 THEN 'member' ELSE 'board' END AS "audience"
		FROM "document" d JOIN LATERAL (
			SELECT w.*, CASE WHEN w."open" ? 'public' THEN 1 WHEN w."open" ? 'member' THEN 2 ELSE 3 END AS "width"
			FROM (
				SELECT x."name", x."category", x."folder", x."version",
					(SELECT coalesce(jsonb_agg(r."audience"),'[]') FROM "document_release" r
						WHERE r."version_id"=x."id" AND r."published_at" IS NOT NULL AND r."withdrawn_at" IS NULL) AS "open",
					(x."effective_on" IS NULL OR x."effective_on"<=clock."day") AND (x."expires_on" IS NULL OR x."expires_on">clock."day") AS "now"
				FROM "document_version" x, (SELECT (now() AT TIME ZONE coalesce((SELECT "timezone" FROM "association" LIMIT 1),'America/New_York'))::date AS "day") clock
				WHERE x."document_id"=d."id"
			) w
			ORDER BY w."open"<>'[]' DESC, w."now" DESC, "width", w."version" DESC LIMIT 1
		) v ON true
		WHERE d."evidence" IS NULL
		ORDER BY v."width", d."created_at", d."id"
	LOOP
		inside := NULL;
		FOR part IN
			SELECT btrim(p."name") AS "name", p."place",
				coalesce(nullif(btrim(regexp_replace(lower(btrim(p."name")),'[^[:alnum:].]+','-','g'),'-.'),''),'folder') AS "slug"
			FROM (
				SELECT item."top" AS "name", 0 AS "place" WHERE item."top" IS NOT NULL
				UNION ALL SELECT * FROM string_to_table(item."folder",'/') WITH ORDINALITY LIMIT 6
			) p WHERE btrim(p."name")<>'' AND (p."place"=0 OR item."top" IS NULL
				OR lower(btrim(p."name")) NOT IN (lower(item."top"),lower(item."category"))) ORDER BY p."place"
		LOOP
			SELECT f."id" INTO found_id FROM "document_folder" f WHERE f."parent_id" IS NOT DISTINCT FROM inside AND f."slug"=part."slug";
			IF found_id IS NULL THEN
				INSERT INTO "document_folder" ("parent_id","name","slug","audience","position","category")
					VALUES (inside,part."name",part."slug",item."audience",CASE WHEN inside IS NULL THEN item."position" ELSE 0 END,item."category")
					RETURNING "id" INTO found_id;
			END IF;
			inside := found_id;
		END LOOP;
		ending := coalesce(substring(item."name" from '.(\.[A-Za-z0-9]{1,8})$'),'');
		stem := left(item."name",length(item."name")-length(ending));
		n := 1;
		LOOP
			title := stem || CASE WHEN n>1 THEN ' (' || n || ')' ELSE '' END || ending;
			address := coalesce(nullif(btrim(regexp_replace(lower(title),'[^[:alnum:].]+','-','g'),'-.'),''),'document' || CASE WHEN n>1 THEN '-' || n ELSE '' END);
			EXIT WHEN NOT EXISTS(SELECT 1 FROM "document" o WHERE o."folder_id" IS NOT DISTINCT FROM inside AND o."slug"=address)
				AND NOT EXISTS(SELECT 1 FROM "document_folder" o WHERE o."parent_id" IS NOT DISTINCT FROM inside AND o."slug"=address);
			n := n+1;
		END LOOP;
		UPDATE "document" SET "folder_id"=inside,"name"=title,"slug"=address WHERE "id"=item."id";
	END LOOP;
	-- An installation without documents starts with these. Every one of them can get another name.
	IF NOT EXISTS(SELECT 1 FROM "document" WHERE "evidence" IS NULL) THEN
		INSERT INTO "document_folder" ("name","slug","position","category") VALUES
			('Governing documents','governing-documents',1,'rules'),('Policies','policies',2,'policies'),
			('Meeting minutes','meeting-minutes',3,'minutes'),('Budgets','budgets',4,'budgets'),
			('Insurance','insurance',5,'insurance'),('Contracts','contracts',6,'contracts');
	END IF;
END $$;
