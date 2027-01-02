ALTER TABLE "association" ADD COLUMN "communication_text" text;--> statement-breakpoint
ALTER TABLE "contact_choice" ADD COLUMN "electronic" boolean;--> statement-breakpoint
ALTER TABLE "contact_choice" ADD CONSTRAINT "contact_choice_electronic" CHECK ("contact_choice"."electronic" is null or ("contact_choice"."email_notice"="contact_choice"."electronic" and "contact_choice"."optional_news"="contact_choice"."electronic" and not ("contact_choice"."electronic" and "contact_choice"."postal")));--> statement-breakpoint
-- ---- Written by hand ----
-- One choice about electronic communication in place of three. Only the latest
-- record of a person that answered all three the same way becomes an answer: yes
-- to every email without paper, or no to every email. Nothing else changes, so a
-- mix keeps what it allowed and the person is asked at the next sign-in. What an
-- import brought from an earlier system was never an answer to this question,
-- also after a correction of the contact details copied it.
WITH latest AS (
 SELECT DISTINCT ON (c."person_id") c.* FROM "contact_choice" c ORDER BY c."person_id", c."id" DESC
), imported AS (
 SELECT c.* FROM "contact_choice" c JOIN (
  SELECT DISTINCT added.id::integer AS id FROM "migration_run" r
  CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(r."created"->'choices')='array' THEN r."created"->'choices' ELSE '[]'::jsonb END) AS added(id)
 ) batch ON batch.id = c."id"
)
UPDATE "contact_choice" c SET "electronic" = l."email_notice" FROM latest l
WHERE c."id" = l."id" AND l."email_notice" = l."optional_news" AND NOT (l."email_notice" AND l."postal")
AND NOT EXISTS (SELECT 1 FROM imported i WHERE i."person_id" = l."person_id" AND NOT EXISTS (
 SELECT 1 FROM "contact_choice" own WHERE own."person_id" = l."person_id" AND (own."confirmed_on" IS NOT NULL OR own."share_name" OR own."optional_news"
  OR own."email_notice" <> i."email_notice" OR own."postal" <> i."postal" OR own."contact_by" IS DISTINCT FROM i."contact_by")));
