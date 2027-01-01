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
	CONSTRAINT "title_source_dated" CHECK (num_nonnulls("title_transfer_source"."recorded_on","title_transfer_source"."closed_on")>0)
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
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document" DROP CONSTRAINT "document_evidence";--> statement-breakpoint
ALTER TABLE "correspondence" DROP CONSTRAINT "correspondence_target";--> statement-breakpoint
ALTER TABLE "office_task" DROP CONSTRAINT "office_task_scope";--> statement-breakpoint
ALTER TABLE "correspondence" ADD COLUMN "matter_id" uuid;--> statement-breakpoint
ALTER TABLE "custody_package" ADD COLUMN "matters" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "office_task" ADD COLUMN "matter_id" uuid;--> statement-breakpoint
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
ALTER TABLE "import_preset" ADD CONSTRAINT "import_preset_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_preset" ADD CONSTRAINT "import_preset_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_parcel_id_parcel_id_fk" FOREIGN KEY ("parcel_id") REFERENCES "public"."parcel"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_related_id_recorded_instrument_id_fk" FOREIGN KEY ("related_id") REFERENCES "public"."recorded_instrument"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recorded_instrument" ADD CONSTRAINT "recorded_instrument_run_id_migration_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."migration_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
CREATE UNIQUE INDEX "import_preset_name" ON "import_preset" USING btree ("use",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "assessment_row" ON "parcel_assessment" USING btree ("run_id","row_number");--> statement-breakpoint
CREATE INDEX "assessment_parcel" ON "parcel_assessment" USING btree ("parcel_id","roll_year");--> statement-breakpoint
CREATE INDEX "assessment_source" ON "parcel_assessment" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "entity_filing_day" ON "entity_filing" USING btree ("filed_on");--> statement-breakpoint
CREATE INDEX "entity_filing_run" ON "entity_filing" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "entity_filing_document" ON "entity_filing" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "instrument_property" ON "recorded_instrument" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "instrument_parcel" ON "recorded_instrument" USING btree ("parcel_id");--> statement-breakpoint
CREATE INDEX "instrument_related" ON "recorded_instrument" USING btree ("related_id");--> statement-breakpoint
CREATE INDEX "instrument_document" ON "recorded_instrument" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "instrument_run" ON "recorded_instrument" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "instrument_book" ON "recorded_instrument" USING btree ("book_key");--> statement-breakpoint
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
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_task" ADD CONSTRAINT "office_task_matter_id_matter_id_fk" FOREIGN KEY ("matter_id") REFERENCES "public"."matter"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "correspondence_matter" ON "correspondence" USING btree ("matter_id","thread_id") WHERE "correspondence"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "matter_item_idx" ON "office_task" USING btree ("matter_id");--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_evidence" CHECK ("document"."evidence" is null or ("document"."evidence" in ('recovery','property','journal','statement','invoice','proxy','contact','task','matter') and "document"."office_id" is null));--> statement-breakpoint
ALTER TABLE "correspondence" ADD CONSTRAINT "correspondence_target" CHECK (num_nonnulls("correspondence"."person_id","correspondence"."property_id","correspondence"."submission_id","correspondence"."vendor_id","correspondence"."payable_id","correspondence"."invoice_id","correspondence"."resolution_id","correspondence"."entry_id","correspondence"."matter_id")=1);--> statement-breakpoint
ALTER TABLE "office_task" ADD CONSTRAINT "office_task_scope" CHECK (num_nonnulls("office_task"."meeting_id","office_task"."year","office_task"."matter_id")=1);--> statement-breakpoint
-- Hand-written block: everything from here to the end of the file.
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
