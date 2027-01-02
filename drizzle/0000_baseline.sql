-- The whole schema as one migration. "bun run db:generate" wrote the tables,
-- constraints and indexes from src/db/schema.ts. The columns are in the order
-- that the existing installation has them. Everything from "Written by hand" on
-- is what Drizzle cannot generate: keep it when this file is generated again.
CREATE TABLE "access_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"user_id" text,
	"office_id" uuid,
	"role" text NOT NULL,
	"action" text NOT NULL,
	"property_id" text,
	"mailbox_id" text,
	"expected_end" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	CONSTRAINT "access_interval" CHECK ("access_grant"."ends_at" is null or "access_grant"."ends_at">"access_grant"."starts_at"),
	CONSTRAINT "access_subject" CHECK (case
 when "access_grant"."role"='visitor' then "access_grant"."user_id" is null and "access_grant"."office_id" is null and "access_grant"."action"='site.view'
 when "access_grant"."role" in ('officer','committee') then "access_grant"."office_id" is not null and "access_grant"."user_id" is null
 when "access_grant"."role" in ('administrator','board','resident','owner','accountant') then "access_grant"."user_id" is not null and "access_grant"."office_id" is null
 else false end),
	CONSTRAINT "access_expected" CHECK ("access_grant"."expected_end">"access_grant"."starts_at"),
	CONSTRAINT "access_scope" CHECK (num_nonnulls("access_grant"."property_id","access_grant"."mailbox_id")<=1),
	CONSTRAINT "access_readonly" CHECK ("access_grant"."role"!='accountant' or "access_grant"."action" in ('accounting.view','accounting.export','vendors.view','payables.view','custody.export')),
	CONSTRAINT "access_manage" CHECK ("access_grant"."action"!='access.manage' or ("access_grant"."role"='administrator' and "access_grant"."ends_at" is null and "access_grant"."mailbox_id" is null and "access_grant"."property_id" is null)),
	CONSTRAINT "access_accounts" CHECK ("access_grant"."action" not like 'accounts.%' or ("access_grant"."role"='administrator' and "access_grant"."mailbox_id" is null and "access_grant"."property_id" is null))
);
--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "association" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"administrator_id" text NOT NULL,
	"accepted_at" timestamp with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"legal_name" text,
	"display_name" text,
	"logo_key" text,
	"contact_address" text,
	"contact_email" text,
	"remittance_address" text,
	"timezone" text DEFAULT 'America/New_York' NOT NULL,
	"fiscal_end_month" integer DEFAULT 12 NOT NULL,
	"fiscal_end_day" integer DEFAULT 31 NOT NULL,
	"officer_directory" text,
	"assessment_cents" integer,
	"issue_date" date,
	"due_date" date,
	"communication_text" text,
	CONSTRAINT "association_singleton" CHECK ("association"."singleton"),
	CONSTRAINT "association_fiscal" CHECK (make_date(2001,"association"."fiscal_end_month","association"."fiscal_end_day") IS NOT NULL),
	CONSTRAINT "association_billing" CHECK ("association"."assessment_cents">0 AND "association"."issue_date"<="association"."due_date")
);
--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"actor_type" varchar(64) NOT NULL,
	"actor_id" varchar(256),
	"action" varchar(128) NOT NULL,
	"subject_type" varchar(64) NOT NULL,
	"subject_id" varchar(256),
	"outcome" varchar(64),
	"request_id" varchar(128),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "authorization_assignment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scope_kind" text NOT NULL,
	"scope_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role_id" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "authorization_assignment_kind_check" CHECK ("authorization_assignment"."scope_kind" IN ('user','tenant'))
);
--> statement-breakpoint
CREATE TABLE "bank_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"zero_opening_on" date,
	"institution" text,
	"last_digits" text,
	CONSTRAINT "bank_account_account_id_unique" UNIQUE("account_id"),
	CONSTRAINT "bank_kind" CHECK ("bank_account"."kind" in ('checking','savings')),
	CONSTRAINT "bank_last_digits" CHECK ("bank_account"."last_digits" ~ '^[0-9]{3,4}$')
);
--> statement-breakpoint
CREATE TABLE "bank_balance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_feed" (
	"singleton" boolean DEFAULT true NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"encrypted" text NOT NULL,
	"mapped" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"daily" boolean DEFAULT false NOT NULL,
	"started_on" date NOT NULL,
	"through" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"failure" text,
	"lease_id" uuid,
	"leased_until" timestamp with time zone,
	"progress" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requests" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "bank_feed_singleton_unique" UNIQUE("singleton"),
	CONSTRAINT "feed_singleton" CHECK ("bank_feed"."singleton")
);
--> statement-breakpoint
CREATE TABLE "bank_match" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"recorded" text,
	"released_at" timestamp with time zone,
	"automatic" text,
	"undone" boolean DEFAULT false NOT NULL,
	CONSTRAINT "bank_match_author" CHECK (("bank_match"."actor_id" is null) = ("bank_match"."automatic" is not null)),
	CONSTRAINT "bank_match_position" CHECK ("bank_match"."position">0 and ("bank_match"."recorded" is null or "bank_match"."position"=1)),
	CONSTRAINT "bank_match_recorded" CHECK ("bank_match"."recorded" in ('fee','interest','transfer','other'))
);
--> statement-breakpoint
CREATE TABLE "bank_matching" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"ran_at" timestamp with time zone,
	"records_from" date,
	"seen" text,
	CONSTRAINT "bank_matching_singleton" CHECK ("bank_matching"."singleton")
);
--> statement-breakpoint
CREATE TABLE "bank_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bank_id" uuid,
	"wording" text NOT NULL,
	"direction" text NOT NULL,
	"account_id" uuid NOT NULL,
	"fund_id" uuid NOT NULL,
	"retired_at" timestamp with time zone,
	"automatic" boolean DEFAULT false NOT NULL,
	CONSTRAINT "bank_rule_direction" CHECK ("bank_rule"."direction" in ('in','out')),
	CONSTRAINT "bank_rule_wording" CHECK (length("bank_rule"."wording") between 3 and 200)
);
--> statement-breakpoint
CREATE TABLE "bank_transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_id" uuid NOT NULL,
	"occurred_on" date NOT NULL,
	"cents" bigint NOT NULL,
	"description" text NOT NULL,
	"external_id" text,
	"pending" boolean NOT NULL,
	"candidate_id" uuid,
	"resolution" text,
	"reason" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"check_number" text,
	"reference" text,
	CONSTRAINT "bank_line_excluded" CHECK ("bank_transaction"."resolution"<>'excluded' or "bank_transaction"."reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "budget_revision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"year_end" date NOT NULL,
	"fund_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"cents" bigint NOT NULL,
	"reason" text NOT NULL,
	"copied_from" uuid,
	CONSTRAINT "budget_amount" CHECK ("budget_revision"."cents" between 0 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "clearance_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"line_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"cleared_on" date
);
--> statement-breakpoint
CREATE TABLE "delegation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"user_id" text NOT NULL,
	"grant_id" uuid NOT NULL,
	"term_id" uuid NOT NULL,
	CONSTRAINT "delegate_interval" CHECK ("delegation"."ends_at" is not null and "delegation"."ends_at">"delegation"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "document_access" (
	"document_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"can_append" boolean DEFAULT false NOT NULL,
	"granted_at" timestamp (3) with time zone DEFAULT now() NOT NULL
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
CREATE TABLE "document_release" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"audience" text NOT NULL,
	"recipient_id" text,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" text NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	"audience_office_id" uuid,
	"approved_office_id" uuid,
	"published_office_id" uuid,
	"withdrawn_office_id" uuid,
	"withdrawn_reason" text,
	"property_id" uuid,
	CONSTRAINT "release_withdrawn_reason" CHECK ("document_release"."withdrawn_reason" is null or ("document_release"."withdrawn_at" is not null and btrim("document_release"."withdrawn_reason")<>'')),
	CONSTRAINT "release_office" CHECK ("document_release"."audience_office_id" is null or "document_release"."audience" in ('committee','officer')),
	CONSTRAINT "release_scope" CHECK ("document_release"."audience" in ('public','member','household','board','committee','officer','individual')
 and ("document_release"."audience"='individual')=("document_release"."recipient_id" is not null) and ("document_release"."audience"='household')=("document_release"."property_id" is not null)),
	CONSTRAINT "release_state" CHECK (("document_release"."published_by" is null)=("document_release"."published_at" is null) and ("document_release"."withdrawn_by" is null)=("document_release"."withdrawn_at" is null))
);
--> statement-breakpoint
CREATE TABLE "document_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"storage_key" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_count" integer NOT NULL,
	"sha256" text NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"folder" text DEFAULT '' NOT NULL,
	"effective_on" date,
	"expires_on" date,
	"remind_on" date,
	"reminded_at" timestamp with time zone,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce("name", '')), 'A') || setweight(to_tsvector('simple', coalesce("category" || ' ' || "folder", '')), 'B')) STORED,
	"office_id" uuid,
	CONSTRAINT "document_version_dates" CHECK (("document_version"."expires_on" is null or "document_version"."effective_on" is null or "document_version"."expires_on">"document_version"."effective_on") and
 ("document_version"."remind_on" is null or ("document_version"."expires_on" is not null and "document_version"."remind_on"<"document_version"."expires_on"))),
	CONSTRAINT "document_version_positive" CHECK ("document_version"."version" > 0),
	CONSTRAINT "document_version_bytes_positive" CHECK ("document_version"."byte_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "document" (
	"id" uuid PRIMARY KEY NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"current_version" integer NOT NULL,
	"office_id" uuid,
	"evidence" text,
	"held" boolean DEFAULT false NOT NULL,
	"folder_id" uuid,
	"name" text,
	"slug" text,
	"search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', coalesce("name", ''))) STORED,
	CONSTRAINT "document_place" CHECK (("document"."name" is null)=("document"."slug" is null) and ("document"."evidence" is null or ("document"."name" is null and "document"."folder_id" is null))),
	CONSTRAINT "document_evidence" CHECK ("document"."evidence" is null or ("document"."evidence" in ('recovery','property','journal','statement','invoice','proxy','contact','task','matter','certificate') and "document"."office_id" is null)),
	CONSTRAINT "document_current_version_positive" CHECK ("document"."current_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "bank_feed_exception" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bank_id" uuid NOT NULL,
	"line_key" text NOT NULL,
	"reason" text NOT NULL,
	"occurred_on" date,
	"amount" text NOT NULL,
	"description" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "fiscal_period" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"year_end" date NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "fiscal_period_range" CHECK ("fiscal_period"."starts_on" <= "fiscal_period"."ends_on" and "fiscal_period"."ends_on" <= "fiscal_period"."year_end")
);
--> statement-breakpoint
CREATE TABLE "fund" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "fund_code_unique" UNIQUE("code"),
	CONSTRAINT "fund_kind" CHECK ("fund"."kind" in ('operating','reserve','restricted'))
);
--> statement-breakpoint
CREATE TABLE "journal_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"line_count" integer NOT NULL,
	"fingerprint" text NOT NULL,
	"kind" text NOT NULL,
	"currency" text NOT NULL,
	"period_id" uuid NOT NULL,
	"accounting_date" date NOT NULL,
	"service_date" date,
	"payment_date" date,
	"import_date" date,
	"reference" text NOT NULL,
	"memo" text,
	"evidence_version_id" uuid,
	"reversal_of" uuid,
	"recurring_from" uuid,
	"frequency" text,
	"actor_id" text,
	"office_id" uuid,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_line_count" CHECK ("journal_entry"."line_count" between 2 and 500),
	CONSTRAINT "journal_author" CHECK ("journal_entry"."actor_id" is not null or "journal_entry"."source_type" = 'bank-line'),
	CONSTRAINT "journal_usd" CHECK ("journal_entry"."currency" = 'USD'),
	CONSTRAINT "journal_reversal_kind" CHECK (("journal_entry"."kind" = 'reversal') = ("journal_entry"."reversal_of" is not null)),
	CONSTRAINT "journal_frequency" CHECK (("journal_entry"."kind" = 'recurring') = ("journal_entry"."frequency" is not null))
);
--> statement-breakpoint
CREATE TABLE "journal_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"fund_id" uuid NOT NULL,
	"fund_code" text NOT NULL,
	"fund_name" text NOT NULL,
	"account_id" uuid NOT NULL,
	"account_code" text NOT NULL,
	"account_name" text NOT NULL,
	"purpose" text,
	"side" text NOT NULL,
	"cents" bigint NOT NULL,
	"property_id" uuid,
	"payer_id" uuid,
	"vendor_id" uuid,
	"memo" text,
	CONSTRAINT "journal_side" CHECK ("journal_line"."side" in ('debit','credit')),
	CONSTRAINT "journal_cents" CHECK ("journal_line"."cents" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "ledger_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "ledger_account_code_unique" UNIQUE("code"),
	CONSTRAINT "ledger_account_kind" CHECK ("ledger_account"."kind" in ('asset','liability','equity','income','expense'))
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"recipient_id" varchar(128) NOT NULL,
	"type" varchar(128) NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"read_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "office_term" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"office_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"expected_end" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"replaces_id" uuid,
	CONSTRAINT "office_term_interval" CHECK ("office_term"."ends_at" is null or "office_term"."ends_at">"office_term"."starts_at"),
	CONSTRAINT "office_term_expected" CHECK ("office_term"."expected_end">"office_term"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "office" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "office_title_unique" UNIQUE("title"),
	CONSTRAINT "office_kind" CHECK ("office"."kind" in ('officer','committee'))
);
--> statement-breakpoint
CREATE TABLE "posting_mapping" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fund_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"account_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "posting_mapping_purpose" CHECK ("posting_mapping"."purpose" in ('cash','undeposited','receivables','clearing','payables','unapplied','balance','assessments','lateFees','processorFees'))
);
--> statement-breakpoint
CREATE TABLE "processor_fee" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"line_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	CONSTRAINT "processor_fee_cents" CHECK ("processor_fee"."cents" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"owner_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce("name", '')), 'A') || setweight(to_tsvector('simple', coalesce("description", '')), 'B')) STORED
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"factor_verified" boolean DEFAULT false NOT NULL,
	"verified_at" timestamp with time zone,
	"as_homeowner" boolean DEFAULT false NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "session_office" (
	"session_id" text PRIMARY KEY NOT NULL,
	"office_id" uuid
);
--> statement-breakpoint
CREATE TABLE "statement_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"bank_id" uuid NOT NULL,
	"format" text NOT NULL,
	"mapping" jsonb,
	"digest" text NOT NULL,
	"storage_key" text,
	"byte_count" integer NOT NULL,
	"row_count" integer NOT NULL,
	"total_cents" bigint NOT NULL,
	"month_ends" jsonb,
	"last_balance" jsonb,
	CONSTRAINT "statement_import_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "statement_private_source" CHECK (("statement_import"."format"='feed')=("statement_import"."storage_key" is null))
);
--> statement-breakpoint
CREATE TABLE "statement_row" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"import_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"outcome" text NOT NULL,
	"occurred_on" date NOT NULL,
	"cents" bigint NOT NULL,
	"description" text NOT NULL,
	"external_id" text,
	"pending" boolean NOT NULL,
	"check_number" text,
	"reference" text
);
--> statement-breakpoint
CREATE TABLE "stripe_binding" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scope_kind" varchar(6) NOT NULL,
	"scope_id" varchar(128) NOT NULL,
	"local_resource_id" varchar(128) NOT NULL,
	"connection_id" varchar(64) NOT NULL,
	"resource_kind" varchar(8) NOT NULL,
	"remote_id" varchar(128) NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"retired_at" timestamp (3) with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"lease_until" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "stripe_inbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"connection_id" varchar(64) NOT NULL,
	"account_id" varchar(128) NOT NULL,
	"mode" varchar(4) NOT NULL,
	"event_id" varchar(128) NOT NULL,
	"body_sha256" varchar(64) NOT NULL,
	"event_type" text NOT NULL,
	"binding_id" uuid,
	"remote_hint" varchar(128),
	"state" varchar(12) NOT NULL,
	"received_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"attempt_token" uuid,
	"lease_until" timestamp (3) with time zone,
	"error_code" varchar(32),
	"last_conflict_sha256" varchar(64),
	"reconcile_again" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stripe_operation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scope_kind" varchar(6) NOT NULL,
	"scope_id" varchar(128) NOT NULL,
	"actor_user_id" varchar(128) NOT NULL,
	"connection_id" varchar(64) NOT NULL,
	"kind" varchar(24) NOT NULL,
	"caller_key" varchar(128) NOT NULL,
	"digest" varchar(64) NOT NULL,
	"binding_id" uuid,
	"source_binding_id" uuid NOT NULL,
	"status" varchar(24) NOT NULL,
	"intent" jsonb,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	"first_dispatch_at" timestamp (3) with time zone,
	"attempt_token" uuid,
	"lease_until" timestamp (3) with time zone,
	"revision" integer DEFAULT 0 NOT NULL,
	"error_code" varchar(32),
	"checkout_remote_id" varchar(128)
);
--> statement-breakpoint
CREATE TABLE "stripe_projection" (
	"binding_id" uuid PRIMARY KEY NOT NULL,
	"checkout" jsonb,
	"payment" jsonb,
	"synced_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_export_transfer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"requester_id" varchar(128) NOT NULL,
	"scope_kind" varchar(6) NOT NULL,
	"scope_id" varchar(128) NOT NULL,
	"definition" varchar(64) NOT NULL,
	"version" varchar(64) NOT NULL,
	"direction" varchar(6) NOT NULL,
	"status" varchar(12) NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	"started_at" timestamp (3) with time zone,
	"completed_at" timestamp (3) with time zone,
	"snapshot_at" timestamp (3) with time zone,
	"artifact_expires_at" timestamp (3) with time zone,
	"idempotency_key" varchar(128),
	"fingerprint" varchar(64),
	"source_hash" varchar(64),
	"source_length" integer,
	"source_key" text,
	"output_key" text,
	"job_id" uuid,
	"job_queue" varchar(64),
	"row_count" integer,
	"byte_count" integer,
	"error_code" varchar(32),
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"errors_truncated" integer DEFAULT 0 NOT NULL,
	"artifact_keys" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"two_factor_enabled" boolean DEFAULT false NOT NULL,
	"last_sign_in_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_address" text,
	"closed_reason" text,
	CONSTRAINT "user_email_unique" UNIQUE("email"),
	CONSTRAINT "user_closed" CHECK (num_nulls("user"."closed_at","user"."closed_address","user"."closed_reason") in (0,3))
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contact_choice" (
	"id" serial PRIMARY KEY NOT NULL,
	"person_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"postal" boolean NOT NULL,
	"email_notice" boolean NOT NULL,
	"share_name" boolean NOT NULL,
	"share_email" boolean NOT NULL,
	"share_phone" boolean NOT NULL,
	"share_address" boolean NOT NULL,
	"confirmed_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"optional_news" boolean DEFAULT false NOT NULL,
	"contact_by" text,
	"electronic" boolean,
	CONSTRAINT "directory_visibility" CHECK ("contact_choice"."share_name" or not ("contact_choice"."share_email" or "contact_choice"."share_phone" or "contact_choice"."share_address")),
	CONSTRAINT "contact_choice_electronic" CHECK ("contact_choice"."electronic" is null or ("contact_choice"."email_notice"="contact_choice"."electronic" and "contact_choice"."optional_news"="contact_choice"."electronic" and not ("contact_choice"."electronic" and "contact_choice"."postal"))),
	CONSTRAINT "contact_way" CHECK ("contact_choice"."contact_by" in ('email','postal','phone','text','mobile'))
);
--> statement-breakpoint
CREATE TABLE "contact_correction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"email" text,
	"mailing_address" text,
	"phone" text,
	"accepted" boolean,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contact_issue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"occurred_on" date NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_contact" (
	"relationship_id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid NOT NULL,
	"primary_recipient" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "home_invitation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"relationship_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"email" text NOT NULL,
	"expires_on" date NOT NULL,
	"claimed_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"grant_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "home_invitation_grant_id_unique" UNIQUE("grant_id"),
	CONSTRAINT "home_approval" CHECK (("home_invitation"."approved_at" is null and "home_invitation"."grant_id" is null and "home_invitation"."approved_by" is null) or
 ("home_invitation"."claimed_at" is not null and "home_invitation"."approved_at" is not null and "home_invitation"."approved_by" is not null and "home_invitation"."grant_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "person" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"email" text,
	"phone" text,
	"mailing_address" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "person_kind" CHECK ("person"."kind" in ('individual','trust','entity'))
);
--> statement-breakpoint
CREATE TABLE "property" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lot_id" text NOT NULL,
	"street_address" text NOT NULL,
	"mailing_address" text,
	"section" text,
	"status" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "property_status" CHECK ("property"."status" in ('active','inactive'))
);
--> statement-breakpoint
CREATE TABLE "property_record" (
	"id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid NOT NULL,
	"relationship_id" uuid,
	"document_version_id" uuid,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"occurred_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "property_record_kind" CHECK ("property_record"."kind" in ('letter','phone','email','meeting') or
  ("property_record"."kind"='evidence' and "property_record"."document_version_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "property_relationship" (
	"id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid NOT NULL,
	"person_id" uuid,
	"represents_id" uuid,
	"role" text NOT NULL,
	"residence" text NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"expected_end" date,
	"reminded_at" timestamp with time zone,
	CONSTRAINT "relationship_dates" CHECK ("property_relationship"."ends_on" is null or "property_relationship"."ends_on" > "property_relationship"."starts_on" or ("property_relationship"."role"='owner' and "property_relationship"."ends_on" = "property_relationship"."starts_on")),
	CONSTRAINT "relationship_expected" CHECK ("property_relationship"."expected_end" > "property_relationship"."starts_on"),
	CONSTRAINT "relationship_start" CHECK ("property_relationship"."starts_on" is not null or "property_relationship"."ends_on" is not null),
	CONSTRAINT "relationship_role" CHECK ("property_relationship"."role" in ('owner','representative','tenant','occupant','vacancy')
  and ("property_relationship"."person_id" is null) = ("property_relationship"."role" = 'vacancy')
  and ("property_relationship"."represents_id" is not null) = ("property_relationship"."role" = 'representative')
  and ("property_relationship"."represents_id" is null or "property_relationship"."represents_id" <> "property_relationship"."person_id")),
	CONSTRAINT "relationship_residence" CHECK ("property_relationship"."residence" = 'unknown' or
  ("property_relationship"."role"='owner' and "property_relationship"."residence" in ('resident','absentee')))
);
--> statement-breakpoint
CREATE TABLE "office_preset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"actions" text[] NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "office_preset_kind" CHECK ("office_preset"."kind" in ('officer','committee')),
	CONSTRAINT "office_preset_actions" CHECK (cardinality("office_preset"."actions")>0)
);
--> statement-breakpoint
CREATE TABLE "account_address_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"previous" text NOT NULL,
	"email" text NOT NULL,
	"reason" text NOT NULL,
	"token_digest" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"cancelled_at" timestamp (3) with time zone,
	"confirmed_at" timestamp (3) with time zone,
	CONSTRAINT "account_address_change_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "address_change_outcome" CHECK ("account_address_change"."requested_by"<>"account_address_change"."user_id" and ("account_address_change"."cancelled_at" is null or "account_address_change"."confirmed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "account_recovery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_id" text NOT NULL,
	"custodian_id" text NOT NULL,
	"grant_id" uuid NOT NULL,
	"evidence_id" uuid NOT NULL,
	"factor_id" text NOT NULL,
	"address_digest" text NOT NULL,
	"token_digest" text NOT NULL,
	"approved_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"cancelled_at" timestamp (3) with time zone,
	"completed_at" timestamp (3) with time zone,
	CONSTRAINT "account_recovery_token_digest_unique" UNIQUE("token_digest"),
	CONSTRAINT "recovery_separation" CHECK ("account_recovery"."target_id"<>"account_recovery"."custodian_id" and "account_recovery"."expires_at">"account_recovery"."approved_at" and ("account_recovery"."completed_at" is null or "account_recovery"."cancelled_at" is null))
);
--> statement-breakpoint
CREATE TABLE "account_attempt" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"resets_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "receipt_allocation" (
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"receipt_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	CONSTRAINT "allocation_amount" CHECK ("receipt_allocation"."cents"<>0 and "receipt_allocation"."position">=0)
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
CREATE TABLE "billing_logo" (
	"digest" text PRIMARY KEY NOT NULL,
	"storage_key" text NOT NULL,
	CONSTRAINT "billing_logo_storage_key_unique" UNIQUE("storage_key")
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
CREATE TABLE "billing_cycle_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cycle_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"person_id" uuid,
	"position" integer NOT NULL,
	"email" text,
	"state" text NOT NULL,
	"data" jsonb NOT NULL,
	"sent_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_cycle_policy" (
	"revision" serial PRIMARY KEY NOT NULL,
	"settings" jsonb NOT NULL,
	"since" date NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_cycle" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"made_on" date,
	"revision" integer NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"reason" text,
	"late_count" integer DEFAULT 0 NOT NULL,
	"late_cents" bigint DEFAULT 0 NOT NULL,
	"pack_key" text,
	"pack_hash" text,
	"asked_on" date,
	"mailed_on" date,
	"mailed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_cycle_pack_key_unique" UNIQUE("pack_key"),
	CONSTRAINT "billing_cycle_skipped" CHECK ("billing_cycle"."made_on" is not null or ("billing_cycle"."actor_id" is not null and "billing_cycle"."reason" is not null)),
	CONSTRAINT "billing_cycle_pack" CHECK (num_nonnulls("billing_cycle"."pack_key","billing_cycle"."pack_hash") in (0,2)),
	CONSTRAINT "billing_cycle_mailed" CHECK (num_nonnulls("billing_cycle"."mailed_on","billing_cycle"."mailed_by") in (0,2) and ("billing_cycle"."mailed_on" is null or "billing_cycle"."pack_key" is not null))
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
	"reversal_id" uuid,
	"reversed_receipts" uuid[],
	CONSTRAINT "deposit_batch_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "deposit_batch_reversal_id_unique" UNIQUE("reversal_id"),
	CONSTRAINT "deposit_reversed" CHECK (("deposit_batch"."reversal_id" is null)=("deposit_batch"."reversed_receipts" is null))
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
	"imported" boolean DEFAULT false NOT NULL,
	"late_from" date,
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
	"imported" boolean DEFAULT false NOT NULL,
	"freed_from" uuid,
	CONSTRAINT "billing_receipt_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "billing_receipt_reversal_id_unique" UNIQUE("reversal_id"),
	CONSTRAINT "billing_receipt_return_id_unique" UNIQUE("return_id"),
	CONSTRAINT "receipt_source" CHECK (("billing_receipt"."kind"='freed')=("billing_receipt"."freed_from" is not null)),
	CONSTRAINT "receipt_amount" CHECK ("billing_receipt"."amount" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "mailing_rule" (
	"revision" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"settings" jsonb NOT NULL,
	"since" date NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mailing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"issue" integer DEFAULT 1 NOT NULL,
	"revision" integer NOT NULL,
	"state" text NOT NULL,
	"title" text NOT NULL,
	"text" text,
	"text_by" text,
	"meeting_id" uuid,
	"starts_at" timestamp with time zone,
	"place" text,
	"notice_id" uuid,
	"made_on" date,
	"actor_id" text,
	"office_id" uuid,
	"reason" text,
	"pack_key" text,
	"pack_hash" text,
	"file_key" text,
	"file_hash" text,
	"ownerless" text[] DEFAULT '{}' NOT NULL,
	"asked_on" date,
	"mailed_on" date,
	"mailed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mailing_notice_id_unique" UNIQUE("notice_id"),
	CONSTRAINT "mailing_pack_key_unique" UNIQUE("pack_key"),
	CONSTRAINT "mailing_file_key_unique" UNIQUE("file_key"),
	CONSTRAINT "mailing_made" CHECK (("mailing"."state"='made')=("mailing"."made_on" is not null)),
	CONSTRAINT "mailing_skipped" CHECK ("mailing"."state"<>'skipped' or ("mailing"."actor_id" is not null and "mailing"."reason" is not null)),
	CONSTRAINT "mailing_files" CHECK (num_nonnulls("mailing"."pack_key","mailing"."pack_hash") in (0,2) and num_nonnulls("mailing"."file_key","mailing"."file_hash") in (0,2)),
	CONSTRAINT "mailing_mailed" CHECK (num_nonnulls("mailing"."mailed_on","mailing"."mailed_by") in (0,2) and ("mailing"."mailed_on" is null or "mailing"."pack_key" is not null))
);
--> statement-breakpoint
CREATE TABLE "news_opt_out" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_opt_out_delivery_id_unique" UNIQUE("delivery_id")
);
--> statement-breakpoint
CREATE TABLE "notice_delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notice_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"reason" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unsubscribe_digest" text,
	"mailed_by" text,
	"retry_by" text,
	"former_person_id" uuid,
	"property_id" uuid,
	CONSTRAINT "notice_delivery_unsubscribe_digest_unique" UNIQUE("unsubscribe_digest")
);
--> statement-breakpoint
CREATE TABLE "announcement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"audience" text NOT NULL,
	"section" text,
	"pinned" boolean NOT NULL,
	"urgent" boolean NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"mailbox_id" uuid,
	"meeting_id" uuid,
	"meeting_revision" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"office_id" uuid,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	"planned_at" timestamp with time zone,
	"channels" text[] DEFAULT '{}' NOT NULL,
	"rule_revision" integer,
	CONSTRAINT "notice_interval" CHECK ("announcement"."starts_at"<"announcement"."expires_at")
);
--> statement-breakpoint
CREATE TABLE "correspondence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid,
	"property_id" uuid,
	"person_id" uuid,
	"submission_id" uuid,
	"vendor_id" uuid,
	"payable_id" uuid,
	"invoice_id" uuid,
	"resolution_id" uuid,
	"entry_id" uuid,
	"channel" text NOT NULL,
	"evidence_id" uuid,
	"occurred" date,
	"direction" text,
	"contact" text,
	"summary" text,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	"reason" text,
	"matter_id" uuid,
	CONSTRAINT "correspondence_target" CHECK (num_nonnulls("correspondence"."person_id","correspondence"."property_id","correspondence"."submission_id","correspondence"."vendor_id","correspondence"."payable_id","correspondence"."invoice_id","correspondence"."resolution_id","correspondence"."entry_id","correspondence"."matter_id")=1),
	CONSTRAINT "correspondence_channel" CHECK (("correspondence"."channel"='email' and "correspondence"."thread_id" is not null and num_nonnulls("correspondence"."evidence_id","correspondence"."occurred","correspondence"."direction","correspondence"."contact","correspondence"."summary")=0) or ("correspondence"."channel" in ('telephone','postal') and "correspondence"."thread_id" is null and num_nonnulls("correspondence"."occurred","correspondence"."direction","correspondence"."contact","correspondence"."summary")=4)),
	CONSTRAINT "correspondence_withdrawn" CHECK (num_nonnulls("correspondence"."withdrawn_at","correspondence"."withdrawn_by","correspondence"."reason") in (0,3))
);
--> statement-breakpoint
CREATE TABLE "custody_hold" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	"release_reason" text
);
--> statement-breakpoint
CREATE TABLE "custody_package" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"mailbox_id" uuid,
	"versions" uuid[] NOT NULL,
	"from_day" date NOT NULL,
	"through_day" date NOT NULL,
	"records" integer NOT NULL,
	"files" integer NOT NULL,
	"bytes" integer NOT NULL,
	"storage_key" text,
	"digest" text NOT NULL,
	"disposed_by" text,
	"disposed_at" timestamp with time zone,
	"disposition" text,
	"matters" uuid[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "custody_package_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "custody_dates" CHECK ("custody_package"."through_day">="custody_package"."from_day"),
	CONSTRAINT "custody_mail" CHECK (("custody_package"."scope"='mail')=("custody_package"."mailbox_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "custody_policy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"days" integer,
	"reason" text NOT NULL,
	CONSTRAINT "custody_policy_positive" CHECK ("custody_policy"."days">0)
);
--> statement-breakpoint
CREATE TABLE "closing_check" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid NOT NULL,
	"payer_id" uuid NOT NULL,
	"authority" text NOT NULL,
	"evidence_id" uuid NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "form_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "form_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"user_id" text,
	"office_id" uuid,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"reviewer_id" text,
	"mailbox_id" uuid,
	"due_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"route_office_id" uuid,
	"route_everyone" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "form_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempted_at" timestamp with time zone,
	"followup_digest" text,
	"expires_at" timestamp with time zone,
	CONSTRAINT "form_notice_followup_digest_unique" UNIQUE("followup_digest")
);
--> statement-breakpoint
CREATE TABLE "form_quarantine" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nonce" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"receipt_email" text NOT NULL,
	"answers" jsonb NOT NULL,
	"reasons" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_quarantine_nonce_unique" UNIQUE("nonce"),
	CONSTRAINT "form_quarantine_reasons" CHECK (cardinality("form_quarantine"."reasons")>0)
);
--> statement-breakpoint
CREATE TABLE "form_quarantine_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quarantine_id" uuid NOT NULL,
	"field" uuid NOT NULL,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"byte_count" integer NOT NULL,
	"content_type" text NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "form_quarantine_file_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "closing_statement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"as_of" date NOT NULL,
	"snapshot" jsonb NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" text,
	"released_office_id" uuid,
	CONSTRAINT "closing_release" CHECK (("closing_statement"."released_at" is null)=("closing_statement"."released_by" is null))
);
--> statement-breakpoint
CREATE TABLE "submission_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"submission_id" uuid NOT NULL,
	"field" uuid NOT NULL,
	"name" text NOT NULL,
	"storage_key" text NOT NULL,
	"byte_count" integer NOT NULL,
	"content_type" text NOT NULL,
	"sha256" text NOT NULL,
	CONSTRAINT "submission_file_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "submission_invoice" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	CONSTRAINT "submission_invoice_invoice_id_unique" UNIQUE("invoice_id")
);
--> statement-breakpoint
CREATE TABLE "form_submission" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nonce" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"user_id" text,
	"answers" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"origin_office_id" uuid,
	"receipt_email" text,
	"reviewer_id" text,
	"mailbox_id" uuid,
	"due_on" date,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"route_office_id" uuid,
	"route_everyone" boolean DEFAULT false NOT NULL,
	"handler_id" text,
	"handled_at" timestamp with time zone,
	CONSTRAINT "form_submission_nonce_unique" UNIQUE("nonce"),
	CONSTRAINT "submission_status" CHECK ("form_submission"."status" in ('submitted','requested','answered','approved','denied')),
	CONSTRAINT "submission_route" CHECK (num_nonnulls("form_submission"."reviewer_id","form_submission"."mailbox_id","form_submission"."route_office_id")+"form_submission"."route_everyone"::int<=1),
	CONSTRAINT "submission_handler" CHECK (("form_submission"."handler_id" is null)=("form_submission"."handled_at" is null))
);
--> statement-breakpoint
CREATE TABLE "mail_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"changed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"outcome" text NOT NULL,
	"accepted" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_cursor" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"folder" text NOT NULL,
	"validity" text NOT NULL,
	"last_uid" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"kind" text NOT NULL,
	"person_id" text,
	"state" text,
	"reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_attachment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"bytes" integer NOT NULL,
	"digest" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	CONSTRAINT "mail_attachment_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "mail_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"status" text NOT NULL,
	"header_id" text NOT NULL,
	"header_references" text[] DEFAULT '{}' NOT NULL,
	"sender" text NOT NULL,
	"reply_to" text[] DEFAULT '{}' NOT NULL,
	"recipients" text[] DEFAULT '{}' NOT NULL,
	"cc" text[] DEFAULT '{}' NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"received_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"reply_to_id" uuid,
	"bounce" boolean DEFAULT false NOT NULL,
	"source" text,
	"draft_version" integer DEFAULT 1 NOT NULL,
	"thread_version" integer DEFAULT 1 NOT NULL,
	"bcc" text[] DEFAULT '{}' NOT NULL,
	"bounced" text[] DEFAULT '{}' NOT NULL,
	"incomplete" boolean DEFAULT false NOT NULL,
	"sent_copy" text,
	"sent_copy_at" timestamp (3) with time zone,
	"signature" text,
	"formatted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_person" (
	"user_id" text PRIMARY KEY NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"notify_new" boolean DEFAULT true NOT NULL,
	"notify_assigned" boolean DEFAULT true NOT NULL,
	"notify_followed" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_quarantine" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"folder" text NOT NULL,
	"validity" text NOT NULL,
	"uid" bigint NOT NULL,
	"bytes" bigint,
	"received_at" timestamp (3) with time zone,
	"sender" text,
	"subject" text,
	"reason" text NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp (3) with time zone,
	"resolved_by" text,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "mail_read" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"version" integer NOT NULL,
	"following" boolean
);
--> statement-breakpoint
CREATE TABLE "mail_search" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"words" text NOT NULL,
	"folder" text NOT NULL,
	"tag" text,
	"mailbox_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mail_thread" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"assigned_to" text,
	"priority" boolean DEFAULT false NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"follow_up" timestamp (3) with time zone,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"message_version" integer DEFAULT 1 NOT NULL,
	"last_message_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_thread_state" CHECK ("mail_thread"."state" in ('open','waiting','resolved'))
);
--> statement-breakpoint
CREATE TABLE "mail_transport" (
	"mailbox_id" uuid PRIMARY KEY NOT NULL,
	"encrypted" text NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mailbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"address" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"templates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_sync" timestamp (3) with time zone,
	"sync_state" text DEFAULT 'unconfigured' NOT NULL,
	"sync_started" timestamp (3) with time zone,
	"auto_sync" boolean DEFAULT false NOT NULL,
	"actor_id" text,
	"office_id" uuid,
	"sync_problem" text,
	"failing_since" timestamp (3) with time zone,
	"retired_at" timestamp (3) with time zone,
	CONSTRAINT "mailbox_address_unique" UNIQUE("address")
);
--> statement-breakpoint
CREATE TABLE "matter_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"acting_office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"matter_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"occurred_on" date NOT NULL,
	"party" text,
	"body" text NOT NULL,
	"refers_to" uuid,
	CONSTRAINT "matter_entry_answer" CHECK ("matter_entry"."kind"<>'answer' or "matter_entry"."refers_to" is not null)
);
--> statement-breakpoint
CREATE TABLE "matter_file" (
	"entry_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	CONSTRAINT "matter_file_entry_id_version_id_pk" PRIMARY KEY("entry_id","version_id")
);
--> statement-breakpoint
CREATE TABLE "matter_party" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"acting_office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"matter_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"may_write" boolean NOT NULL,
	"ends_on" date,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	CONSTRAINT "matter_party_revoked" CHECK (("matter_party"."revoked_at" is null)=("matter_party"."revoked_by" is null))
);
--> statement-breakpoint
CREATE TABLE "matter_subject" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"acting_office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"matter_id" uuid NOT NULL,
	"property_id" uuid,
	"person_id" uuid,
	"vendor_id" uuid,
	"parcel_id" uuid,
	"instrument_id" uuid,
	"removed_at" timestamp with time zone,
	"removed_by" text,
	CONSTRAINT "matter_subject_one" CHECK (num_nonnulls("matter_subject"."property_id","matter_subject"."person_id","matter_subject"."vendor_id","matter_subject"."parcel_id","matter_subject"."instrument_id")=1),
	CONSTRAINT "matter_subject_removed" CHECK (("matter_subject"."removed_at" is null)=("matter_subject"."removed_by" is null))
);
--> statement-breakpoint
CREATE TABLE "matter" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"acting_office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"sensitivity" text NOT NULL,
	"office_id" uuid,
	"summary" text NOT NULL,
	"outcome" text,
	"closing_note" text,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "matter_closed" CHECK (("matter"."status"='closed')=("matter"."closed_at" is not null) and num_nonnulls("matter"."closed_at","matter"."closed_by","matter"."outcome") in (0,3))
);
--> statement-breakpoint
CREATE TABLE "meeting_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"name" text NOT NULL,
	"method" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"property_id" uuid,
	"board_user" text,
	"relationship_id" uuid,
	"holder_id" text
);
--> statement-breakpoint
CREATE TABLE "meeting_conflict" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"attendance_id" uuid NOT NULL,
	"resolution_id" uuid,
	"reason" text NOT NULL,
	"recused" boolean NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_reminder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"recipient_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting_resolution" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"title" text NOT NULL,
	"decision" text NOT NULL,
	"rationale" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "meeting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"audience" text NOT NULL,
	"location" text NOT NULL,
	"remote_url" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"remind_at" timestamp with time zone,
	"agenda" text NOT NULL,
	"evidence_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"edited_by" text,
	"record_revision" integer DEFAULT 0 NOT NULL,
	"minutes" text,
	"minutes_by" text,
	"minutes_approved_by" text,
	"minutes_approved_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"terms_revision" integer DEFAULT 1 NOT NULL,
	"send_notice" boolean DEFAULT false NOT NULL,
	CONSTRAINT "meeting_window" CHECK ("meeting"."ends_at">"meeting"."starts_at" and ("meeting"."remind_at" is null or "meeting"."remind_at"<"meeting"."starts_at"))
);
--> statement-breakpoint
CREATE TABLE "office_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid,
	"year" integer,
	"title" text NOT NULL,
	"office_id" uuid,
	"due_on" date,
	"status" text DEFAULT 'open' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"matter_id" uuid,
	CONSTRAINT "office_task_scope" CHECK (num_nonnulls("office_task"."meeting_id","office_task"."year","office_task"."matter_id")=1)
);
--> statement-breakpoint
CREATE TABLE "office_task_update" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_id" uuid NOT NULL,
	"status" text NOT NULL,
	"office_id" uuid,
	"due_on" date,
	"note" text NOT NULL,
	"evidence_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "archive_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"row" integer NOT NULL,
	"category" text NOT NULL,
	"external" text NOT NULL,
	"day" date NOT NULL,
	"label" text NOT NULL,
	"details" text NOT NULL,
	"attachment_id" uuid,
	"cents" bigint,
	"lot" text,
	"person" text,
	"property_id" uuid,
	"person_id" uuid,
	"vendor_id" uuid,
	"entry_id" uuid,
	"invoice_id" uuid,
	"receipt_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution" text,
	"undone_at" timestamp with time zone,
	"group_key" text,
	"billed" boolean DEFAULT false NOT NULL,
	"open_cents" bigint,
	"payer_name" text,
	"ledger_id" uuid,
	"ledger_basis" text,
	"fee_cents" bigint,
	CONSTRAINT "archive_ledger_basis" CHECK (("archive_record"."ledger_id" is null)=("archive_record"."ledger_basis" is null)),
	CONSTRAINT "archive_fee" CHECK ("archive_record"."fee_cents">=0)
);
--> statement-breakpoint
CREATE TABLE "import_preset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"use" text NOT NULL,
	"preset" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "migration_opening" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"strategy" text NOT NULL,
	"cutover" date NOT NULL,
	"agreement" text NOT NULL,
	"controls" jsonb NOT NULL,
	CONSTRAINT "migration_opening_single" CHECK ("migration_opening"."singleton")
);
--> statement-breakpoint
CREATE TABLE "migration_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"options" jsonb NOT NULL,
	"source_id" uuid NOT NULL,
	"segment" text NOT NULL,
	"financial" boolean NOT NULL,
	"snapshot" text NOT NULL,
	"totals" jsonb NOT NULL,
	"created" jsonb,
	"undone_at" timestamp with time zone,
	"undone_by" text,
	"undo_reason" text,
	CONSTRAINT "migration_undone" CHECK (num_nonnulls("migration_run"."undone_at","migration_run"."undone_by","migration_run"."undo_reason") in (0,3))
);
--> statement-breakpoint
CREATE TABLE "migration_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"name" text NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"digest" text NOT NULL,
	"bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	CONSTRAINT "migration_source_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "source_bytes" CHECK ("migration_source"."bytes">0)
);
--> statement-breakpoint
CREATE TABLE "roster_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"preview_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"row_number" integer NOT NULL,
	"decision" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roster_preview" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_id" uuid NOT NULL,
	"layout" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"controls" jsonb,
	"snapshot" text,
	"confirmed_by" text,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "notice_choice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"notice" text NOT NULL,
	"mailbox_id" uuid,
	"app" boolean NOT NULL,
	"email" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_choice_once" UNIQUE NULLS NOT DISTINCT("user_id","notice","mailbox_id")
);
--> statement-breakpoint
CREATE TABLE "notice_default" (
	"notice" text PRIMARY KEY NOT NULL,
	"app" boolean NOT NULL,
	"email" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"verified" boolean NOT NULL,
	"next_due" date,
	"manifest" text,
	CONSTRAINT "backup_manifest" CHECK (not "backup_report"."verified" or ("backup_report"."next_due" is not null and "backup_report"."manifest" is not null and "backup_report"."manifest" ~ '^[a-f0-9]{64}$'))
);
--> statement-breakpoint
CREATE TABLE "job_health" (
	"name" text PRIMARY KEY NOT NULL,
	"succeeded_at" timestamp (3) with time zone,
	"failed_at" timestamp (3) with time zone,
	"failures" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recovery_contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"area" text NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "held_mail" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"recipients" text[] NOT NULL,
	"subject" text NOT NULL,
	"blocked" integer NOT NULL,
	"state" text DEFAULT 'held' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"sealed" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_by" text,
	CONSTRAINT "held_mail_sealed" CHECK ("held_mail"."sealed" is null or ("held_mail"."kind"='account.invitation' and "held_mail"."state"='held'))
);
--> statement-breakpoint
CREATE TABLE "mail_restriction" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"limited" boolean DEFAULT true NOT NULL,
	"addresses" text[] DEFAULT '{}' NOT NULL,
	"domains" text[] DEFAULT '{}' NOT NULL,
	"office_holders" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	CONSTRAINT "mail_restriction_singleton" CHECK ("mail_restriction"."singleton")
);
--> statement-breakpoint
CREATE TABLE "shared_address" (
	"address" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "shared_address_lower" CHECK ("shared_address"."address"=lower("shared_address"."address"))
);
--> statement-breakpoint
CREATE TABLE "parcel_assessment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"parcel_id" uuid NOT NULL,
	"roll_year" integer NOT NULL,
	"owners" text[] NOT NULL,
	"mailing_address" text,
	"class" text,
	"cents" bigint,
	CONSTRAINT "assessment_year" CHECK ("parcel_assessment"."roll_year" between 1800 and 2200)
);
--> statement-breakpoint
CREATE TABLE "entity_filing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"filed_on" date NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"service_address" text,
	"memo" text,
	"document_id" uuid,
	"run_id" uuid
);
--> statement-breakpoint
CREATE TABLE "entity_record" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"legal_name" text NOT NULL,
	"filing_number" text,
	"formed_on" date,
	"service_address" text,
	"confirmed_on" date,
	"confirmed_by" text,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "entity_record_single" CHECK ("entity_record"."singleton")
);
--> statement-breakpoint
CREATE TABLE "recorded_instrument_link" (
	"instrument_id" uuid NOT NULL,
	"refers_to_id" uuid NOT NULL,
	"run_id" uuid,
	CONSTRAINT "recorded_instrument_link_instrument_id_refers_to_id_pk" PRIMARY KEY("instrument_id","refers_to_id"),
	CONSTRAINT "instrument_link_other" CHECK ("recorded_instrument_link"."instrument_id"<>"recorded_instrument_link"."refers_to_id")
);
--> statement-breakpoint
CREATE TABLE "recorded_instrument" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"recorded_on" date NOT NULL,
	"instrument" text,
	"instrument_key" text,
	"book_page" text,
	"book_key" text,
	"grantors" text[] NOT NULL,
	"grantees" text[] NOT NULL,
	"property_id" uuid,
	"parcel_id" uuid,
	"related_id" uuid,
	"document_id" uuid,
	"revision" integer DEFAULT 1 NOT NULL,
	"run_id" uuid,
	CONSTRAINT "recorded_instrument_instrument_key_unique" UNIQUE("instrument_key")
);
--> statement-breakpoint
CREATE TABLE "ownership_name" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"property_id" uuid,
	"name" text NOT NULL,
	"other" text NOT NULL,
	"name_key" text NOT NULL,
	"same" boolean NOT NULL,
	"run_id" uuid,
	CONSTRAINT "ownership_name_once" UNIQUE NULLS NOT DISTINCT("property_id","name_key"),
	CONSTRAINT "ownership_name_alias" CHECK ("ownership_name"."same" or "ownership_name"."property_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "parcel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"number" text NOT NULL,
	"number_key" text NOT NULL,
	"property_id" uuid,
	"common" boolean DEFAULT false NOT NULL,
	"lot" text,
	"label" text,
	"run_id" uuid,
	CONSTRAINT "parcel_number_key_unique" UNIQUE("number_key"),
	CONSTRAINT "parcel_owner" CHECK ("parcel"."common"=("parcel"."property_id" is null))
);
--> statement-breakpoint
CREATE TABLE "title_decision_link" (
	"decision_id" uuid NOT NULL,
	"relationship_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"change" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"action" text NOT NULL,
	"reason" text,
	CONSTRAINT "title_decision_reason" CHECK ("title_decision"."action"<>'kept' or "title_decision"."reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "title_transfer_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"transfer_id" uuid NOT NULL,
	"basis" text NOT NULL,
	"recorded_on" date,
	"closed_on" date,
	"contract_on" date,
	"cents" bigint,
	"instrument" text,
	"book_page" text,
	"grantors" text[] NOT NULL,
	"grantees" text[] NOT NULL,
	"mailing_address" text,
	"kind" text NOT NULL,
	"chosen" boolean DEFAULT false NOT NULL,
	"new_home" boolean DEFAULT false NOT NULL,
	"memo" text,
	"deed_on" date,
	"stated" boolean DEFAULT false NOT NULL,
	CONSTRAINT "title_source_dated" CHECK (num_nonnulls("title_transfer_source"."recorded_on","title_transfer_source"."deed_on","title_transfer_source"."closed_on")>0)
);
--> statement-breakpoint
CREATE TABLE "title_transfer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"kind" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"position" integer
);
--> statement-breakpoint
CREATE TABLE "payment_attempt_part" (
	"attempt_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"cents" bigint NOT NULL,
	CONSTRAINT "payment_attempt_part_attempt_id_invoice_id_pk" PRIMARY KEY("attempt_id","invoice_id"),
	CONSTRAINT "attempt_part_amount" CHECK ("payment_attempt_part"."cents">0)
);
--> statement-breakpoint
CREATE TABLE "payment_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"payer_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"relationship_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"merchant" text NOT NULL,
	"revision" integer NOT NULL,
	"method" text NOT NULL,
	"amount" bigint NOT NULL,
	"recovery" bigint NOT NULL,
	"mandate_id" uuid,
	"due_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"return_url" text NOT NULL,
	"session" text,
	"intent" text,
	"charge" text,
	"state" text NOT NULL,
	"receipt_id" uuid,
	"disputed" boolean DEFAULT false NOT NULL,
	"revision_token" integer DEFAULT 0 NOT NULL,
	"adjustment" jsonb,
	CONSTRAINT "payment_attempt_session_unique" UNIQUE("session"),
	CONSTRAINT "payment_attempt_intent_unique" UNIQUE("intent"),
	CONSTRAINT "payment_attempt_charge_unique" UNIQUE("charge"),
	CONSTRAINT "attempt_money" CHECK ("payment_attempt"."amount">0 and "payment_attempt"."recovery">=0 and "payment_attempt"."recovery"+"payment_attempt"."amount"<=99999999)
);
--> statement-breakpoint
CREATE TABLE "collection_event" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"day" date NOT NULL,
	"charge_id" uuid,
	"revision" integer,
	CONSTRAINT "collection_event_charge_id_unique" UNIQUE("charge_id")
);
--> statement-breakpoint
CREATE TABLE "collection_rule" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" serial PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"rule" jsonb,
	"reason" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoice_charge" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"installment" integer NOT NULL,
	"cycle" integer,
	"revision" integer,
	"day" date NOT NULL,
	"cents" bigint NOT NULL,
	"note" text,
	"entry_id" uuid NOT NULL,
	"removed_on" date,
	"removed_at" timestamp with time zone,
	"removed_by" text,
	"reason" text,
	"removal_id" uuid,
	"month" text,
	"carried_from" uuid,
	CONSTRAINT "invoice_charge_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "invoice_charge_removal_id_unique" UNIQUE("removal_id"),
	CONSTRAINT "invoice_charge_cents" CHECK ("invoice_charge"."cents">0),
	CONSTRAINT "invoice_charge_carried" CHECK (num_nonnulls("invoice_charge"."cycle","invoice_charge"."revision")=(case when "invoice_charge"."carried_from" is null then 2 else 0 end) and ("invoice_charge"."carried_from" is null or "invoice_charge"."month" is not null)),
	CONSTRAINT "invoice_charge_removal" CHECK (num_nonnulls("invoice_charge"."removal_id","invoice_charge"."removed_on","invoice_charge"."removed_at","invoice_charge"."reason") in (0,4))
);
--> statement-breakpoint
CREATE TABLE "invoice_recurrence" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"frequency" text NOT NULL,
	"first" date NOT NULL,
	"next" date NOT NULL,
	"through" date NOT NULL,
	"due_days" integer NOT NULL,
	"stopped_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "mandate_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mandate_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"amount" bigint NOT NULL,
	"state" text NOT NULL,
	"sent_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_mandate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"payer_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"relationship_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"merchant" text NOT NULL,
	"revision" integer NOT NULL,
	"method" text NOT NULL,
	"terms" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"customer" text,
	"payment_method" text,
	"provider_mandate" text
);
--> statement-breakpoint
CREATE TABLE "merchant_settings" (
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer PRIMARY KEY NOT NULL,
	"merchant" text NOT NULL,
	"settings" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "processor_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant" text NOT NULL,
	"native_id" text NOT NULL,
	"digest" text NOT NULL,
	"kind" text NOT NULL,
	"resource" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempt_id" uuid,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "processor_movement" (
	"id" text PRIMARY KEY NOT NULL,
	"attempt_id" uuid NOT NULL,
	"movement" jsonb NOT NULL,
	"payout_id" uuid,
	"receipt_id" uuid,
	"entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recovery_delta" bigint,
	"receipt_recovery" bigint,
	"review" jsonb
);
--> statement-breakpoint
CREATE TABLE "stripe_payout" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant" text NOT NULL,
	"remote_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"arrival" date NOT NULL,
	"state" text NOT NULL,
	"parts" jsonb NOT NULL,
	"entry_id" uuid,
	"bank_line_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stripe_payout_remote_id_unique" UNIQUE("remote_id"),
	CONSTRAINT "stripe_payout_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "stripe_payout_bank_line_id_unique" UNIQUE("bank_line_id")
);
--> statement-breakpoint
CREATE TABLE "personal_setting" (
	"user_id" text PRIMARY KEY NOT NULL,
	"acting_as" text DEFAULT 'personal' NOT NULL,
	"office_id" uuid,
	"inbox_mailbox_id" uuid,
	"inbox_folder" text DEFAULT 'open' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_setting_office" CHECK (("personal_setting"."acting_as"='office')=("personal_setting"."office_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "person_merge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"survivor_id" uuid NOT NULL,
	"merged_id" uuid NOT NULL,
	"name" text NOT NULL,
	"reason" text NOT NULL,
	"moved" jsonb NOT NULL,
	"kept" jsonb,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"position" integer GENERATED ALWAYS AS IDENTITY (sequence name "person_merge_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"undone_at" timestamp with time zone,
	"undone_by" text,
	"undone_office_id" uuid,
	"undo_reason" text,
	CONSTRAINT "person_merge_two" CHECK ("person_merge"."survivor_id"<>"person_merge"."merged_id"),
	CONSTRAINT "person_merge_undone" CHECK (num_nonnulls("person_merge"."undone_at","person_merge"."undone_by","person_merge"."undo_reason") in (0,3))
);
--> statement-breakpoint
CREATE TABLE "title_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"effective" date NOT NULL,
	"reason" text NOT NULL,
	"followup" text NOT NULL,
	"balances" jsonb NOT NULL,
	"welcome" text NOT NULL,
	"documents" uuid[] NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "title_participant" (
	"transfer_id" uuid NOT NULL,
	"relationship_id" uuid NOT NULL,
	"role" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "protection_setting" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" text,
	CONSTRAINT "protection_setting_singleton" CHECK ("protection_setting"."singleton")
);
--> statement-breakpoint
CREATE TABLE "record_reference" (
	"record_id" text PRIMARY KEY NOT NULL,
	"reference" text NOT NULL,
	CONSTRAINT "record_reference_reference_unique" UNIQUE("reference"),
	CONSTRAINT "record_reference_form" CHECK ("record_reference"."reference" ~ '^[A-Z]{2,5}-([A-Z][2-9A-Z]{4}|[0-9]{5,})$')
);
--> statement-breakpoint
CREATE TABLE "financial_close" (
	"id" uuid PRIMARY KEY NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"digest" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_at" timestamp with time zone,
	"reopened_by" text,
	"reason" text,
	"kind" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"published_at" timestamp with time zone,
	"published_by" text,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "financial_period" CHECK ("financial_close"."kind" in ('month','year') and "financial_close"."starts_on"<="financial_close"."ends_on" and ("financial_close"."published_at" is null or "financial_close"."approved_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "reconciliation_draft" (
	"bank_id" uuid PRIMARY KEY NOT NULL,
	"statement" jsonb NOT NULL,
	"actor_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_reconciliation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"digest" text NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reopened_at" timestamp with time zone,
	"reopened_by" text,
	"reason" text,
	"bank_id" uuid NOT NULL,
	"import_id" uuid,
	"statement" jsonb NOT NULL,
	"snapshot" jsonb NOT NULL,
	"evidence_id" uuid,
	"basis" text,
	CONSTRAINT "reconciled_range" CHECK ("bank_reconciliation"."starts_on"<="bank_reconciliation"."ends_on")
);
--> statement-breakpoint
CREATE TABLE "publication" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"section" text NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"email" text NOT NULL,
	"audience" text NOT NULL,
	"fields" jsonb NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"published_at" timestamp with time zone,
	"published_by" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" text,
	"reviewer_id" text,
	"mailbox_id" uuid,
	"template" text,
	"fee" jsonb,
	"notify" text[] DEFAULT '{}' NOT NULL,
	"route_office_id" uuid,
	"route_everyone" boolean DEFAULT false NOT NULL,
	CONSTRAINT "publication_route" CHECK (num_nonnulls("publication"."reviewer_id","publication"."mailbox_id","publication"."route_office_id")+"publication"."route_everyone"::int<=1),
	CONSTRAINT "publication_window" CHECK ("publication"."ends_at" is null or "publication"."starts_at" is null or "publication"."starts_at"<"publication"."ends_at"),
	CONSTRAINT "publication_urgent" CHECK ("publication"."section"!='urgent' or "publication"."ends_at" is not null),
	CONSTRAINT "publication_review" CHECK ("publication"."published_at" is null or "publication"."reviewed_at" is not null),
	CONSTRAINT "publication_audience" CHECK ("publication"."section"='form' or "publication"."audience"='public')
);
--> statement-breakpoint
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
	"void_entry_id" uuid,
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
	"void_entry_id" uuid,
	CONSTRAINT "payable_voided" CHECK (("payable"."state"='void')=("payable"."void_entry_id" is not null)),
	CONSTRAINT "payable_kind" CHECK ("payable"."kind" in ('bill','expense','credit','reimbursement') and ("payable"."kind"='reimbursement')=("payable"."vendor_id" is null) and ("payable"."kind"='reimbursement')=("payable"."claimant_id" is not null)),
	CONSTRAINT "payable_usd" CHECK ("payable"."currency"='USD' and "payable"."cents" between 1 and 9007199254740991 and "payable"."settled" between 0 and "payable"."cents"),
	CONSTRAINT "payable_step" CHECK ((("payable"."state" in ('draft','review','returned','rejected') and "payable"."entry_id" is null and "payable"."control_id" is null and "payable"."settled"=0) or
 ("payable"."entry_id" is not null and "payable"."control_id" is not null and (("payable"."state"='approved' and "payable"."settled"=0) or
 ("payable"."state"='partial' and "payable"."settled">0 and "payable"."settled"<"payable"."cents") or ("payable"."state"='void' and "payable"."settled"<"payable"."cents") or ("payable"."state" in ('paid','applied') and "payable"."settled"="payable"."cents")))))
);
--> statement-breakpoint
CREATE TABLE "vendor_bid" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"project" text NOT NULL,
	"scope" text NOT NULL,
	"basis" text NOT NULL,
	"cents" bigint NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"received" date NOT NULL,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bid_amount" CHECK ("vendor_bid"."currency"='USD' and "vendor_bid"."cents" between 1 and 9007199254740991)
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
CREATE TABLE "vendor_contract" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bid_id" uuid NOT NULL,
	"project" text NOT NULL,
	"resolution_id" uuid,
	"rationale" text NOT NULL,
	"starts" date NOT NULL,
	"ends" date,
	"expires_reminder" date,
	"renew_opens" date,
	"renew_by" date,
	"renew_reminder" date,
	"cancel_opens" date,
	"cancel_by" date,
	"cancel_reminder" date,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_contract_bid_id_unique" UNIQUE("bid_id"),
	CONSTRAINT "vendor_contract_project_unique" UNIQUE("project"),
	CONSTRAINT "contract_dates" CHECK (
 ("vendor_contract"."ends" is null or "vendor_contract"."ends">="vendor_contract"."starts") and ("vendor_contract"."expires_reminder" is null or ("vendor_contract"."ends" is not null and "vendor_contract"."expires_reminder"<"vendor_contract"."ends"))
 and ("vendor_contract"."renew_opens" is null or ("vendor_contract"."renew_by" is not null and "vendor_contract"."renew_opens"<="vendor_contract"."renew_by")) and ("vendor_contract"."renew_reminder" is null or ("vendor_contract"."renew_by" is not null and "vendor_contract"."renew_reminder"<"vendor_contract"."renew_by"))
 and ("vendor_contract"."cancel_opens" is null or ("vendor_contract"."cancel_by" is not null and "vendor_contract"."cancel_opens"<="vendor_contract"."cancel_by")) and ("vendor_contract"."cancel_reminder" is null or ("vendor_contract"."cancel_by" is not null and "vendor_contract"."cancel_reminder"<"vendor_contract"."cancel_by")))
);
--> statement-breakpoint
CREATE TABLE "vendor_private" (
	"vendor_id" uuid PRIMARY KEY NOT NULL,
	"encrypted" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_record_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"record_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"digest" text NOT NULL,
	"bytes" integer NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "vendor_record_file_record_id_unique" UNIQUE("record_id"),
	CONSTRAINT "vendor_record_file_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "vendor_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_id" uuid NOT NULL,
	"bid_id" uuid,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"details" text NOT NULL,
	"effective" date NOT NULL,
	"expires" date,
	"remind" date,
	"replaces" uuid,
	"actor_id" text NOT NULL,
	"office_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_record_replaces_unique" UNIQUE("replaces"),
	CONSTRAINT "vendor_record_dates" CHECK (
 ("vendor_record"."expires" is null or "vendor_record"."expires">="vendor_record"."effective") and ("vendor_record"."remind" is null or ("vendor_record"."expires" is not null and "vendor_record"."remind"<"vendor_record"."expires")) and ("vendor_record"."kind"<>'service' or "vendor_record"."expires" is null))
);
--> statement-breakpoint
CREATE TABLE "vendor_reminder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_id" uuid,
	"record_id" uuid,
	"kind" text NOT NULL,
	"recipient_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_due_item" CHECK (num_nonnulls("vendor_reminder"."contract_id","vendor_reminder"."record_id")=1)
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
CREATE TABLE "vote_ballot_issue" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"method" text DEFAULT 'outside' NOT NULL,
	"channel" text NOT NULL,
	"proxy_id" uuid,
	"replaces_id" uuid,
	"returned_on" date,
	"returned_by" text,
	"voided_at" timestamp with time zone,
	"voided_by" text,
	"void_reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vote_issue_outside" CHECK ("vote_ballot_issue"."method"='outside'),
	CONSTRAINT "vote_issue_channel" CHECK ("vote_ballot_issue"."channel" in ('online','paper','in person')),
	CONSTRAINT "vote_issue_returned" CHECK (num_nonnulls("vote_ballot_issue"."returned_on","vote_ballot_issue"."returned_by") in (0,2)),
	CONSTRAINT "vote_issue_void" CHECK (num_nonnulls("vote_ballot_issue"."voided_at","vote_ballot_issue"."voided_by","vote_ballot_issue"."void_reason") in (0,3) and ("vote_ballot_issue"."void_reason" is null or "vote_ballot_issue"."void_reason" in ('identity checked','ownership record checked','authority confirmed','authority disputed','not entitled under the adopted rule','standing confirmed','signed paper on file','withdrawn in writing','lost or not delivered','spoiled and handed back unread','not used before online voting closed','authority changed','marked by mistake'))
 and ("vote_ballot_issue"."voided_at" is null or "vote_ballot_issue"."returned_on" is null or "vote_ballot_issue"."void_reason"='marked by mistake'))
);
--> statement-breakpoint
CREATE TABLE "vote_proxy" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"delegate_id" uuid,
	"accepted_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"verified_by" text,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"grantor_id" uuid NOT NULL,
	"holder_name" text,
	"received_at" timestamp with time zone,
	"evidence_id" uuid,
	CONSTRAINT "proxy_holder" CHECK (num_nonnulls("vote_proxy"."delegate_id","vote_proxy"."holder_name")>0 and ("vote_proxy"."holder_name" is null)=("vote_proxy"."received_at" is null))
);
--> statement-breakpoint
CREATE TABLE "recorded_vote" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"choices" integer[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_tie_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"tied" text[] NOT NULL,
	"chosen" text[] NOT NULL,
	"decided_by" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_certificate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"method" text DEFAULT 'outside' NOT NULL,
	"corrects_id" uuid,
	"totals" integer[] NOT NULL,
	"issued" integer NOT NULL,
	"returned" integer NOT NULL,
	"spoiled" integer NOT NULL,
	"abstained" integer NOT NULL,
	"tellers" jsonb NOT NULL,
	"procedure" text NOT NULL,
	"counted_at" timestamp with time zone NOT NULL,
	"evidence_id" uuid NOT NULL,
	"note" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"rejected_at" timestamp with time zone,
	"rejected_by" text,
	"rejection" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vote_certificate_outside" CHECK ("vote_certificate"."method"='outside'),
	CONSTRAINT "vote_certificate_sums" CHECK (0<=all("vote_certificate"."totals") and least("vote_certificate"."spoiled","vote_certificate"."abstained")>=0 and "vote_certificate"."issued">="vote_certificate"."returned" and "vote_certificate"."returned">="vote_certificate"."spoiled"+"vote_certificate"."abstained"),
	CONSTRAINT "vote_certificate_two_people" CHECK (num_nonnulls("vote_certificate"."confirmed_at","vote_certificate"."confirmed_by") in (0,2) and "vote_certificate"."confirmed_by" is distinct from "vote_certificate"."created_by"),
	CONSTRAINT "vote_certificate_rejected" CHECK (num_nonnulls("vote_certificate"."rejected_at","vote_certificate"."rejected_by","vote_certificate"."rejection") in (0,3) and num_nonnulls("vote_certificate"."confirmed_at","vote_certificate"."rejected_at")<2)
);
--> statement-breakpoint
CREATE TABLE "vote_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"seat_id" uuid,
	"action" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text,
	CONSTRAINT "vote_history_reason" CHECK ("vote_history"."reason" in ('identity checked','ownership record checked','authority confirmed','authority disputed','not entitled under the adopted rule','standing confirmed','signed paper on file','withdrawn in writing','lost or not delivered','spoiled and handed back unread','not used before online voting closed','authority changed','marked by mistake'))
);
--> statement-breakpoint
CREATE TABLE "vote_tally" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"result" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"certificate_id" uuid
);
--> statement-breakpoint
CREATE TABLE "vote_contest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"meeting_revision" integer NOT NULL,
	"family_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"binding" boolean NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"rules" jsonb NOT NULL,
	"question" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" text,
	"locked_at" timestamp with time zone,
	"certified_at" timestamp with time zone,
	"certified_by" text,
	"certification" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"method" text DEFAULT 'recorded' NOT NULL,
	CONSTRAINT "vote_method" CHECK ("vote_contest"."method" in ('recorded','outside'))
);
--> statement-breakpoint
CREATE TABLE "voting_authority" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"name" text NOT NULL,
	"relationship_id" uuid,
	"person_id" uuid,
	"user_id" text,
	"role" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_checkin" (
	"seat_id" uuid PRIMARY KEY NOT NULL,
	"authority_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voting_delegate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vote_participation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seat_id" uuid NOT NULL,
	"authority_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"voided_by" text,
	"void_reason" text,
	"method" text DEFAULT 'recorded' NOT NULL,
	CONSTRAINT "vote_participation_recorded" CHECK ("vote_participation"."method"='recorded'),
	CONSTRAINT "vote_entry_void" CHECK (num_nonnulls("vote_participation"."voided_at","vote_participation"."voided_by","vote_participation"."void_reason") in (0,3) and ("vote_participation"."voided_at" is null or "vote_participation"."channel"<>'online'))
);
--> statement-breakpoint
CREATE TABLE "voting_seat" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contest_id" uuid NOT NULL,
	"property_id" uuid,
	"board_user" text,
	"label" text NOT NULL,
	"state" text NOT NULL,
	"designated" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"method" text DEFAULT 'recorded' NOT NULL,
	"votes" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "seat_votes" CHECK ("voting_seat"."votes">0),
	CONSTRAINT "seat_subject" CHECK (num_nonnulls("voting_seat"."property_id","voting_seat"."board_user")=1)
);
--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grant" ADD CONSTRAINT "access_grant_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "association" ADD CONSTRAINT "association_administrator_id_user_id_fk" FOREIGN KEY ("administrator_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_balance" ADD CONSTRAINT "bank_balance_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed" ADD CONSTRAINT "bank_feed_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed" ADD CONSTRAINT "bank_feed_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_match" ADD CONSTRAINT "bank_match_line_id_journal_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."journal_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_rule" ADD CONSTRAINT "bank_rule_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_candidate_id_bank_transaction_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_revision" ADD CONSTRAINT "budget_revision_copied_from_budget_revision_id_fk" FOREIGN KEY ("copied_from") REFERENCES "public"."budget_revision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearance_event" ADD CONSTRAINT "clearance_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearance_event" ADD CONSTRAINT "clearance_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearance_event" ADD CONSTRAINT "clearance_event_line_id_journal_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."journal_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_grant_id_access_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation" ADD CONSTRAINT "delegation_term_id_office_term_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."office_term"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_access" ADD CONSTRAINT "document_access_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_access" ADD CONSTRAINT "document_access_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_folder" ADD CONSTRAINT "document_folder_parent_id_document_folder_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."document_folder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_folder" ADD CONSTRAINT "document_folder_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_version_id_document_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_recipient_id_user_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_audience_office_id_office_id_fk" FOREIGN KEY ("audience_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_approved_office_id_office_id_fk" FOREIGN KEY ("approved_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_published_office_id_office_id_fk" FOREIGN KEY ("published_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_withdrawn_by_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_release" ADD CONSTRAINT "document_release_withdrawn_office_id_office_id_fk" FOREIGN KEY ("withdrawn_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_version" ADD CONSTRAINT "document_version_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_folder_id_document_folder_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."document_folder"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed_exception" ADD CONSTRAINT "bank_feed_exception_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_feed_exception" ADD CONSTRAINT "bank_feed_exception_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_period_id_fiscal_period_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."fiscal_period"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_evidence_version_id_document_version_id_fk" FOREIGN KEY ("evidence_version_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_reversal_of_journal_entry_id_fk" FOREIGN KEY ("reversal_of") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_recurring_from_journal_entry_id_fk" FOREIGN KEY ("recurring_from") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entry" ADD CONSTRAINT "journal_entry_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_line" ADD CONSTRAINT "journal_line_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_replaces_id_office_term_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."office_term"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_term" ADD CONSTRAINT "office_term_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_mapping" ADD CONSTRAINT "posting_mapping_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posting_mapping" ADD CONSTRAINT "posting_mapping_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_fee" ADD CONSTRAINT "processor_fee_line_id_journal_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."journal_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_fee" ADD CONSTRAINT "processor_fee_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_office" ADD CONSTRAINT "session_office_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_office" ADD CONSTRAINT "session_office_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import" ADD CONSTRAINT "statement_import_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import" ADD CONSTRAINT "statement_import_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_import" ADD CONSTRAINT "statement_import_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_row" ADD CONSTRAINT "statement_row_import_id_statement_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."statement_import"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statement_row" ADD CONSTRAINT "statement_row_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_inbox" ADD CONSTRAINT "stripe_inbox_binding_id_stripe_binding_id_fk" FOREIGN KEY ("binding_id") REFERENCES "public"."stripe_binding"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_operation" ADD CONSTRAINT "stripe_operation_binding_id_stripe_binding_id_fk" FOREIGN KEY ("binding_id") REFERENCES "public"."stripe_binding"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_operation" ADD CONSTRAINT "stripe_operation_source_binding_id_stripe_binding_id_fk" FOREIGN KEY ("source_binding_id") REFERENCES "public"."stripe_binding"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_projection" ADD CONSTRAINT "stripe_projection_binding_id_stripe_binding_id_fk" FOREIGN KEY ("binding_id") REFERENCES "public"."stripe_binding"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_choice" ADD CONSTRAINT "contact_choice_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_choice" ADD CONSTRAINT "contact_choice_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_correction" ADD CONSTRAINT "contact_correction_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_correction" ADD CONSTRAINT "contact_correction_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_correction" ADD CONSTRAINT "contact_correction_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_issue" ADD CONSTRAINT "contact_issue_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_issue" ADD CONSTRAINT "contact_issue_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_issue" ADD CONSTRAINT "contact_issue_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_contact" ADD CONSTRAINT "delivery_contact_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_contact" ADD CONSTRAINT "delivery_contact_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_contact" ADD CONSTRAINT "delivery_contact_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_invitation" ADD CONSTRAINT "home_invitation_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_invitation" ADD CONSTRAINT "home_invitation_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_invitation" ADD CONSTRAINT "home_invitation_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_invitation" ADD CONSTRAINT "home_invitation_grant_id_access_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_invitation" ADD CONSTRAINT "home_invitation_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_invitation" ADD CONSTRAINT "home_invitation_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person" ADD CONSTRAINT "person_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_record" ADD CONSTRAINT "property_record_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_record" ADD CONSTRAINT "property_record_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_record" ADD CONSTRAINT "property_record_document_version_id_document_version_id_fk" FOREIGN KEY ("document_version_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_record" ADD CONSTRAINT "property_record_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_relationship" ADD CONSTRAINT "property_relationship_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_relationship" ADD CONSTRAINT "property_relationship_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_relationship" ADD CONSTRAINT "property_relationship_represents_id_person_id_fk" FOREIGN KEY ("represents_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_relationship" ADD CONSTRAINT "property_relationship_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_address_change" ADD CONSTRAINT "account_address_change_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_address_change" ADD CONSTRAINT "account_address_change_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_target_id_user_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_custodian_id_user_id_fk" FOREIGN KEY ("custodian_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_grant_id_access_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_recovery" ADD CONSTRAINT "account_recovery_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "billing_cycle_item" ADD CONSTRAINT "billing_cycle_item_cycle_id_billing_cycle_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."billing_cycle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_item" ADD CONSTRAINT "billing_cycle_item_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_item" ADD CONSTRAINT "billing_cycle_item_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_policy" ADD CONSTRAINT "billing_cycle_policy_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle_policy" ADD CONSTRAINT "billing_cycle_policy_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_revision_billing_cycle_policy_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."billing_cycle_policy"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_cycle" ADD CONSTRAINT "billing_cycle_mailed_by_user_id_fk" FOREIGN KEY ("mailed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_batch" ADD CONSTRAINT "deposit_batch_reversal_id_journal_entry_id_fk" FOREIGN KEY ("reversal_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "billing_receipt" ADD CONSTRAINT "billing_receipt_freed_from_billing_receipt_id_fk" FOREIGN KEY ("freed_from") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing_rule" ADD CONSTRAINT "mailing_rule_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing_rule" ADD CONSTRAINT "mailing_rule_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_revision_mailing_rule_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."mailing_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_text_by_user_id_fk" FOREIGN KEY ("text_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_notice_id_announcement_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."announcement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailing" ADD CONSTRAINT "mailing_mailed_by_user_id_fk" FOREIGN KEY ("mailed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_opt_out" ADD CONSTRAINT "news_opt_out_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_opt_out" ADD CONSTRAINT "news_opt_out_delivery_id_notice_delivery_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."notice_delivery"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD CONSTRAINT "notice_delivery_notice_id_announcement_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."announcement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD CONSTRAINT "notice_delivery_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD CONSTRAINT "notice_delivery_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD CONSTRAINT "notice_delivery_mailed_by_user_id_fk" FOREIGN KEY ("mailed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_delivery" ADD CONSTRAINT "notice_delivery_retry_by_user_id_fk" FOREIGN KEY ("retry_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_withdrawn_by_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcement" ADD CONSTRAINT "announcement_rule_revision_mailing_rule_revision_fk" FOREIGN KEY ("rule_revision") REFERENCES "public"."mailing_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_payable_id_payable_id_fk" FOREIGN KEY ("payable_id") REFERENCES "public"."payable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_resolution_id_meeting_resolution_id_fk" FOREIGN KEY ("resolution_id") REFERENCES "public"."meeting_resolution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_withdrawn_by_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_hold" ADD CONSTRAINT "custody_hold_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_hold" ADD CONSTRAINT "custody_hold_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_hold" ADD CONSTRAINT "custody_hold_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_package" ADD CONSTRAINT "custody_package_disposed_by_user_id_fk" FOREIGN KEY ("disposed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_policy" ADD CONSTRAINT "custody_policy_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custody_policy" ADD CONSTRAINT "custody_policy_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_evidence_id_submission_file_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."submission_file"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_check" ADD CONSTRAINT "closing_check_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_alert" ADD CONSTRAINT "form_alert_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_alert" ADD CONSTRAINT "form_alert_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_event" ADD CONSTRAINT "form_event_route_office_id_office_id_fk" FOREIGN KEY ("route_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_notice" ADD CONSTRAINT "form_notice_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_quarantine" ADD CONSTRAINT "form_quarantine_revision_id_publication_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."publication"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_quarantine_file" ADD CONSTRAINT "form_quarantine_file_quarantine_id_form_quarantine_id_fk" FOREIGN KEY ("quarantine_id") REFERENCES "public"."form_quarantine"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_submission_id_closing_check_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."closing_check"("submission_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closing_statement" ADD CONSTRAINT "closing_statement_released_office_id_office_id_fk" FOREIGN KEY ("released_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_file" ADD CONSTRAINT "submission_file_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_invoice" ADD CONSTRAINT "submission_invoice_submission_id_form_submission_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."form_submission"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_invoice" ADD CONSTRAINT "submission_invoice_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_revision_id_publication_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."publication"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_origin_office_id_office_id_fk" FOREIGN KEY ("origin_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_route_office_id_office_id_fk" FOREIGN KEY ("route_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_submission" ADD CONSTRAINT "form_submission_handler_id_user_id_fk" FOREIGN KEY ("handler_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attempt" ADD CONSTRAINT "mail_attempt_message_id_mail_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_message"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attempt" ADD CONSTRAINT "mail_attempt_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attempt" ADD CONSTRAINT "mail_attempt_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_cursor" ADD CONSTRAINT "mail_cursor_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_event" ADD CONSTRAINT "mail_event_person_id_user_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attachment" ADD CONSTRAINT "mail_attachment_message_id_mail_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_message"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_message" ADD CONSTRAINT "mail_message_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_note" ADD CONSTRAINT "mail_note_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_note" ADD CONSTRAINT "mail_note_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_note" ADD CONSTRAINT "mail_note_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_person" ADD CONSTRAINT "mail_person_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_quarantine" ADD CONSTRAINT "mail_quarantine_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_quarantine" ADD CONSTRAINT "mail_quarantine_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_read" ADD CONSTRAINT "mail_read_thread_id_mail_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."mail_thread"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_read" ADD CONSTRAINT "mail_read_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_search" ADD CONSTRAINT "mail_search_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_search" ADD CONSTRAINT "mail_search_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_thread" ADD CONSTRAINT "mail_thread_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_thread" ADD CONSTRAINT "mail_thread_assigned_to_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_transport" ADD CONSTRAINT "mail_transport_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailbox" ADD CONSTRAINT "mailbox_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mailbox" ADD CONSTRAINT "mailbox_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_entry" ADD CONSTRAINT "matter_entry_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_entry" ADD CONSTRAINT "matter_entry_acting_office_id_office_id_fk" FOREIGN KEY ("acting_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_entry" ADD CONSTRAINT "matter_entry_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_entry" ADD CONSTRAINT "matter_entry_refers_to_matter_entry_id_fk" FOREIGN KEY ("refers_to") REFERENCES "public"."matter_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_file" ADD CONSTRAINT "matter_file_entry_id_matter_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."matter_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_file" ADD CONSTRAINT "matter_file_version_id_document_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_party" ADD CONSTRAINT "matter_party_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_party" ADD CONSTRAINT "matter_party_acting_office_id_office_id_fk" FOREIGN KEY ("acting_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_party" ADD CONSTRAINT "matter_party_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_party" ADD CONSTRAINT "matter_party_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_party" ADD CONSTRAINT "matter_party_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_acting_office_id_office_id_fk" FOREIGN KEY ("acting_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_parcel_id_parcel_id_fk" FOREIGN KEY ("parcel_id") REFERENCES "public"."parcel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_instrument_id_recorded_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."recorded_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter_subject" ADD CONSTRAINT "matter_subject_removed_by_user_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter" ADD CONSTRAINT "matter_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter" ADD CONSTRAINT "matter_acting_office_id_office_id_fk" FOREIGN KEY ("acting_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter" ADD CONSTRAINT "matter_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matter" ADD CONSTRAINT "matter_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_board_user_user_id_fk" FOREIGN KEY ("board_user") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_holder_id_user_id_fk" FOREIGN KEY ("holder_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_attendance" ADD CONSTRAINT "meeting_attendance_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_conflict" ADD CONSTRAINT "meeting_conflict_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_conflict" ADD CONSTRAINT "meeting_conflict_attendance_id_meeting_attendance_id_fk" FOREIGN KEY ("attendance_id") REFERENCES "public"."meeting_attendance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_conflict" ADD CONSTRAINT "meeting_conflict_resolution_id_meeting_resolution_id_fk" FOREIGN KEY ("resolution_id") REFERENCES "public"."meeting_resolution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_conflict" ADD CONSTRAINT "meeting_conflict_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_reminder" ADD CONSTRAINT "meeting_reminder_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_reminder" ADD CONSTRAINT "meeting_reminder_recipient_id_user_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_resolution" ADD CONSTRAINT "meeting_resolution_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_resolution" ADD CONSTRAINT "meeting_resolution_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_edited_by_user_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_minutes_by_user_id_fk" FOREIGN KEY ("minutes_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_minutes_approved_by_user_id_fk" FOREIGN KEY ("minutes_approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task" ADD CONSTRAINT "office_task_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task" ADD CONSTRAINT "office_task_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task" ADD CONSTRAINT "office_task_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task" ADD CONSTRAINT "office_task_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task_update" ADD CONSTRAINT "office_task_update_task_id_office_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."office_task"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task_update" ADD CONSTRAINT "office_task_update_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task_update" ADD CONSTRAINT "office_task_update_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task_update" ADD CONSTRAINT "office_task_update_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_attachment_id_migration_source_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_ledger_id_archive_record_id_fk" FOREIGN KEY ("ledger_id") REFERENCES "public"."archive_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_record" ADD CONSTRAINT "archive_record_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_preset" ADD CONSTRAINT "import_preset_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_preset" ADD CONSTRAINT "import_preset_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_opening" ADD CONSTRAINT "migration_opening_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_opening" ADD CONSTRAINT "migration_opening_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_source_id_migration_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_run" ADD CONSTRAINT "migration_run_undone_by_user_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_source" ADD CONSTRAINT "migration_source_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_source" ADD CONSTRAINT "migration_source_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_decision" ADD CONSTRAINT "roster_decision_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_decision" ADD CONSTRAINT "roster_decision_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_decision" ADD CONSTRAINT "roster_decision_preview_id_roster_preview_id_fk" FOREIGN KEY ("preview_id") REFERENCES "public"."roster_preview"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_source_id_migration_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roster_preview" ADD CONSTRAINT "roster_preview_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_choice" ADD CONSTRAINT "notice_choice_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_choice" ADD CONSTRAINT "notice_choice_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_default" ADD CONSTRAINT "notice_default_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_report" ADD CONSTRAINT "backup_report_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_contact" ADD CONSTRAINT "recovery_contact_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recovery_contact" ADD CONSTRAINT "recovery_contact_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "held_mail" ADD CONSTRAINT "held_mail_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_restriction" ADD CONSTRAINT "mail_restriction_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_restriction" ADD CONSTRAINT "mail_restriction_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_address" ADD CONSTRAINT "shared_address_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_assessment" ADD CONSTRAINT "parcel_assessment_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_assessment" ADD CONSTRAINT "parcel_assessment_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_assessment" ADD CONSTRAINT "parcel_assessment_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_assessment" ADD CONSTRAINT "parcel_assessment_source_id_migration_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel_assessment" ADD CONSTRAINT "parcel_assessment_parcel_id_parcel_id_fk" FOREIGN KEY ("parcel_id") REFERENCES "public"."parcel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_filing" ADD CONSTRAINT "entity_filing_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_filing" ADD CONSTRAINT "entity_filing_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_filing" ADD CONSTRAINT "entity_filing_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_filing" ADD CONSTRAINT "entity_filing_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_record" ADD CONSTRAINT "entity_record_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_record" ADD CONSTRAINT "entity_record_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entity_record" ADD CONSTRAINT "entity_record_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument_link" ADD CONSTRAINT "recorded_instrument_link_instrument_id_recorded_instrument_id_fk" FOREIGN KEY ("instrument_id") REFERENCES "public"."recorded_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument_link" ADD CONSTRAINT "recorded_instrument_link_refers_to_id_recorded_instrument_id_fk" FOREIGN KEY ("refers_to_id") REFERENCES "public"."recorded_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument_link" ADD CONSTRAINT "recorded_instrument_link_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_parcel_id_parcel_id_fk" FOREIGN KEY ("parcel_id") REFERENCES "public"."parcel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_related_id_recorded_instrument_id_fk" FOREIGN KEY ("related_id") REFERENCES "public"."recorded_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_name" ADD CONSTRAINT "ownership_name_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel" ADD CONSTRAINT "parcel_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel" ADD CONSTRAINT "parcel_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel" ADD CONSTRAINT "parcel_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcel" ADD CONSTRAINT "parcel_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision_link" ADD CONSTRAINT "title_decision_link_decision_id_title_decision_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."title_decision"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision_link" ADD CONSTRAINT "title_decision_link_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision_link" ADD CONSTRAINT "title_decision_link_transfer_id_title_transfer_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."title_transfer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision" ADD CONSTRAINT "title_decision_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision" ADD CONSTRAINT "title_decision_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision" ADD CONSTRAINT "title_decision_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision" ADD CONSTRAINT "title_decision_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_decision" ADD CONSTRAINT "title_decision_transfer_id_title_transfer_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."title_transfer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD CONSTRAINT "title_transfer_source_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD CONSTRAINT "title_transfer_source_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD CONSTRAINT "title_transfer_source_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD CONSTRAINT "title_transfer_source_source_id_migration_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."migration_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer_source" ADD CONSTRAINT "title_transfer_source_transfer_id_title_transfer_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."title_transfer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer" ADD CONSTRAINT "title_transfer_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer" ADD CONSTRAINT "title_transfer_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer" ADD CONSTRAINT "title_transfer_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_transfer" ADD CONSTRAINT "title_transfer_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt_part" ADD CONSTRAINT "payment_attempt_part_attempt_id_payment_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt_part" ADD CONSTRAINT "payment_attempt_part_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_revision_merchant_settings_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."merchant_settings"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_mandate_id_payment_mandate_id_fk" FOREIGN KEY ("mandate_id") REFERENCES "public"."payment_mandate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_charge_id_invoice_id_fk" FOREIGN KEY ("charge_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_event" ADD CONSTRAINT "collection_event_revision_collection_rule_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."collection_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_rule" ADD CONSTRAINT "collection_rule_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_rule" ADD CONSTRAINT "collection_rule_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_revision_collection_rule_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."collection_rule"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_carried_from_invoice_id_fk" FOREIGN KEY ("carried_from") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_removed_by_user_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_charge" ADD CONSTRAINT "invoice_charge_removal_id_journal_entry_id_fk" FOREIGN KEY ("removal_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_recurrence" ADD CONSTRAINT "invoice_recurrence_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_recurrence" ADD CONSTRAINT "invoice_recurrence_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_recurrence" ADD CONSTRAINT "invoice_recurrence_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mandate_notice" ADD CONSTRAINT "mandate_notice_mandate_id_payment_mandate_id_fk" FOREIGN KEY ("mandate_id") REFERENCES "public"."payment_mandate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_payer_id_person_id_fk" FOREIGN KEY ("payer_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_invoice_id_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoice"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_mandate" ADD CONSTRAINT "payment_mandate_revision_merchant_settings_revision_fk" FOREIGN KEY ("revision") REFERENCES "public"."merchant_settings"("revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_settings" ADD CONSTRAINT "merchant_settings_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_settings" ADD CONSTRAINT "merchant_settings_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_event" ADD CONSTRAINT "processor_event_attempt_id_payment_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_attempt_id_payment_attempt_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_payout_id_stripe_payout_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."stripe_payout"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_receipt_id_billing_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."billing_receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processor_movement" ADD CONSTRAINT "processor_movement_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_payout" ADD CONSTRAINT "stripe_payout_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stripe_payout" ADD CONSTRAINT "stripe_payout_bank_line_id_bank_transaction_id_fk" FOREIGN KEY ("bank_line_id") REFERENCES "public"."bank_transaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_setting" ADD CONSTRAINT "personal_setting_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_setting" ADD CONSTRAINT "personal_setting_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_setting" ADD CONSTRAINT "personal_setting_inbox_mailbox_id_mailbox_id_fk" FOREIGN KEY ("inbox_mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_survivor_id_person_id_fk" FOREIGN KEY ("survivor_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_undone_by_user_id_fk" FOREIGN KEY ("undone_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_merge" ADD CONSTRAINT "person_merge_undone_office_id_office_id_fk" FOREIGN KEY ("undone_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_change" ADD CONSTRAINT "title_change_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_change" ADD CONSTRAINT "title_change_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_change" ADD CONSTRAINT "title_change_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_participant" ADD CONSTRAINT "title_participant_transfer_id_title_change_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."title_change"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_participant" ADD CONSTRAINT "title_participant_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "protection_setting" ADD CONSTRAINT "protection_setting_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_reopened_by_user_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_close" ADD CONSTRAINT "financial_close_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_draft" ADD CONSTRAINT "reconciliation_draft_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_draft" ADD CONSTRAINT "reconciliation_draft_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_reopened_by_user_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_bank_id_bank_account_id_fk" FOREIGN KEY ("bank_id") REFERENCES "public"."bank_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_import_id_statement_import_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."statement_import"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_reconciliation" ADD CONSTRAINT "bank_reconciliation_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_reviewer_id_user_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_route_office_id_office_id_fk" FOREIGN KEY ("route_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_withdrawn_by_user_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_image" ADD CONSTRAINT "site_image_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_revision" ADD CONSTRAINT "site_revision_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_revision" ADD CONSTRAINT "site_revision_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "payable_payment" ADD CONSTRAINT "payable_payment_void_entry_id_journal_entry_id_fk" FOREIGN KEY ("void_entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_claimant_id_user_id_fk" FOREIGN KEY ("claimant_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_fund_id_fund_id_fk" FOREIGN KEY ("fund_id") REFERENCES "public"."fund"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_account_id_ledger_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_control_id_ledger_account_id_fk" FOREIGN KEY ("control_id") REFERENCES "public"."ledger_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_entry_id_journal_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_void_entry_id_journal_entry_id_fk" FOREIGN KEY ("void_entry_id") REFERENCES "public"."journal_entry"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payable" ADD CONSTRAINT "payable_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bid" ADD CONSTRAINT "vendor_bid_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bid" ADD CONSTRAINT "vendor_bid_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bid" ADD CONSTRAINT "vendor_bid_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_conflict" ADD CONSTRAINT "vendor_conflict_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_bid_id_vendor_bid_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."vendor_bid"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_resolution_id_meeting_resolution_id_fk" FOREIGN KEY ("resolution_id") REFERENCES "public"."meeting_resolution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_contract" ADD CONSTRAINT "vendor_contract_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_private" ADD CONSTRAINT "vendor_private_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record_file" ADD CONSTRAINT "vendor_record_file_record_id_vendor_record_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."vendor_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_vendor_id_vendor_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendor"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_bid_id_vendor_bid_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."vendor_bid"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_replaces_vendor_record_id_fk" FOREIGN KEY ("replaces") REFERENCES "public"."vendor_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_record" ADD CONSTRAINT "vendor_record_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reminder" ADD CONSTRAINT "vendor_reminder_contract_id_vendor_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."vendor_contract"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reminder" ADD CONSTRAINT "vendor_reminder_record_id_vendor_record_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."vendor_record"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_reminder" ADD CONSTRAINT "vendor_reminder_recipient_id_user_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor" ADD CONSTRAINT "vendor_responsible_office_id_office_id_fk" FOREIGN KEY ("responsible_office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_proxy_id_vote_proxy_id_fk" FOREIGN KEY ("proxy_id") REFERENCES "public"."vote_proxy"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_replaces_id_vote_ballot_issue_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."vote_ballot_issue"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_returned_by_user_id_fk" FOREIGN KEY ("returned_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_voided_by_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_ballot_issue" ADD CONSTRAINT "vote_ballot_issue_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_grantor_id_voting_authority_id_fk" FOREIGN KEY ("grantor_id") REFERENCES "public"."voting_authority"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_delegate_id_voting_delegate_id_fk" FOREIGN KEY ("delegate_id") REFERENCES "public"."voting_delegate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_verified_by_user_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_proxy" ADD CONSTRAINT "vote_proxy_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_vote" ADD CONSTRAINT "recorded_vote_participation_id_vote_participation_id_fk" FOREIGN KEY ("participation_id") REFERENCES "public"."vote_participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tie_decision" ADD CONSTRAINT "vote_tie_decision_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tie_decision" ADD CONSTRAINT "vote_tie_decision_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_corrects_id_vote_certificate_id_fk" FOREIGN KEY ("corrects_id") REFERENCES "public"."vote_certificate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_evidence_id_document_version_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."document_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_rejected_by_user_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_certificate" ADD CONSTRAINT "vote_certificate_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_history" ADD CONSTRAINT "vote_history_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_history" ADD CONSTRAINT "vote_history_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_history" ADD CONSTRAINT "vote_history_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tally" ADD CONSTRAINT "vote_tally_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tally" ADD CONSTRAINT "vote_tally_certificate_id_vote_certificate_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."vote_certificate"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_tally" ADD CONSTRAINT "vote_tally_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_certified_by_user_id_fk" FOREIGN KEY ("certified_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_contest" ADD CONSTRAINT "vote_contest_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_relationship_id_property_relationship_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."property_relationship"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_authority" ADD CONSTRAINT "voting_authority_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_checkin" ADD CONSTRAINT "vote_checkin_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_checkin" ADD CONSTRAINT "vote_checkin_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_delegate" ADD CONSTRAINT "voting_delegate_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_delegate" ADD CONSTRAINT "voting_delegate_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_participation_seat_id_voting_seat_id_fk" FOREIGN KEY ("seat_id") REFERENCES "public"."voting_seat"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_participation_voided_by_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_participation" ADD CONSTRAINT "vote_participation_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_contest_id_vote_contest_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."vote_contest"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_board_user_user_id_fk" FOREIGN KEY ("board_user") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voting_seat" ADD CONSTRAINT "voting_seat_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "grant_user_action_idx" ON "access_grant" USING btree ("user_id","action");--> statement-breakpoint
CREATE INDEX "grant_office_action_idx" ON "access_grant" USING btree ("office_id","action");--> statement-breakpoint
CREATE INDEX "grant_property_idx" ON "access_grant" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "grant_mailbox_idx" ON "access_grant" USING btree ("mailbox_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_provider_identity_idx" ON "account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "account_user_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "audit_event_time_idx" ON "audit_event" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_event_actor_idx" ON "audit_event" USING btree ("actor_type","actor_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_event_subject_idx" ON "audit_event" USING btree ("subject_type","subject_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_event_action_idx" ON "audit_event" USING btree ("action","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "authorization_assignment_exact_idx" ON "authorization_assignment" USING btree ("scope_kind","scope_id","user_id","role_id");--> statement-breakpoint
CREATE INDEX "authorization_assignment_scope_created_idx" ON "authorization_assignment" USING btree ("scope_kind","scope_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_balance_reported" ON "bank_balance" USING btree ("bank_id","reported_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_match_line" ON "bank_match" USING btree ("line_id") WHERE "bank_match"."released_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_match_transaction" ON "bank_match" USING btree ("transaction_id","position") WHERE "bank_match"."released_at" is null;--> statement-breakpoint
CREATE INDEX "bank_match_history" ON "bank_match" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "bank_rule_bank" ON "bank_rule" USING btree ("bank_id");--> statement-breakpoint
CREATE INDEX "bank_rule_account" ON "bank_rule" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "bank_rule_fund" ON "bank_rule" USING btree ("fund_id");--> statement-breakpoint
CREATE INDEX "bank_transaction_date" ON "bank_transaction" USING btree ("bank_id","occurred_on");--> statement-breakpoint
CREATE INDEX "bank_transaction_id" ON "bank_transaction" USING btree ("bank_id","external_id");--> statement-breakpoint
CREATE INDEX "bank_candidate" ON "bank_transaction" USING btree ("candidate_id");--> statement-breakpoint
CREATE UNIQUE INDEX "budget_revision_number" ON "budget_revision" USING btree ("year_end","fund_id","account_id","revision");--> statement-breakpoint
CREATE INDEX "budget_fund_account" ON "budget_revision" USING btree ("fund_id","account_id");--> statement-breakpoint
CREATE INDEX "budget_account" ON "budget_revision" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "clearance_revision" ON "clearance_event" USING btree ("line_id","revision");--> statement-breakpoint
CREATE INDEX "delegate_user_idx" ON "delegation" USING btree ("user_id","grant_id");--> statement-breakpoint
CREATE INDEX "delegate_term_idx" ON "delegation" USING btree ("term_id");--> statement-breakpoint
CREATE INDEX "delegate_grant_idx" ON "delegation" USING btree ("grant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_access_user_idx" ON "document_access" USING btree ("user_id","document_id");--> statement-breakpoint
CREATE INDEX "document_access_document_idx" ON "document_access" USING btree ("document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_folder_address" ON "document_folder" USING btree (coalesce("parent_id", '00000000-0000-0000-0000-000000000000'::uuid),"slug");--> statement-breakpoint
CREATE INDEX "release_version_idx" ON "document_release" USING btree ("version_id","audience");--> statement-breakpoint
CREATE INDEX "release_recipient_idx" ON "document_release" USING btree ("recipient_id");--> statement-breakpoint
CREATE INDEX "release_property_idx" ON "document_release" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "document_version_search_idx" ON "document_version" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "document_version_remind_idx" ON "document_version" USING btree ("remind_on") WHERE "document_version"."reminded_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_version_number_idx" ON "document_version" USING btree ("document_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "document_version_key_idx" ON "document_version" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "document_version_creator_idx" ON "document_version" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "document_address" ON "document" USING btree (coalesce("folder_id", '00000000-0000-0000-0000-000000000000'::uuid),"slug");--> statement-breakpoint
CREATE INDEX "document_name_idx" ON "document" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "document_held_idx" ON "document" USING btree ("evidence") WHERE "document"."held";--> statement-breakpoint
CREATE INDEX "document_office_idx" ON "document" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "document_updated_idx" ON "document" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX "document_creator_idx" ON "document" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_feed_exception_line" ON "bank_feed_exception" USING btree ("bank_id","line_key");--> statement-breakpoint
CREATE UNIQUE INDEX "fiscal_period_start" ON "fiscal_period" USING btree ("starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_source" ON "journal_entry" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_reversal" ON "journal_entry" USING btree ("reversal_of");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_occurrence" ON "journal_entry" USING btree ("recurring_from","accounting_date");--> statement-breakpoint
CREATE INDEX "journal_period" ON "journal_entry" USING btree ("period_id");--> statement-breakpoint
CREATE INDEX "journal_date" ON "journal_entry" USING btree ("accounting_date","id");--> statement-breakpoint
CREATE INDEX "journal_actor" ON "journal_entry" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "journal_office" ON "journal_entry" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "journal_evidence" ON "journal_entry" USING btree ("evidence_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_line_position" ON "journal_line" USING btree ("entry_id","position");--> statement-breakpoint
CREATE INDEX "journal_line_fund" ON "journal_line" USING btree ("fund_id","account_id");--> statement-breakpoint
CREATE INDEX "journal_line_account" ON "journal_line" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "journal_line_receivable" ON "journal_line" USING btree ("property_id","payer_id");--> statement-breakpoint
CREATE INDEX "journal_line_payer" ON "journal_line" USING btree ("payer_id");--> statement-breakpoint
CREATE INDEX "journal_line_vendor" ON "journal_line" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "notification_recipient_time_idx" ON "notification" USING btree ("recipient_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notification_recipient_read_idx" ON "notification" USING btree ("recipient_id","read_at","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notification_recipient_type_idx" ON "notification" USING btree ("recipient_id","type","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "term_office_idx" ON "office_term" USING btree ("office_id","starts_at");--> statement-breakpoint
CREATE INDEX "term_user_idx" ON "office_term" USING btree ("user_id","office_id");--> statement-breakpoint
CREATE UNIQUE INDEX "posting_mapping_fund_purpose" ON "posting_mapping" USING btree ("fund_id","purpose");--> statement-breakpoint
CREATE INDEX "posting_mapping_account" ON "posting_mapping" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "processor_fee_line" ON "processor_fee" USING btree ("line_id","entry_id");--> statement-breakpoint
CREATE INDEX "processor_fee_entry" ON "processor_fee" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "project_owner_updated_idx" ON "project" USING btree ("owner_id","updated_at");--> statement-breakpoint
CREATE INDEX "project_search_vector_idx" ON "project" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_office_idx" ON "session_office" USING btree ("office_id");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_source" ON "statement_import" USING btree ("bank_id","digest");--> statement-breakpoint
CREATE UNIQUE INDEX "statement_row_number" ON "statement_row" USING btree ("import_id","row_number");--> statement-breakpoint
CREATE INDEX "statement_transaction" ON "statement_row" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stripe_binding_local_idx" ON "stripe_binding" USING btree ("scope_kind","scope_id","local_resource_id","resource_kind");--> statement-breakpoint
CREATE UNIQUE INDEX "stripe_binding_remote_idx" ON "stripe_binding" USING btree ("connection_id","resource_kind","remote_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stripe_inbox_receipt_idx" ON "stripe_inbox" USING btree ("account_id","mode","event_id");--> statement-breakpoint
CREATE INDEX "stripe_inbox_recovery_idx" ON "stripe_inbox" USING btree ("state","lease_until");--> statement-breakpoint
CREATE UNIQUE INDEX "stripe_operation_key_idx" ON "stripe_operation" USING btree ("scope_kind","scope_id","connection_id","kind","caller_key");--> statement-breakpoint
CREATE INDEX "stripe_operation_recovery_idx" ON "stripe_operation" USING btree ("status","lease_until");--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_request_key_idx" ON "import_export_transfer" USING btree ("requester_id","scope_kind","scope_id","direction","idempotency_key");--> statement-breakpoint
CREATE INDEX "transfer_visibility_time_idx" ON "import_export_transfer" USING btree ("requester_id","scope_kind","scope_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "two_factor_user_idx" ON "two_factor" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "two_factor_secret_idx" ON "two_factor" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "contact_choice_person_idx" ON "contact_choice" USING btree ("person_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "correction_pending_idx" ON "contact_correction" USING btree ("person_id") WHERE "contact_correction"."reviewed_at" is null;--> statement-breakpoint
CREATE INDEX "contact_issue_person_idx" ON "contact_issue" USING btree ("person_id","resolved_at");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_primary_idx" ON "delivery_contact" USING btree ("property_id") WHERE "delivery_contact"."primary_recipient";--> statement-breakpoint
CREATE INDEX "delivery_property_idx" ON "delivery_contact" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "home_invitation_user_idx" ON "home_invitation" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "home_invitation_relationship_idx" ON "home_invitation" USING btree ("relationship_id");--> statement-breakpoint
CREATE INDEX "person_name_idx" ON "person" USING btree ("name","id");--> statement-breakpoint
CREATE UNIQUE INDEX "property_lot_idx" ON "property" USING btree (lower("lot_id"));--> statement-breakpoint
CREATE INDEX "property_record_property_idx" ON "property_record" USING btree ("property_id","occurred_on");--> statement-breakpoint
CREATE INDEX "property_record_relationship_idx" ON "property_record" USING btree ("relationship_id");--> statement-breakpoint
CREATE INDEX "property_record_document_idx" ON "property_record" USING btree ("document_version_id");--> statement-breakpoint
CREATE INDEX "relationship_property_idx" ON "property_relationship" USING btree ("property_id","starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "relationship_person_idx" ON "property_relationship" USING btree ("person_id","starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "relationship_represented_idx" ON "property_relationship" USING btree ("represents_id");--> statement-breakpoint
CREATE UNIQUE INDEX "office_preset_name" ON "office_preset" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "address_change_open" ON "account_address_change" USING btree ("user_id") WHERE "account_address_change"."cancelled_at" is null and "account_address_change"."confirmed_at" is null;--> statement-breakpoint
CREATE INDEX "recovery_grant" ON "account_recovery" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "recovery_target" ON "account_recovery" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "recovery_custodian" ON "account_recovery" USING btree ("custodian_id");--> statement-breakpoint
CREATE INDEX "recovery_evidence" ON "account_recovery" USING btree ("evidence_id");--> statement-breakpoint
CREATE INDEX "account_attempt_reset" ON "account_attempt" USING btree ("resets_at");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_installment" ON "receipt_allocation" USING btree ("receipt_id","invoice_id","position");--> statement-breakpoint
CREATE INDEX "allocation_invoice" ON "receipt_allocation" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE INDEX "delivery_invoice" ON "billing_delivery" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "delivery_receipt" ON "billing_delivery" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_cycle_home" ON "billing_cycle_item" USING btree ("cycle_id","property_id");--> statement-breakpoint
CREATE INDEX "cycle_item_property" ON "billing_cycle_item" USING btree ("property_id","created_at");--> statement-breakpoint
CREATE INDEX "cycle_item_person" ON "billing_cycle_item" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "cycle_item_queued" ON "billing_cycle_item" USING btree ("created_at") WHERE "billing_cycle_item"."state"='queued';--> statement-breakpoint
CREATE UNIQUE INDEX "billing_cycle_day" ON "billing_cycle" USING btree ("kind","day");--> statement-breakpoint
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
CREATE INDEX "receipt_freed" ON "billing_receipt" USING btree ("freed_from");--> statement-breakpoint
CREATE UNIQUE INDEX "check_reference" ON "billing_receipt" USING btree ("payer_id","reference","received_on") WHERE "billing_receipt"."kind"='check' and "billing_receipt"."reversal_id" is null;--> statement-breakpoint
CREATE INDEX "mailing_rule_kind" ON "mailing_rule" USING btree ("kind","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "mailing_once" ON "mailing" USING btree ("kind","key","issue");--> statement-breakpoint
CREATE INDEX "news_optout_person_idx" ON "news_opt_out" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notice_delivery_once" ON "notice_delivery" USING btree ("notice_id","person_id") WHERE "notice_delivery"."former_person_id" is null and "notice_delivery"."property_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "notice_delivery_home" ON "notice_delivery" USING btree ("notice_id","property_id","person_id") WHERE "notice_delivery"."former_person_id" is null;--> statement-breakpoint
CREATE INDEX "notice_delivery_property" ON "notice_delivery" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "notice_delivery_status_idx" ON "notice_delivery" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "notice_publication_idx" ON "announcement" USING btree ("starts_at","expires_at");--> statement-breakpoint
CREATE INDEX "correspondence_thread" ON "correspondence" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "correspondence_evidence" ON "correspondence" USING btree ("evidence_id");--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_property" ON "correspondence" USING btree ("property_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_person" ON "correspondence" USING btree ("person_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_submission" ON "correspondence" USING btree ("submission_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_vendor" ON "correspondence" USING btree ("vendor_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_payable" ON "correspondence" USING btree ("payable_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_invoice" ON "correspondence" USING btree ("invoice_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_resolution" ON "correspondence" USING btree ("resolution_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_entry" ON "correspondence" USING btree ("entry_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_matter" ON "correspondence" USING btree ("matter_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "custody_hold_scope" ON "custody_hold" USING btree ("scope","released_at");--> statement-breakpoint
CREATE INDEX "custody_scope" ON "custody_package" USING btree ("scope","created_at");--> statement-breakpoint
CREATE INDEX "custody_mailbox" ON "custody_package" USING btree ("mailbox_id");--> statement-breakpoint
CREATE INDEX "custody_policy_scope" ON "custody_policy" USING btree ("scope","created_at");--> statement-breakpoint
CREATE INDEX "closing_check_property" ON "closing_check" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "closing_check_payer" ON "closing_check" USING btree ("payer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "form_alert_once" ON "form_alert" USING btree ("submission_id","user_id");--> statement-breakpoint
CREATE INDEX "form_event_submission_idx" ON "form_event" USING btree ("submission_id","created_at");--> statement-breakpoint
CREATE INDEX "form_notice_submission_idx" ON "form_notice" USING btree ("submission_id","created_at");--> statement-breakpoint
CREATE INDEX "form_quarantine_revision_idx" ON "form_quarantine" USING btree ("revision_id","created_at");--> statement-breakpoint
CREATE INDEX "form_quarantine_age_idx" ON "form_quarantine" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "form_quarantine_file_idx" ON "form_quarantine_file" USING btree ("quarantine_id");--> statement-breakpoint
CREATE INDEX "closing_statement_history" ON "closing_statement" USING btree ("submission_id","created_at");--> statement-breakpoint
CREATE INDEX "submission_file_idx" ON "submission_file" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "submission_revision_idx" ON "form_submission" USING btree ("revision_id","created_at");--> statement-breakpoint
CREATE INDEX "submission_reviewer_idx" ON "form_submission" USING btree ("reviewer_id","status");--> statement-breakpoint
CREATE INDEX "submission_mailbox_idx" ON "form_submission" USING btree ("mailbox_id","status");--> statement-breakpoint
CREATE INDEX "submission_office_idx" ON "form_submission" USING btree ("route_office_id","status");--> statement-breakpoint
CREATE INDEX "submission_user_idx" ON "form_submission" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_attempt_message_idx" ON "mail_attempt" USING btree ("message_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_attempt_actor_idx" ON "mail_attempt" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_attempt_office_idx" ON "mail_attempt" USING btree ("office_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_cursor_box_folder_idx" ON "mail_cursor" USING btree ("mailbox_id","folder");--> statement-breakpoint
CREATE INDEX "mail_event_thread_idx" ON "mail_event" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_event_actor_idx" ON "mail_event" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_event_office_idx" ON "mail_event" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "mail_event_person_idx" ON "mail_event" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "mail_attachment_message_idx" ON "mail_attachment" USING btree ("message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_source_idx" ON "mail_message" USING btree ("mailbox_id","source");--> statement-breakpoint
CREATE INDEX "mail_message_header_idx" ON "mail_message" USING btree ("mailbox_id","header_id");--> statement-breakpoint
CREATE INDEX "mail_message_thread_idx" ON "mail_message" USING btree ("thread_id","received_at");--> statement-breakpoint
CREATE INDEX "mail_message_actor_idx" ON "mail_message" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_message_office_idx" ON "mail_message" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "mail_sent_copy_idx" ON "mail_message" USING btree ("mailbox_id") WHERE "mail_message"."sent_copy"='pending';--> statement-breakpoint
CREATE INDEX "mail_message_search_idx" ON "mail_message" USING gin ((setweight(to_tsvector('simple', coalesce("subject", '')), 'A') || setweight(to_tsvector('simple', coalesce(left("body", 100000), '')), 'B')));--> statement-breakpoint
CREATE INDEX "mail_notes_thread_idx" ON "mail_note" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_notes_actor_idx" ON "mail_note" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mail_notes_office_idx" ON "mail_note" USING btree ("office_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_quarantine_uid_idx" ON "mail_quarantine" USING btree ("mailbox_id","folder","validity","uid");--> statement-breakpoint
CREATE INDEX "mail_quarantine_state_idx" ON "mail_quarantine" USING btree ("mailbox_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_read_user_idx" ON "mail_read" USING btree ("user_id","thread_id");--> statement-breakpoint
CREATE INDEX "mail_read_thread_idx" ON "mail_read" USING btree ("thread_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mail_search_name_idx" ON "mail_search" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "mail_search_mailbox_idx" ON "mail_search" USING btree ("mailbox_id");--> statement-breakpoint
CREATE INDEX "mail_queue_idx" ON "mail_thread" USING btree ("mailbox_id","state","updated_at");--> statement-breakpoint
CREATE INDEX "mail_assignment_idx" ON "mail_thread" USING btree ("assigned_to","follow_up");--> statement-breakpoint
CREATE INDEX "mail_thread_recent_idx" ON "mail_thread" USING btree ("mailbox_id","state","last_message_at");--> statement-breakpoint
CREATE INDEX "mailbox_actor_idx" ON "mailbox" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "mailbox_office_idx" ON "mailbox" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "matter_entry_matter" ON "matter_entry" USING btree ("matter_id","occurred_on");--> statement-breakpoint
CREATE INDEX "matter_entry_refers" ON "matter_entry" USING btree ("refers_to");--> statement-breakpoint
CREATE INDEX "matter_file_version" ON "matter_file" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "matter_party_once" ON "matter_party" USING btree ("matter_id","user_id") WHERE "matter_party"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "matter_party_user" ON "matter_party" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "matter_subject_matter" ON "matter_subject" USING btree ("matter_id");--> statement-breakpoint
CREATE UNIQUE INDEX "matter_subject_property" ON "matter_subject" USING btree ("property_id","matter_id") WHERE "matter_subject"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "matter_subject_person" ON "matter_subject" USING btree ("person_id","matter_id") WHERE "matter_subject"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "matter_subject_vendor" ON "matter_subject" USING btree ("vendor_id","matter_id") WHERE "matter_subject"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "matter_subject_parcel" ON "matter_subject" USING btree ("parcel_id","matter_id") WHERE "matter_subject"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "matter_subject_instrument" ON "matter_subject" USING btree ("instrument_id","matter_id") WHERE "matter_subject"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "matter_status" ON "matter" USING btree ("status");--> statement-breakpoint
CREATE INDEX "matter_office" ON "matter" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "meeting_attendance_idx" ON "meeting_attendance" USING btree ("meeting_id");--> statement-breakpoint
CREATE UNIQUE INDEX "property_attendance_once" ON "meeting_attendance" USING btree ("meeting_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_attendance_once" ON "meeting_attendance" USING btree ("meeting_id","board_user");--> statement-breakpoint
CREATE INDEX "meeting_conflict_idx" ON "meeting_conflict" USING btree ("meeting_id");--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_reminder_once" ON "meeting_reminder" USING btree ("meeting_id","revision","recipient_id");--> statement-breakpoint
CREATE INDEX "meeting_resolution_idx" ON "meeting_resolution" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "meeting_calendar_idx" ON "meeting" USING btree ("starts_at","approved_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cycle_item_once" ON "office_task" USING btree ("year","title");--> statement-breakpoint
CREATE INDEX "office_item_idx" ON "office_task" USING btree ("office_id","status");--> statement-breakpoint
CREATE INDEX "meeting_item_idx" ON "office_task" USING btree ("meeting_id");--> statement-breakpoint
CREATE INDEX "matter_item_idx" ON "office_task" USING btree ("matter_id");--> statement-breakpoint
CREATE INDEX "office_update_task_idx" ON "office_task_update" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "archive_identity" ON "archive_record" USING btree ("category","external") WHERE "archive_record"."undone_at" is null;--> statement-breakpoint
CREATE INDEX "archive_person" ON "archive_record" USING btree ("person");--> statement-breakpoint
CREATE INDEX "archive_run" ON "archive_record" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "archive_attachment" ON "archive_record" USING btree ("attachment_id");--> statement-breakpoint
CREATE INDEX "archive_property" ON "archive_record" USING btree ("property_id","category");--> statement-breakpoint
CREATE INDEX "archive_ledger" ON "archive_record" USING btree ("ledger_id");--> statement-breakpoint
CREATE INDEX "archive_invoice" ON "archive_record" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "archive_receipt" ON "archive_record" USING btree ("receipt_id");--> statement-breakpoint
CREATE UNIQUE INDEX "import_preset_name" ON "import_preset" USING btree ("use",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "migration_segment" ON "migration_run" USING btree ("source_id","segment") WHERE "migration_run"."undone_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "migration_snapshot" ON "migration_run" USING btree ("snapshot") WHERE "migration_run"."undone_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "migration_source_identity" ON "migration_source" USING btree ("digest","kind");--> statement-breakpoint
CREATE INDEX "migration_source_actor" ON "migration_source" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roster_decision_revision" ON "roster_decision" USING btree ("preview_id","revision");--> statement-breakpoint
CREATE INDEX "roster_decision_actor" ON "roster_decision" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roster_layout" ON "roster_preview" USING btree ("source_id","fingerprint");--> statement-breakpoint
CREATE INDEX "roster_operator" ON "roster_preview" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "roster_confirmation" ON "roster_preview" USING btree ("confirmed_by");--> statement-breakpoint
CREATE INDEX "notice_choice_mailbox_idx" ON "notice_choice" USING btree ("mailbox_id");--> statement-breakpoint
CREATE INDEX "notice_default_editor_idx" ON "notice_default" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "report_latest" ON "backup_report" USING btree ("kind","at");--> statement-breakpoint
CREATE INDEX "contact_coverage" ON "recovery_contact" USING btree ("area","created_at");--> statement-breakpoint
CREATE INDEX "contact_person" ON "recovery_contact" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "held_mail_once" ON "held_mail" USING btree ("kind","ref") WHERE "held_mail"."state"='held';--> statement-breakpoint
CREATE INDEX "held_mail_state_idx" ON "held_mail" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "held_mail_ref_idx" ON "held_mail" USING btree ("ref");--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_row" ON "parcel_assessment" USING btree ("run_id","row_number");--> statement-breakpoint
CREATE INDEX "assessment_parcel" ON "parcel_assessment" USING btree ("parcel_id","roll_year");--> statement-breakpoint
CREATE INDEX "assessment_source" ON "parcel_assessment" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "entity_filing_day" ON "entity_filing" USING btree ("filed_on");--> statement-breakpoint
CREATE INDEX "entity_filing_run" ON "entity_filing" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "entity_filing_document" ON "entity_filing" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "instrument_link_target" ON "recorded_instrument_link" USING btree ("refers_to_id");--> statement-breakpoint
CREATE INDEX "instrument_link_run" ON "recorded_instrument_link" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "instrument_property" ON "recorded_instrument" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "instrument_parcel" ON "recorded_instrument" USING btree ("parcel_id");--> statement-breakpoint
CREATE INDEX "instrument_related" ON "recorded_instrument" USING btree ("related_id");--> statement-breakpoint
CREATE INDEX "instrument_document" ON "recorded_instrument" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "instrument_run" ON "recorded_instrument" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "instrument_book" ON "recorded_instrument" USING btree ("book_key");--> statement-breakpoint
CREATE INDEX "ownership_name_run" ON "ownership_name" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "parcel_property" ON "parcel" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "parcel_run" ON "parcel" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "title_decision_link_once" ON "title_decision_link" USING btree ("decision_id","relationship_id","change");--> statement-breakpoint
CREATE INDEX "title_decision_link_relationship" ON "title_decision_link" USING btree ("relationship_id");--> statement-breakpoint
CREATE INDEX "title_decision_link_transfer" ON "title_decision_link" USING btree ("transfer_id");--> statement-breakpoint
CREATE INDEX "title_decision_transfer" ON "title_decision" USING btree ("transfer_id");--> statement-breakpoint
CREATE INDEX "title_decision_property" ON "title_decision" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "title_decision_run" ON "title_decision" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "title_source_row" ON "title_transfer_source" USING btree ("run_id","row_number");--> statement-breakpoint
CREATE INDEX "title_source_transfer" ON "title_transfer_source" USING btree ("transfer_id");--> statement-breakpoint
CREATE INDEX "title_source_file" ON "title_transfer_source" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "title_transfer_property" ON "title_transfer" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "title_transfer_run" ON "title_transfer" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "attempt_part_invoice" ON "payment_attempt_part" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "attempt_invoice" ON "payment_attempt" USING btree ("invoice_id","state");--> statement-breakpoint
CREATE INDEX "attempt_user" ON "payment_attempt" USING btree ("user_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "automatic_installment" ON "payment_attempt" USING btree ("invoice_id","due_on");--> statement-breakpoint
CREATE INDEX "collection_invoice" ON "collection_event" USING btree ("invoice_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "collection_once" ON "collection_event" USING btree ("invoice_id","day","kind") WHERE "collection_event"."charge_id" is not null;--> statement-breakpoint
CREATE INDEX "rule_scope" ON "collection_rule" USING btree ("scope");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_charge_position" ON "invoice_charge" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_charge_cycle" ON "invoice_charge" USING btree ("invoice_id","installment","cycle") WHERE "invoice_charge"."removal_id" is null;--> statement-breakpoint
CREATE INDEX "invoice_charge_carried" ON "invoice_charge" USING btree ("carried_from");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_recurrence_once" ON "invoice_recurrence" USING btree ("invoice_id") WHERE "invoice_recurrence"."stopped_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "mandate_notice_once" ON "mandate_notice" USING btree ("mandate_id","due_on");--> statement-breakpoint
CREATE INDEX "mandate_owner" ON "payment_mandate" USING btree ("user_id","property_id");--> statement-breakpoint
CREATE INDEX "mandate_link" ON "payment_mandate" USING btree ("relationship_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mandate_active" ON "payment_mandate" USING btree ("invoice_id","user_id") WHERE "payment_mandate"."cancelled_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "processor_identity" ON "processor_event" USING btree ("merchant","native_id");--> statement-breakpoint
CREATE INDEX "processor_attempt" ON "processor_event" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "movement_attempt" ON "processor_movement" USING btree ("attempt_id");--> statement-breakpoint
CREATE INDEX "movement_payout" ON "processor_movement" USING btree ("payout_id");--> statement-breakpoint
CREATE INDEX "personal_setting_office_idx" ON "personal_setting" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "personal_setting_mailbox_idx" ON "personal_setting" USING btree ("inbox_mailbox_id");--> statement-breakpoint
CREATE INDEX "person_merge_survivor" ON "person_merge" USING btree ("survivor_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "person_merge_once" ON "person_merge" USING btree ("merged_id") WHERE "person_merge"."undone_at" is null;--> statement-breakpoint
CREATE INDEX "title_property" ON "title_change" USING btree ("property_id","effective");--> statement-breakpoint
CREATE UNIQUE INDEX "title_participant_once" ON "title_participant" USING btree ("relationship_id","role");--> statement-breakpoint
CREATE INDEX "title_change_participants" ON "title_participant" USING btree ("transfer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "active_close" ON "financial_close" USING btree ("kind","ends_on") WHERE "financial_close"."reopened_at" is null;--> statement-breakpoint
CREATE INDEX "reconciled_bank" ON "bank_reconciliation" USING btree ("bank_id","ends_on");--> statement-breakpoint
CREATE INDEX "reconciled_statement" ON "bank_reconciliation" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "reconciled_evidence" ON "bank_reconciliation" USING btree ("evidence_id");--> statement-breakpoint
CREATE UNIQUE INDEX "publication_revision_idx" ON "publication" USING btree ("family_id","revision");--> statement-breakpoint
CREATE INDEX "publication_visible_idx" ON "publication" USING btree ("section","audience","published_at") WHERE "publication"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "site_revision_idx" ON "site_revision" USING btree ("page","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "site_revision_draft_idx" ON "site_revision" USING btree ("page") WHERE "site_revision"."published_at" is null;--> statement-breakpoint
CREATE INDEX "payable_credit_original" ON "payable_credit" USING btree ("original_id");--> statement-breakpoint
CREATE INDEX "payable_evidence_message" ON "payable_evidence" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "payable_evidence_bill" ON "payable_evidence" USING btree ("payable_id");--> statement-breakpoint
CREATE INDEX "payable_evidence_digest" ON "payable_evidence" USING btree ("digest");--> statement-breakpoint
CREATE INDEX "payable_history_bill" ON "payable_history" USING btree ("payable_id","created_at");--> statement-breakpoint
CREATE INDEX "payable_history_actor" ON "payable_history" USING btree ("actor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_payment_entry" ON "payable_payment" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_payment_void_entry" ON "payable_payment" USING btree ("void_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_payment_ref" ON "payable_payment" USING btree ("payable_id","bank_id","reference") WHERE "payable_payment"."void_entry_id" is null;--> statement-breakpoint
CREATE INDEX "payable_payment_bank" ON "payable_payment" USING btree ("bank_id");--> statement-breakpoint
CREATE INDEX "payable_payment_actor" ON "payable_payment" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "payable_vendor_invoice" ON "payable" USING btree ("vendor_id","invoice_number");--> statement-breakpoint
CREATE INDEX "payable_claimant" ON "payable" USING btree ("claimant_id");--> statement-breakpoint
CREATE INDEX "payable_account" ON "payable" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "payable_fund" ON "payable" USING btree ("fund_id");--> statement-breakpoint
CREATE INDEX "payable_actor" ON "payable" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "payable_due" ON "payable" USING btree ("state","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_entry" ON "payable" USING btree ("entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payable_void_entry" ON "payable" USING btree ("void_entry_id");--> statement-breakpoint
CREATE INDEX "bid_project" ON "vendor_bid" USING btree ("project");--> statement-breakpoint
CREATE INDEX "bid_vendor" ON "vendor_bid" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_conflict_person" ON "vendor_conflict" USING btree ("vendor_id","user_id") WHERE "vendor_conflict"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "vendor_conflict_user" ON "vendor_conflict" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "contract_resolution" ON "vendor_contract" USING btree ("resolution_id");--> statement-breakpoint
CREATE INDEX "vendor_record_vendor" ON "vendor_record" USING btree ("vendor_id","effective");--> statement-breakpoint
CREATE INDEX "vendor_record_bid" ON "vendor_record" USING btree ("bid_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_contract_reminder" ON "vendor_reminder" USING btree ("contract_id","kind","recipient_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_record_reminder" ON "vendor_reminder" USING btree ("record_id","kind","recipient_id");--> statement-breakpoint
CREATE INDEX "vendor_name" ON "vendor" USING btree ("display_name");--> statement-breakpoint
CREATE INDEX "vendor_office" ON "vendor" USING btree ("responsible_office_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_issue_once" ON "vote_ballot_issue" USING btree ("seat_id") WHERE "vote_ballot_issue"."voided_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "vote_issue_replaces" ON "vote_ballot_issue" USING btree ("replaces_id");--> statement-breakpoint
CREATE INDEX "vote_issue_seat" ON "vote_ballot_issue" USING btree ("seat_id");--> statement-breakpoint
CREATE UNIQUE INDEX "current_proxy" ON "vote_proxy" USING btree ("seat_id") WHERE "vote_proxy"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "vote_tie_contest" ON "vote_tie_decision" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_certificate_pending" ON "vote_certificate" USING btree ("contest_id") WHERE "vote_certificate"."confirmed_at" is null and "vote_certificate"."rejected_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "vote_certificate_first" ON "vote_certificate" USING btree ("contest_id") WHERE "vote_certificate"."corrects_id" is null and "vote_certificate"."rejected_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "vote_certificate_corrects" ON "vote_certificate" USING btree ("corrects_id") WHERE "vote_certificate"."rejected_at" is null;--> statement-breakpoint
CREATE INDEX "vote_certificate_contest" ON "vote_certificate" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE INDEX "vote_history_idx" ON "vote_history" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE INDEX "vote_tally_idx" ON "vote_tally" USING btree ("contest_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_version" ON "vote_contest" USING btree ("family_id","revision");--> statement-breakpoint
CREATE INDEX "vote_meeting" ON "vote_contest" USING btree ("meeting_id","status");--> statement-breakpoint
CREATE INDEX "authority_seat" ON "voting_authority" USING btree ("seat_id");--> statement-breakpoint
CREATE INDEX "authority_user" ON "voting_authority" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_delegate" ON "voting_delegate" USING btree ("contest_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vote_exercise_once" ON "vote_participation" USING btree ("seat_id") WHERE "vote_participation"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "vote_participation_seat" ON "vote_participation" USING btree ("seat_id");--> statement-breakpoint
CREATE UNIQUE INDEX "property_vote" ON "voting_seat" USING btree ("contest_id","property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_vote" ON "voting_seat" USING btree ("contest_id","board_user");
--> statement-breakpoint
-- ---- Written by hand ----
ALTER TABLE fiscal_period ADD CONSTRAINT fiscal_period_disjoint
 EXCLUDE USING gist (daterange(starts_on, ends_on, '[]') WITH &&);
--> statement-breakpoint
CREATE FUNCTION journal_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Posted journal records cannot be changed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entry_immutable BEFORE UPDATE OR DELETE ON journal_entry
 FOR EACH ROW EXECUTE FUNCTION journal_immutable();
--> statement-breakpoint
-- Unique positions limited to the declared count prevent additional lines after commit.
CREATE FUNCTION journal_check_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS (SELECT FROM journal_entry WHERE id = NEW.entry_id AND NEW.position BETWEEN 1 AND line_count) THEN
  RAISE EXCEPTION 'Invalid journal line position';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_position BEFORE INSERT ON journal_line
 FOR EACH ROW EXECUTE FUNCTION journal_check_position();
--> statement-breakpoint
CREATE FUNCTION journal_check_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (SELECT count(*) FROM journal_line WHERE entry_id = NEW.id) <> NEW.line_count OR EXISTS (
  SELECT FROM journal_line WHERE entry_id = NEW.id GROUP BY fund_id
  HAVING sum(CASE WHEN side = 'debit' THEN cents ELSE -cents END) <> 0
 ) THEN
  RAISE EXCEPTION 'Incomplete or unbalanced journal';
 END IF;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_balanced AFTER INSERT ON journal_entry
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_check_balance();
--> statement-breakpoint
-- Serialize direct and imported postings with the same lock used by financial close.
CREATE FUNCTION guard_financial_close() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM association WHERE singleton FOR SHARE;
 IF EXISTS (
    SELECT 1 FROM financial_close
    WHERE reopened_at IS NULL AND NEW.accounting_date BETWEEN starts_on AND ends_on
 ) THEN
    RAISE EXCEPTION 'Reopen the closed financial period before posting';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_closed_period BEFORE INSERT ON journal_entry
 FOR EACH ROW EXECUTE FUNCTION guard_financial_close();
--> statement-breakpoint
-- Reversing an entry that was posted from a bank line frees the line again,
-- unless a completed reconciliation relies on it.
-- A processing fee posted from a bank line shares that line with the deposits
-- it explains. Reversing the fee frees the whole bank line, not the fee alone.
CREATE FUNCTION release_bank_match() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 linked uuid[];
BEGIN
 SELECT array_agg(m.transaction_id) INTO linked
 FROM bank_match m JOIN journal_line l ON l.id = m.line_id
 WHERE l.entry_id = NEW.reversal_of AND m.released_at IS NULL
 HAVING bool_or(m.recorded IS NOT NULL);
 IF linked IS NULL OR EXISTS (
  SELECT 1 FROM bank_reconciliation r
  CROSS JOIN LATERAL jsonb_array_elements(r.statement->'matches') m
  WHERE r.reopened_at IS NULL AND (m->>'transactionId')::uuid = ANY(linked)
 ) THEN
  RETURN NULL;
 END IF;
 UPDATE bank_match SET released_at = now()
 WHERE transaction_id = ANY(linked) AND released_at IS NULL;
 RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_release_bank AFTER INSERT ON journal_entry
 FOR EACH ROW WHEN (NEW.reversal_of IS NOT NULL) EXECUTE FUNCTION release_bank_match();
--> statement-breakpoint
-- The log of a matter only grows. A correction is a new entry.
CREATE FUNCTION matter_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'The log of a matter cannot be changed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER matter_entry_immutable BEFORE UPDATE OR DELETE ON matter_entry
 FOR EACH ROW EXECUTE FUNCTION matter_log_immutable();
--> statement-breakpoint
CREATE TRIGGER matter_file_immutable BEFORE UPDATE OR DELETE ON matter_file
 FOR EACH ROW EXECUTE FUNCTION matter_log_immutable();
--> statement-breakpoint
-- A closed account takes no new authority, whichever feature would grant it.
-- KEY SHARE waits for an administrator who is closing the account right now.
CREATE FUNCTION refuse_closed_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed timestamptz;
BEGIN
 SELECT closed_at INTO closed FROM public."user" WHERE id=NEW.user_id FOR KEY SHARE;
 IF closed IS NOT NULL THEN
  RAISE EXCEPTION 'The account is closed' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER access_grant_open_account BEFORE INSERT OR UPDATE OF user_id ON access_grant
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();
--> statement-breakpoint
CREATE TRIGGER office_term_open_account BEFORE INSERT OR UPDATE OF user_id ON office_term
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();
--> statement-breakpoint
CREATE TRIGGER delegation_open_account BEFORE INSERT OR UPDATE OF user_id ON delegation
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();
--> statement-breakpoint
CREATE TRIGGER matter_party_open_account BEFORE INSERT OR UPDATE OF user_id ON matter_party
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();
--> statement-breakpoint
-- The method of a contest travels down to its seats and to what a seat can
-- have. A participation, and with it a recorded ballot, exists only under a
-- recorded contest. A ballot issue and a certificate exist only under a contest
-- counted outside. Neither end can change while the other refers to it.
ALTER TABLE vote_contest ADD CONSTRAINT vote_contest_method_key UNIQUE (id, method);
--> statement-breakpoint
ALTER TABLE voting_seat ADD CONSTRAINT voting_seat_method_key UNIQUE (id, method);
--> statement-breakpoint
ALTER TABLE voting_seat ADD CONSTRAINT voting_seat_method_fk FOREIGN KEY (contest_id, method) REFERENCES vote_contest (id, method);
--> statement-breakpoint
ALTER TABLE vote_participation ADD CONSTRAINT vote_participation_method_fk FOREIGN KEY (seat_id, method) REFERENCES voting_seat (id, method);
--> statement-breakpoint
ALTER TABLE vote_ballot_issue ADD CONSTRAINT vote_ballot_issue_method_fk FOREIGN KEY (seat_id, method) REFERENCES voting_seat (id, method);
--> statement-breakpoint
ALTER TABLE vote_certificate ADD CONSTRAINT vote_certificate_method_fk FOREIGN KEY (contest_id, method) REFERENCES vote_contest (id, method);
--> statement-breakpoint
-- A note about one home could say how it voted. Such a contest takes a reason
-- from the fixed list instead.
CREATE FUNCTION vote_history_wordless() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.seat_id IS NOT NULL AND NEW.note<>'' AND EXISTS(SELECT 1 FROM voting_seat WHERE id=NEW.seat_id AND method='outside') THEN
  RAISE EXCEPTION 'A contest counted outside takes no note about one home' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_history_wordless BEFORE INSERT OR UPDATE ON vote_history
 FOR EACH ROW EXECUTE FUNCTION vote_history_wordless();
--> statement-breakpoint
-- A recorded ballot never holds more votes than its entitlement carries.
CREATE FUNCTION recorded_vote_allotment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 q jsonb;
 carried integer;
BEGIN
 SELECT c.question, s.votes INTO q, carried FROM vote_participation p
  JOIN voting_seat s ON s.id=p.seat_id JOIN vote_contest c ON c.id=s.contest_id WHERE p.id=NEW.participation_id;
 IF cardinality(NEW.choices)<1
  OR cardinality(NEW.choices)>(CASE WHEN (q->>'cumulative')::boolean THEN (q->>'seats')::integer*carried ELSE (q->>'limit')::integer END)
  OR EXISTS(SELECT 1 FROM unnest(NEW.choices) mark WHERE mark IS NULL OR mark<-1 OR mark>=jsonb_array_length(q->'options') OR (mark=-1 AND cardinality(NEW.choices)>1))
  OR (NOT coalesce((q->>'cumulative')::boolean,false) AND cardinality(NEW.choices)>(SELECT count(DISTINCT mark) FROM unnest(NEW.choices) mark)) THEN
  RAISE EXCEPTION 'The ballot holds more votes than the entitlement carries' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER recorded_vote_allotment BEFORE INSERT OR UPDATE ON recorded_vote
 FOR EACH ROW EXECUTE FUNCTION recorded_vote_allotment();
--> statement-breakpoint
-- What an entitlement carries is settled before the contest opens.
CREATE FUNCTION voting_seat_votes_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.votes<>OLD.votes AND NOT EXISTS(SELECT 1 FROM vote_contest WHERE id=NEW.contest_id AND status IN ('draft','review')) THEN
  RAISE EXCEPTION 'The votes of an entitlement are fixed once the contest opens' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER voting_seat_votes_fixed BEFORE UPDATE ON voting_seat
 FOR EACH ROW EXECUTE FUNCTION voting_seat_votes_fixed();
--> statement-breakpoint
-- A certificate takes one decision, confirmed or rejected, and nothing else.
CREATE FUNCTION vote_certificate_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 decision text[] := ARRAY['confirmed_at','confirmed_by','rejected_at','rejected_by','rejection'];
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'An election certificate cannot be deleted' USING ERRCODE='check_violation';
 END IF;
 IF OLD.confirmed_at IS NOT NULL OR OLD.rejected_at IS NOT NULL OR to_jsonb(NEW)-decision<>to_jsonb(OLD)-decision THEN
  RAISE EXCEPTION 'An election certificate cannot be changed. Enter a correction' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_certificate_fixed BEFORE UPDATE OR DELETE ON vote_certificate
 FOR EACH ROW EXECUTE FUNCTION vote_certificate_fixed();
--> statement-breakpoint
-- A ballot is returned once and voided once. A voided one stays as it was.
CREATE FUNCTION vote_ballot_issue_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 progress text[] := ARRAY['returned_on','returned_by','voided_at','voided_by','void_reason'];
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'A ballot issue cannot be deleted' USING ERRCODE='check_violation';
 END IF;
 IF OLD.voided_at IS NOT NULL OR (OLD.returned_on IS NOT NULL AND (NEW.returned_on,NEW.returned_by) IS DISTINCT FROM (OLD.returned_on,OLD.returned_by))
  OR to_jsonb(NEW)-progress<>to_jsonb(OLD)-progress THEN
  RAISE EXCEPTION 'A ballot issue cannot be changed. Void it and issue a new ballot' USING ERRCODE='check_violation';
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_ballot_issue_fixed BEFORE UPDATE OR DELETE ON vote_ballot_issue
 FOR EACH ROW EXECUTE FUNCTION vote_ballot_issue_fixed();
--> statement-breakpoint
CREATE FUNCTION vote_result_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'A recorded result cannot be changed' USING ERRCODE='check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vote_tally_fixed BEFORE UPDATE OR DELETE ON vote_tally
 FOR EACH ROW EXECUTE FUNCTION vote_result_fixed();
--> statement-breakpoint
CREATE TRIGGER vote_tie_decision_fixed BEFORE UPDATE OR DELETE ON vote_tie_decision
 FOR EACH ROW EXECUTE FUNCTION vote_result_fixed();
--> statement-breakpoint
-- A fee link says which deposit an expense belongs to. Like the journal, it is
-- corrected by reversing the entry, never by changing the link.
CREATE TRIGGER processor_fee_immutable BEFORE UPDATE OR DELETE ON processor_fee
 FOR EACH ROW EXECUTE FUNCTION journal_immutable();
--> statement-breakpoint
-- A posted line never changes, except that it names the record of its payer
-- that stays when two records of one person are merged. Only the transaction
-- that records the merge, or the one that undoes it, may do that.
CREATE FUNCTION journal_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'payer_id' = to_jsonb(OLD) - 'payer_id' AND EXISTS (
  SELECT 1 FROM person_merge m
  WHERE (m.undone_at IS NULL AND m.created_at = transaction_timestamp()
    AND m.merged_id = OLD.payer_id AND m.survivor_id = NEW.payer_id)
   OR (m.undone_at = transaction_timestamp()
    AND m.survivor_id = OLD.payer_id AND m.merged_id = NEW.payer_id
    AND m.moved->'journal_line.payer_id' ? OLD.id::text)
 ) THEN
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Posted journal records cannot be changed';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_line_immutable BEFORE UPDATE OR DELETE ON journal_line
 FOR EACH ROW EXECUTE FUNCTION journal_line_immutable();
--> statement-breakpoint
-- Gives a record its reference: the kind, a hyphen and five characters that come from the ID of the
-- record. The first is a letter, so that no code reads like a number. There are no vowels and no
-- characters that are easily taken for others. If another record has the code, the next one that the
-- ID gives is taken. An invoice is called by its number.
CREATE FUNCTION give_reference(kind text, record text, numbered bigint DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
	letters constant text := 'BCDFGHJKMNPQRSTVWXZ';
	signs constant text := '23456789BCDFGHJKMNPQRSTVWXZ';
	attempt integer := 0;
	rest bigint;
	code text;
BEGIN
	IF numbered IS NOT NULL THEN
		INSERT INTO "public"."record_reference" ("record_id","reference")
			VALUES (record, kind || '-' || lpad(numbered::text, greatest(5, length(numbered::text)), '0')) ON CONFLICT ("record_id") DO NOTHING;
		RETURN;
	END IF;
	LOOP
		rest := ('x' || substr(md5(record || '/' || attempt), 1, 15))::bit(60)::bigint;
		code := substr(letters, (rest % 19)::integer + 1, 1);
		rest := rest / 19;
		FOR place IN 1..4 LOOP
			code := code || substr(signs, (rest % 27)::integer + 1, 1);
			rest := rest / 27;
		END LOOP;
		INSERT INTO "public"."record_reference" ("record_id","reference") VALUES (record, kind || '-' || code) ON CONFLICT DO NOTHING;
		EXIT WHEN FOUND OR EXISTS(SELECT 1 FROM "public"."record_reference" r WHERE r."record_id"=record);
		attempt := attempt + 1;
	END LOOP;
END;
$$;
--> statement-breakpoint
CREATE FUNCTION give_record_reference() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF TG_TABLE_NAME = 'invoice' THEN
		PERFORM "public".give_reference(TG_ARGV[0], NEW."id"::text, NEW."number");
	ELSIF TG_TABLE_NAME = 'publication' THEN
		-- All versions of a form or post have one.
		PERFORM "public".give_reference(CASE NEW."section" WHEN 'form' THEN 'FORM' ELSE 'POST' END, NEW."family_id"::text);
	ELSE
		PERFORM "public".give_reference(TG_ARGV[0], NEW."id"::text);
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "property_reference" AFTER INSERT ON "property" FOR EACH ROW EXECUTE FUNCTION give_record_reference('HOME');
--> statement-breakpoint
CREATE TRIGGER "person_reference" AFTER INSERT ON "person" FOR EACH ROW EXECUTE FUNCTION give_record_reference('PER');
--> statement-breakpoint
CREATE TRIGGER "matter_reference" AFTER INSERT ON "matter" FOR EACH ROW EXECUTE FUNCTION give_record_reference('MAT');
--> statement-breakpoint
CREATE TRIGGER "mail_thread_reference" AFTER INSERT ON "mail_thread" FOR EACH ROW EXECUTE FUNCTION give_record_reference('MAIL');
--> statement-breakpoint
CREATE TRIGGER "form_submission_reference" AFTER INSERT ON "form_submission" FOR EACH ROW EXECUTE FUNCTION give_record_reference('REQ');
--> statement-breakpoint
-- A submission that is held back keeps its ID when it is let through, and its sender has the reference.
CREATE TRIGGER "form_quarantine_reference" AFTER INSERT ON "form_quarantine" FOR EACH ROW EXECUTE FUNCTION give_record_reference('REQ');
--> statement-breakpoint
CREATE TRIGGER "publication_reference" AFTER INSERT ON "publication" FOR EACH ROW EXECUTE FUNCTION give_record_reference();
--> statement-breakpoint
CREATE TRIGGER "announcement_reference" AFTER INSERT ON "announcement" FOR EACH ROW EXECUTE FUNCTION give_record_reference('NEWS');
--> statement-breakpoint
CREATE TRIGGER "meeting_reference" AFTER INSERT ON "meeting" FOR EACH ROW EXECUTE FUNCTION give_record_reference('MTG');
--> statement-breakpoint
CREATE TRIGGER "meeting_resolution_reference" AFTER INSERT ON "meeting_resolution" FOR EACH ROW EXECUTE FUNCTION give_record_reference('RES');
--> statement-breakpoint
CREATE TRIGGER "office_task_reference" AFTER INSERT ON "office_task" FOR EACH ROW EXECUTE FUNCTION give_record_reference('TASK');
--> statement-breakpoint
CREATE TRIGGER "vote_contest_reference" AFTER INSERT ON "vote_contest" FOR EACH ROW EXECUTE FUNCTION give_record_reference('VOTE');
--> statement-breakpoint
CREATE TRIGGER "vote_participation_reference" AFTER INSERT ON "vote_participation" FOR EACH ROW EXECUTE FUNCTION give_record_reference('SLIP');
--> statement-breakpoint
CREATE TRIGGER "voting_delegate_reference" AFTER INSERT ON "voting_delegate" FOR EACH ROW EXECUTE FUNCTION give_record_reference('PROXY');
--> statement-breakpoint
CREATE TRIGGER "invoice_reference" AFTER INSERT ON "invoice" FOR EACH ROW EXECUTE FUNCTION give_record_reference('INV');
--> statement-breakpoint
CREATE TRIGGER "billing_receipt_reference" AFTER INSERT ON "billing_receipt" FOR EACH ROW EXECUTE FUNCTION give_record_reference('PAY');
--> statement-breakpoint
CREATE TRIGGER "deposit_batch_reference" AFTER INSERT ON "deposit_batch" FOR EACH ROW EXECUTE FUNCTION give_record_reference('DEP');
--> statement-breakpoint
CREATE TRIGGER "assessment_run_reference" AFTER INSERT ON "assessment_run" FOR EACH ROW EXECUTE FUNCTION give_record_reference('RUN');
--> statement-breakpoint
CREATE TRIGGER "vendor_reference" AFTER INSERT ON "vendor" FOR EACH ROW EXECUTE FUNCTION give_record_reference('VEN');
--> statement-breakpoint
CREATE TRIGGER "payable_reference" AFTER INSERT ON "payable" FOR EACH ROW EXECUTE FUNCTION give_record_reference('BILL');
--> statement-breakpoint
CREATE TRIGGER "vendor_bid_reference" AFTER INSERT ON "vendor_bid" FOR EACH ROW EXECUTE FUNCTION give_record_reference('BID');
--> statement-breakpoint
CREATE TRIGGER "vendor_record_reference" AFTER INSERT ON "vendor_record" FOR EACH ROW EXECUTE FUNCTION give_record_reference('SVC');
--> statement-breakpoint
CREATE TRIGGER "journal_entry_reference" AFTER INSERT ON "journal_entry" FOR EACH ROW EXECUTE FUNCTION give_record_reference('JE');
--> statement-breakpoint
CREATE TRIGGER "bank_transaction_reference" AFTER INSERT ON "bank_transaction" FOR EACH ROW EXECUTE FUNCTION give_record_reference('LINE');
--> statement-breakpoint
CREATE TRIGGER "bank_account_reference" AFTER INSERT ON "bank_account" FOR EACH ROW EXECUTE FUNCTION give_record_reference('BANK');
--> statement-breakpoint
CREATE TRIGGER "fund_reference" AFTER INSERT ON "fund" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FUND');
--> statement-breakpoint
CREATE TRIGGER "ledger_account_reference" AFTER INSERT ON "ledger_account" FOR EACH ROW EXECUTE FUNCTION give_record_reference('ACCT');
--> statement-breakpoint
CREATE TRIGGER "financial_close_reference" AFTER INSERT ON "financial_close" FOR EACH ROW EXECUTE FUNCTION give_record_reference('CLOSE');
--> statement-breakpoint
CREATE TRIGGER "bank_reconciliation_reference" AFTER INSERT ON "bank_reconciliation" FOR EACH ROW EXECUTE FUNCTION give_record_reference('REC');
--> statement-breakpoint
CREATE TRIGGER "office_reference" AFTER INSERT ON "office" FOR EACH ROW EXECUTE FUNCTION give_record_reference('OFF');
--> statement-breakpoint
CREATE TRIGGER "user_reference" AFTER INSERT ON "user" FOR EACH ROW EXECUTE FUNCTION give_record_reference('USER');
--> statement-breakpoint
CREATE TRIGGER "custody_package_reference" AFTER INSERT ON "custody_package" FOR EACH ROW EXECUTE FUNCTION give_record_reference('EXP');
--> statement-breakpoint
CREATE TRIGGER "migration_source_reference" AFTER INSERT ON "migration_source" FOR EACH ROW EXECUTE FUNCTION give_record_reference('SRC');
--> statement-breakpoint
CREATE TRIGGER "migration_run_reference" AFTER INSERT ON "migration_run" FOR EACH ROW EXECUTE FUNCTION give_record_reference('IMP');
--> statement-breakpoint
CREATE TRIGGER "archive_record_reference" AFTER INSERT ON "archive_record" FOR EACH ROW EXECUTE FUNCTION give_record_reference('ARC');
--> statement-breakpoint
CREATE TRIGGER "document_version_reference" AFTER INSERT ON "document_version" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "mail_attachment_reference" AFTER INSERT ON "mail_attachment" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "vendor_record_file_reference" AFTER INSERT ON "vendor_record_file" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "payable_evidence_reference" AFTER INSERT ON "payable_evidence" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "submission_file_reference" AFTER INSERT ON "submission_file" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "statement_import_reference" AFTER INSERT ON "statement_import" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "site_image_reference" AFTER INSERT ON "site_image" FOR EACH ROW EXECUTE FUNCTION give_record_reference('FILE');
--> statement-breakpoint
CREATE TRIGGER "billing_cycle_reference" AFTER INSERT ON "billing_cycle" FOR EACH ROW EXECUTE FUNCTION give_record_reference('CYC');
--> statement-breakpoint
-- Rows that a new installation starts with.
-- Mail starts limited until an administrator decides who may receive it.
INSERT INTO "mail_restriction" ("limited") VALUES (true);
--> statement-breakpoint
-- The one row of the request limits.
INSERT INTO "protection_setting" ("singleton") VALUES (true);
--> statement-breakpoint
-- Starting points for the rights of an office. Nobody holds anything by them
-- until an administrator reviews and applies one, and each can be changed. The
-- last one is for a small board on which every director does everything.
-- Counting and certifying a vote are left out of every preset.
INSERT INTO "office_preset" ("name", "kind", "actions", "revision") VALUES
 ('President', 'officer', string_to_array('accounting.approve accounting.view announcements.manage announcements.publish checklists.manage checklists.work correspondence.view documents.correct documents.publish documents.view forms.decide forms.review mailbox.reply mailbox.send mailbox.view matters.manage matters.view meetings.approve meetings.manage meetings.view payables.view properties.view vendors.approve vendors.view voting.approve voting.observe', ' '), 1),
 ('Vice president', 'officer', string_to_array('accounting.view checklists.work correspondence.view documents.view forms.review mailbox.reply mailbox.view matters.view meetings.approve meetings.view payables.view properties.view vendors.view voting.observe', ' '), 1),
 ('Secretary', 'officer', string_to_array('announcements.manage announcements.publish announcements.send checklists.manage checklists.work correspondence.manage correspondence.view custody.export documents.correct documents.export documents.publish documents.view forms.assign forms.manage forms.review mailbox.reply mailbox.send mailbox.view matters.view meetings.manage meetings.view properties.approve properties.correct properties.invite properties.transfer properties.view site.publish voting.manage voting.register accounting.view', ' '), 2),
 ('Treasurer', 'officer', string_to_array('accounting.correct accounting.export accounting.post accounting.publish accounting.send accounting.view checklists.work closings.prepare correspondence.view documents.correct documents.view forms.review mailbox.reply mailbox.send mailbox.view matters.view meetings.view payables.draft payables.pay payables.view properties.view vendors.correct vendors.private vendors.view', ' '), 1),
 ('Director at large', 'officer', string_to_array('accounting.view checklists.work documents.view matters.view meetings.view payables.view properties.view vendors.view voting.observe', ' '), 1),
 ('Manager', 'officer', string_to_array('accounting.view announcements.manage checklists.manage checklists.work closings.prepare closings.verify correspondence.manage correspondence.view documents.correct documents.view forms.assign forms.review mailbox.reply mailbox.send mailbox.view meetings.manage meetings.view payables.draft payables.view properties.correct properties.invite properties.view vendors.correct vendors.view', ' '), 1),
 ('Committee member', 'committee', string_to_array('checklists.work documents.view forms.review meetings.view', ' '), 1),
 ('Board member', 'officer', string_to_array('accounting.approve accounting.correct accounting.export accounting.post accounting.publish accounting.send accounting.view announcements.manage announcements.publish announcements.send checklists.manage checklists.work closings.prepare closings.release closings.verify correspondence.manage correspondence.view custody.export documents.correct documents.export documents.publish documents.view forms.assign forms.decide forms.export forms.manage forms.review forms.submit mailbox.export mailbox.manage mailbox.reply mailbox.send mailbox.view matters.manage matters.view meetings.approve meetings.manage meetings.view migration.manage payables.draft payables.pay payables.view properties.approve properties.correct properties.invite properties.transfer properties.view site.publish vendors.approve vendors.correct vendors.private vendors.view voting.approve voting.manage voting.observe voting.register', ' '), 2);
--> statement-breakpoint
-- The first folders of the library. Every one of them can get another name.
INSERT INTO "document_folder" ("name", "slug", "position", "category") VALUES
 ('Governing documents', 'governing-documents', 1, 'rules'),
 ('Policies', 'policies', 2, 'policies'),
 ('Meeting minutes', 'meeting-minutes', 3, 'minutes'),
 ('Budgets', 'budgets', 4, 'budgets'),
 ('Insurance', 'insurance', 5, 'insurance'),
 ('Contracts', 'contracts', 6, 'contracts');
