ALTER TABLE "property_relationship" ALTER COLUMN "starts_on" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_choice" ADD COLUMN "contact_by" text;--> statement-breakpoint
ALTER TABLE "contact_choice" ADD CONSTRAINT "contact_way" CHECK ("contact_choice"."contact_by" in ('email','postal','phone','text','mobile'));--> statement-breakpoint
ALTER TABLE "property_relationship" ADD CONSTRAINT "relationship_start" CHECK ("property_relationship"."starts_on" is not null or "property_relationship"."ends_on" is not null);