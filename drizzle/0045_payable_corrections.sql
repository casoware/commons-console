ALTER TABLE "payable" DROP CONSTRAINT "payable_step";--> statement-breakpoint
DROP INDEX "payable_payment_ref";--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD COLUMN "reversal_id" uuid;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD COLUMN "reversed_receipts" uuid[];--> statement-breakpoint
ALTER TABLE "payable_payment" ADD COLUMN "void_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "payable" ADD COLUMN "void_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_reversal_id_journal_entry_id_fk" FOREIGN KEY ("reversal_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_payment" ADD CONSTRAINT "payable_payment_void_entry_id_journal_entry_id_fk" FOREIGN KEY ("void_entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_void_entry_id_journal_entry_id_fk" FOREIGN KEY ("void_entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payable_payment_void_entry" ON "payable_payment" USING btree ("void_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_void_entry" ON "payable" USING btree ("void_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_payment_ref" ON "payable_payment" USING btree ("payable_id","bank_id","reference") WHERE "payable_payment"."void_entry_id" is null;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_reversal_id_unique" UNIQUE("reversal_id");--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_reversed" CHECK (("deposit_batch"."reversal_id" is null)=("deposit_batch"."reversed_receipts" is null));--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_voided" CHECK (("payable"."state"='void')=("payable"."void_entry_id" is not null));--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_step" CHECK ((("payable"."state" in ('draft','review','returned','rejected') and "payable"."entry_id" is null and "payable"."control_id" is null and "payable"."settled"=0) or
 ("payable"."entry_id" is not null and "payable"."control_id" is not null and (("payable"."state"='approved' and "payable"."settled"=0) or
 ("payable"."state"='partial' and "payable"."settled">0 and "payable"."settled"<"payable"."cents") or ("payable"."state"='void' and "payable"."settled"<"payable"."cents") or ("payable"."state" in ('paid','applied') and "payable"."settled"="payable"."cents")))));