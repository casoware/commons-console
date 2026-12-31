CREATE TABLE "receipt_allocation" (
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"receipt_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	CONSTRAINT "allocation_positive" CHECK ("receipt_allocation"."cents">0 and "receipt_allocation"."position">=0)
);
--> statement-breakpoint
CREATE TABLE "assessment_run" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settings" jsonb NOT NULL,
	"preview" jsonb NOT NULL,
	"issued_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "billing_delivery" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"invoice_id" uuid,
	"receipt_id" uuid,
	"method" text NOT NULL,
	"destination" text NOT NULL,
	"sent_on" date,
	"state" text NOT NULL,
	CONSTRAINT "delivery_target" CHECK (num_nonnulls("billing_delivery"."invoice_id","billing_delivery"."receipt_id")=1)
);
--> statement-breakpoint
CREATE TABLE "billing_policy" (
	"revision" integer PRIMARY KEY NOT NULL,
	"settings" jsonb NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deposit_batch" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bank_id" uuid NOT NULL,
	"deposited_on" date NOT NULL,
	"reference" text NOT NULL,
	"total_cents" bigint NOT NULL,
	"entry_id" uuid NOT NULL,
	CONSTRAINT "deposit_batch_entry_id_unique" UNIQUE("entry_id")
);
--> statement-breakpoint
CREATE TABLE "invoice" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fund_id" uuid NOT NULL,
	"property_id" uuid,
	"payer_id" uuid NOT NULL,
	"number" serial NOT NULL,
	"run_id" uuid,
	"annual_year" integer,
	"issue_date" date NOT NULL,
	"items" jsonb NOT NULL,
	"installments" jsonb NOT NULL,
	"total_cents" bigint NOT NULL,
	"snapshot" jsonb NOT NULL,
	"attachment_id" uuid,
	"fingerprint" text NOT NULL,
	"entry_id" uuid,
	"void_entry_id" uuid,
	"issued_at" timestamp with time zone,
	"pdf_key" text,
	"pdf_hash" text,
	CONSTRAINT "invoice_number_unique" UNIQUE("number"),
	CONSTRAINT "invoice_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "invoice_void_entry_id_unique" UNIQUE("void_entry_id"),
	CONSTRAINT "invoice_pdf_key_unique" UNIQUE("pdf_key"),
	CONSTRAINT "invoice_amount" CHECK ("invoice"."total_cents" between 1 and 9007199254740991),
	CONSTRAINT "invoice_issue" CHECK (num_nonnulls("invoice"."entry_id","invoice"."issued_at","invoice"."pdf_key","invoice"."pdf_hash") in (0,4))
);
--> statement-breakpoint
CREATE TABLE "billing_receipt" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fund_id" uuid NOT NULL,
	"property_id" uuid,
	"payer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reference" text NOT NULL,
	"received_on" date NOT NULL,
	"amount" bigint NOT NULL,
	"credit_delta" bigint NOT NULL,
	"payer" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"reversal_id" uuid,
	"return_id" uuid,
	"reason" text,
	"deposit_id" uuid,
	CONSTRAINT "billing_receipt_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "billing_receipt_reversal_id_unique" UNIQUE("reversal_id"),
	CONSTRAINT "billing_receipt_return_id_unique" UNIQUE("return_id"),
	CONSTRAINT "receipt_amount" CHECK ("billing_receipt"."amount" between 1 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "receipt_allocation" ADD CONSTRAINT "receipt_allocation_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocation" ADD CONSTRAINT "receipt_allocation_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_run" ADD CONSTRAINT "assessment_run_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assessment_run" ADD CONSTRAINT "assessment_run_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_delivery" ADD CONSTRAINT "billing_delivery_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_delivery" ADD CONSTRAINT "billing_delivery_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_delivery" ADD CONSTRAINT "billing_delivery_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_delivery" ADD CONSTRAINT "billing_delivery_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_policy" ADD CONSTRAINT "billing_policy_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_policy" ADD CONSTRAINT "billing_policy_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_run_id_assessment_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."assessment_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_attachment_id_document_version_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_void_entry_id_journal_entry_id_fk" FOREIGN KEY ("void_entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_reversal_id_journal_entry_id_fk" FOREIGN KEY ("reversal_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_return_id_journal_entry_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_deposit_id_deposit_batch_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."deposit_batch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_installment" ON "receipt_allocation" USING btree ("receipt_id","invoice_id","position");--> statement-breakpoint
CREATE INDEX "allocation_invoice" ON "receipt_allocation" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE INDEX "delivery_invoice" ON "billing_delivery" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "delivery_receipt" ON "billing_delivery" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "deposit_bank" ON "deposit_batch" USING btree ("bank_id","deposited_on");--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_obligation" ON "invoice" USING btree ("run_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "annual_obligation" ON "invoice" USING btree ("annual_year","property_id") WHERE "invoice"."void_entry_id" is null;--> statement-breakpoint
CREATE INDEX "invoice_property" ON "invoice" USING btree ("property_id","issue_date");--> statement-breakpoint
CREATE INDEX "invoice_payer" ON "invoice" USING btree ("payer_id");--> statement-breakpoint
CREATE INDEX "invoice_fund" ON "invoice" USING btree ("fund_id");--> statement-breakpoint
CREATE INDEX "invoice_attachment" ON "invoice" USING btree ("attachment_id");--> statement-breakpoint
CREATE INDEX "receipt_credit" ON "billing_receipt" USING btree ("payer_id","fund_id","property_id");--> statement-breakpoint
CREATE INDEX "receipt_property" ON "billing_receipt" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "receipt_fund" ON "billing_receipt" USING btree ("fund_id");--> statement-breakpoint
CREATE INDEX "receipt_deposit" ON "billing_receipt" USING btree ("deposit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "check_reference" ON "billing_receipt" USING btree ("payer_id","reference","received_on") WHERE "billing_receipt"."kind"='check' and "billing_receipt"."reversal_id" is null;