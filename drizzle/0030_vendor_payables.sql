CREATE TABLE "payable_authority" (
	"grant_id" uuid PRIMARY KEY NOT NULL,
	"maximum" bigint,
	"allow_preparer" boolean NOT NULL,
	"enabled" boolean NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "payable_threshold" CHECK ("payable_authority"."maximum" is null or "payable_authority"."maximum" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "payable_credit" (
	"payable_id" uuid PRIMARY KEY NOT NULL,
	"original_id" uuid NOT NULL,
	CONSTRAINT "payable_credit_link" CHECK ("payable_credit"."payable_id"<>"payable_credit"."original_id")
);
--> statement-breakpoint
CREATE TABLE "payable_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payable_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"message_id" uuid,
	"storage_key" text,
	"name" text,
	"digest" text,
	"bytes" integer,
	CONSTRAINT "payable_evidence_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "payable_evidence_source" CHECK (("payable_evidence"."message_id" is not null and "payable_evidence"."storage_key" is null and "payable_evidence"."name" is null and "payable_evidence"."bytes" is null and "payable_evidence"."digest" is null) or
 ("payable_evidence"."message_id" is null and "payable_evidence"."storage_key" is not null and "payable_evidence"."name" is not null and "payable_evidence"."bytes" is not null and "payable_evidence"."bytes">0 and "payable_evidence"."digest" is not null))
);
--> statement-breakpoint
CREATE TABLE "payable_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payable_id" uuid NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payable_payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payable_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"method" text NOT NULL,
	"reference" text NOT NULL,
	"paid_on" date NOT NULL,
	"bank_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	CONSTRAINT "payable_payment_amount" CHECK ("payable_payment"."currency"='USD' and "payable_payment"."cents" between 1 and 9007199254740991 and "payable_payment"."method" in ('check','external'))
);
--> statement-breakpoint
CREATE TABLE "payable" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"vendor_id" uuid,
	"claimant_id" text,
	"payee" text NOT NULL,
	"invoice_number" text NOT NULL,
	"description" text NOT NULL,
	"fund_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"control_id" uuid,
	"cents" bigint NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"settled" bigint DEFAULT 0 NOT NULL,
	"service_date" date NOT NULL,
	"due_date" date,
	"state" text DEFAULT 'draft' NOT NULL,
	"entry_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payable_kind" CHECK ("payable"."kind" in ('bill','expense','credit','reimbursement') and ("payable"."kind"='reimbursement')=("payable"."vendor_id" is null) and ("payable"."kind"='reimbursement')=("payable"."claimant_id" is not null)),
	CONSTRAINT "payable_usd" CHECK ("payable"."currency"='USD' and "payable"."cents" between 1 and 9007199254740991 and "payable"."settled" between 0 and "payable"."cents"),
	CONSTRAINT "payable_step" CHECK ((("payable"."state" in ('draft','review','returned','rejected') and "payable"."entry_id" is null and "payable"."control_id" is null and "payable"."settled"=0) or
 ("payable"."entry_id" is not null and "payable"."control_id" is not null and (("payable"."state"='approved' and "payable"."settled"=0) or
 ("payable"."state"='partial' and "payable"."settled">0 and "payable"."settled"<"payable"."cents") or ("payable"."state" in ('paid','applied') and "payable"."settled"="payable"."cents")))))
);
--> statement-breakpoint
CREATE TABLE "vendor_conflict" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "vendor_private" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"encrypted" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_name" text NOT NULL,
	"legal_name" text NOT NULL,
	"categories" text[] DEFAULT '{}' NOT NULL,
	"contacts" text NOT NULL,
	"preferred" text NOT NULL,
	"terms" text NOT NULL,
	"notes" text NOT NULL,
	"assignments" text NOT NULL,
	"responsible_office_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payable_authority" ADD CONSTRAINT "payable_authority_grant_id_access_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_credit" ADD CONSTRAINT "payable_credit_payable_id_payable_id_fk" FOREIGN KEY ("payable_id") REFERENCES "public"."payable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_credit" ADD CONSTRAINT "payable_credit_original_id_payable_id_fk" FOREIGN KEY ("original_id") REFERENCES "public"."payable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_evidence" ADD CONSTRAINT "payable_evidence_payable_id_payable_id_fk" FOREIGN KEY ("payable_id") REFERENCES "public"."payable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_evidence" ADD CONSTRAINT "payable_evidence_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_evidence" ADD CONSTRAINT "payable_evidence_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_evidence" ADD CONSTRAINT "payable_evidence_message_id_mail_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_message"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_history" ADD CONSTRAINT "payable_history_payable_id_payable_id_fk" FOREIGN KEY ("payable_id") REFERENCES "public"."payable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_history" ADD CONSTRAINT "payable_history_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_history" ADD CONSTRAINT "payable_history_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_payment" ADD CONSTRAINT "payable_payment_payable_id_payable_id_fk" FOREIGN KEY ("payable_id") REFERENCES "public"."payable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_payment" ADD CONSTRAINT "payable_payment_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_payment" ADD CONSTRAINT "payable_payment_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_payment" ADD CONSTRAINT "payable_payment_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable_payment" ADD CONSTRAINT "payable_payment_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_claimant_id_user_id_fk" FOREIGN KEY ("claimant_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_control_id_ledger_account_id_fk" FOREIGN KEY ("control_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_private" ADD CONSTRAINT "vendor_private_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor" ADD CONSTRAINT "vendor_responsible_office_id_office_id_fk" FOREIGN KEY ("responsible_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payable_credit_original" ON "payable_credit" USING btree ("original_id");--> statement-breakpoint
CREATE INDEX "payable_evidence_message" ON "payable_evidence" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "payable_evidence_bill" ON "payable_evidence" USING btree ("payable_id");--> statement-breakpoint
CREATE INDEX "payable_evidence_digest" ON "payable_evidence" USING btree ("digest");--> statement-breakpoint
CREATE INDEX "payable_history_bill" ON "payable_history" USING btree ("payable_id","created_at");--> statement-breakpoint
CREATE INDEX "payable_history_actor" ON "payable_history" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_payment_entry" ON "payable_payment" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_payment_ref" ON "payable_payment" USING btree ("payable_id","bank_id","reference");--> statement-breakpoint
CREATE INDEX "payable_payment_bank" ON "payable_payment" USING btree ("bank_id");--> statement-breakpoint
CREATE INDEX "payable_payment_actor" ON "payable_payment" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "payable_vendor_invoice" ON "payable" USING btree ("vendor_id","invoice_number");--> statement-breakpoint
CREATE INDEX "payable_claimant" ON "payable" USING btree ("claimant_id");--> statement-breakpoint
CREATE INDEX "payable_account" ON "payable" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "payable_fund" ON "payable" USING btree ("fund_id");--> statement-breakpoint
CREATE INDEX "payable_actor" ON "payable" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "payable_due" ON "payable" USING btree ("state","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_entry" ON "payable" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_conflict_person" ON "vendor_conflict" USING btree ("vendor_id","user_id") WHERE "vendor_conflict"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "vendor_conflict_user" ON "vendor_conflict" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "vendor_name" ON "vendor" USING btree ("display_name");--> statement-breakpoint
CREATE INDEX "vendor_office" ON "vendor" USING btree ("responsible_office_id");--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;