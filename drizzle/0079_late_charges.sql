ALTER TABLE "receipt_allocation" DROP CONSTRAINT "allocation_positive";--> statement-breakpoint
DROP INDEX "collection_once";--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD COLUMN "freed_from" uuid;--> statement-breakpoint
ALTER TABLE "collection_event" ADD COLUMN "installment" integer;--> statement-breakpoint
ALTER TABLE "collection_event" ADD COLUMN "cycle" integer;--> statement-breakpoint
ALTER TABLE "collection_event" ADD COLUMN "automatic" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "collection_event" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_freed_from_billing_receipt_id_fk" FOREIGN KEY ("freed_from") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "receipt_freed" ON "billing_receipt" USING btree ("freed_from");--> statement-breakpoint
CREATE UNIQUE INDEX "collection_cycle" ON "collection_event" USING btree ("invoice_id","installment","cycle") WHERE "collection_event"."kind"='penalty' and "collection_event"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "collection_removal" ON "collection_event" USING btree ("invoice_id") WHERE "collection_event"."kind"='removal';--> statement-breakpoint
CREATE UNIQUE INDEX "collection_once" ON "collection_event" USING btree ("invoice_id","day","kind") WHERE "collection_event"."charge_id" is not null and "collection_event"."kind"<>'penalty';--> statement-breakpoint
ALTER TABLE "receipt_allocation" ADD CONSTRAINT "allocation_amount" CHECK ("receipt_allocation"."cents"<>0 and "receipt_allocation"."position">=0);--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "receipt_source" CHECK (("billing_receipt"."kind"='freed')=("billing_receipt"."freed_from" is not null));--> statement-breakpoint
-- Hand-written from here on. Late charge rules now charge by themselves, so each
-- one starts today and reaches back to nothing. The reference it asked for is an
-- optional note.
UPDATE "collection_rule" SET "rule"=("rule"-'authority')||jsonb_build_object(
	'note',"rule"->'authority','monthly',false,'imported',false,
	'from',(now() AT TIME ZONE coalesce((SELECT "timezone" FROM "association" LIMIT 1),'America/New_York'))::date
) WHERE jsonb_typeof("rule")='object';--> statement-breakpoint
UPDATE "invoice" SET "items"=(
	SELECT jsonb_agg(CASE WHEN line ? 'authority' THEN (line-'authority')||jsonb_build_object('note',line->'authority') ELSE line END ORDER BY n)
	FROM jsonb_array_elements("items") WITH ORDINALITY x(line,n)
) WHERE jsonb_path_exists("items",'$[*].authority');--> statement-breakpoint
-- A charge issued so far counts for the first installment, in the order of issue.
UPDATE "collection_event" e SET "installment"=0,"cycle"=x.n,
	"removed_at"=CASE WHEN i."void_entry_id" IS NOT NULL THEN now() END
FROM (SELECT "id",row_number() OVER (PARTITION BY "invoice_id" ORDER BY "created_at","id")-1 AS n FROM "collection_event" WHERE "kind"='penalty') x,"invoice" i
WHERE e."id"=x."id" AND i."id"=e."charge_id";
