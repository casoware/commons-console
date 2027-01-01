CREATE TABLE "site_image" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"storage_key" text NOT NULL,
	"name" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"byte_count" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "site_image_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "site_revision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page" text NOT NULL,
	"revision" integer NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" text,
	CONSTRAINT "site_revision_page" CHECK ("site_revision"."page" in ('home','about','news','events','documents','resale','contact','layout')),
	CONSTRAINT "site_revision_published" CHECK (("site_revision"."published_at" is null)=("site_revision"."published_by" is null))
);
--> statement-breakpoint
ALTER TABLE "site_image" ADD CONSTRAINT "site_image_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_revision" ADD CONSTRAINT "site_revision_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_revision" ADD CONSTRAINT "site_revision_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "site_revision_idx" ON "site_revision" USING btree ("page","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "site_revision_draft_idx" ON "site_revision" USING btree ("page") WHERE "site_revision"."published_at" is null;--> statement-breakpoint
-- HAND-WRITTEN, keep when regenerating: the text of the earlier single public
-- page becomes the home page. The entry visitors see now is published. A newer
-- entry that is still a draft or scheduled becomes the draft of the page. News,
-- questions, contacts, closing information and alerts stay where they are, and
-- the new pages list them.
WITH entry AS (
	SELECT p.*, (p.published_at is not null and p.reviewed_at is not null
		and (p.starts_at is null or p.starts_at<=now()) and (p.ends_at is null or p.ends_at>now())
		and not exists (SELECT 1 FROM publication r WHERE r.family_id=p.family_id and r.revision>p.revision
			and r.published_at is not null and coalesce(r.starts_at,r.published_at)<=now()
			and (r.withdrawn_at is null or r.withdrawn_at>=greatest(r.starts_at,r.published_at)))) AS live
	FROM publication p WHERE p.section='home' and p.withdrawn_at is null
), shown AS (
	SELECT * FROM entry WHERE live ORDER BY published_at DESC LIMIT 1
), waiting AS (
	SELECT * FROM entry WHERE not live and (published_at is null or starts_at>now())
		and created_at>coalesce((SELECT created_at FROM shown),'-infinity') ORDER BY created_at DESC LIMIT 1
), moved AS (
	SELECT * FROM shown UNION ALL SELECT * FROM waiting
)
INSERT INTO "site_revision" ("page","revision","content","created_at","created_by","published_at","published_by")
SELECT 'home', row_number() over (ORDER BY live DESC), jsonb_build_object(
	'title', title,
	'intro', CASE WHEN length(body)<=600 THEN body ELSE '' END,
	'picture', '{"kind":"art","scene":"green"}'::jsonb,
	'buttons', '[{"label":"Sign in","target":"sign-in"},{"label":"New here?","target":"page:resale"}]'::jsonb,
	'sections', CASE WHEN length(body)<=600 THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
		'kind','text','heading','','half',false,'text',body,'picture',null,'buttons','[]'::jsonb)) END ||
		'[{"kind":"events","heading":"Coming up","half":true,"when":"upcoming","count":2},{"kind":"news","heading":"Latest news","half":true,"count":3,"full":false},{"kind":"cards","heading":"How can we help?","half":false,"cards":[{"title":"Pay or check your balance","text":"Homeowners can sign in to see what is due and what was paid.","target":"sign-in"},{"title":"Buying or selling a home","text":"Request a resale certificate or register as a new owner.","target":"page:resale"},{"title":"Ask the board","text":"Send a question, report a problem or share an idea.","target":"page:contact"}]},{"kind":"text","heading":"Get to know the community","half":false,"text":"Neighbors look after this place together. See how the association works and how you can take part.","picture":{"kind":"art","scene":"houses"},"buttons":[{"label":"About the community","target":"page:about"}]}]'::jsonb
), created_at, created_by, CASE WHEN live THEN published_at END, CASE WHEN live THEN coalesce(published_by,created_by) END
FROM moved;
-- END HAND-WRITTEN
