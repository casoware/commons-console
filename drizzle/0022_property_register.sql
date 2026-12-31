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
	CONSTRAINT "directory_visibility" CHECK ("contact_choice"."share_name" or not ("contact_choice"."share_email" or "contact_choice"."share_phone" or "contact_choice"."share_address"))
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
	"starts_on" date NOT NULL,
	"ends_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text NOT NULL,
	CONSTRAINT "relationship_dates" CHECK ("property_relationship"."ends_on" is null or "property_relationship"."ends_on" > "property_relationship"."starts_on"),
	CONSTRAINT "relationship_role" CHECK ("property_relationship"."role" in ('owner','representative','tenant','occupant','vacancy')
  and ("property_relationship"."person_id" is null) = ("property_relationship"."role" = 'vacancy')
  and ("property_relationship"."represents_id" is not null) = ("property_relationship"."role" = 'representative')
  and ("property_relationship"."represents_id" is null or "property_relationship"."represents_id" <> "property_relationship"."person_id")),
	CONSTRAINT "relationship_residence" CHECK ("property_relationship"."residence" = 'unknown' or
  ("property_relationship"."role"='owner' and "property_relationship"."residence" in ('resident','absentee')))
);
--> statement-breakpoint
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
CREATE INDEX "relationship_represented_idx" ON "property_relationship" USING btree ("represents_id");