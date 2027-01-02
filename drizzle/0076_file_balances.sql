ALTER TABLE "statement_import" ADD COLUMN "last_balance" jsonb;--> statement-breakpoint
-- Written by hand from here on. Until now a check number could only be mapped
-- as the reference of a file, and both fields would read the same column. What
-- an import remembers of its columns moves to the field it belongs to.
UPDATE "statement_import" i SET "mapping"=(i."mapping"-'reference')||CASE
 WHEN r."twice" THEN '{}'::jsonb
 WHEN r."target" IS NOT NULL THEN jsonb_build_object(r."target",r."name")
 ELSE jsonb_build_object('reference',r."name") END
FROM (SELECT "id",s."name",
 EXISTS(SELECT 1 FROM jsonb_each_text("mapping"-'reference'-'order') o WHERE lower(btrim(o.value))=lower(btrim(s."name"))) AS "twice",
 CASE WHEN lower(s."name") LIKE '%check%' OR lower(btrim(s."name")) ~ '^(chk|ck)\y' THEN CASE WHEN NOT "mapping" ? 'checkNumber' THEN 'checkNumber' END
  WHEN lower(btrim(s."name")) ~ '^((transaction|trans|fit) ?)?id$' THEN CASE WHEN NOT "mapping" ? 'externalId' THEN 'externalId' END END AS "target"
 FROM "statement_import" CROSS JOIN LATERAL (SELECT "mapping"->>'reference' AS "name") s WHERE s."name" IS NOT NULL) r
WHERE r."id"=i."id";--> statement-breakpoint
-- The last month end that a file stated is the latest balance known from it.
UPDATE "statement_import" SET "last_balance"="month_ends"->-1 WHERE jsonb_typeof("month_ends")='array' AND jsonb_array_length("month_ends")>0;
