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
	CONSTRAINT "mail_restriction_singleton" CHECK ("mail_restriction"."singleton")
);
--> statement-breakpoint
ALTER TABLE "held_mail" ADD CONSTRAINT "held_mail_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_restriction" ADD CONSTRAINT "mail_restriction_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "held_mail_once" ON "held_mail" USING btree ("kind","ref") WHERE "held_mail"."state"='held';--> statement-breakpoint
CREATE INDEX "held_mail_state_idx" ON "held_mail" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "held_mail_ref_idx" ON "held_mail" USING btree ("ref");--> statement-breakpoint
-- Hand-written from here to the end of the file.
-- Mail starts limited. An installation that already sends mail stays as it is:
-- one with a recorded delivery to anybody other than its administrators, or with
-- an account that confirmed its address, which takes an emailed link or code.
-- Only confirmed deliveries count. In doubt mail stays limited, which holds
-- messages visibly and loses none.
WITH administrator AS (
 SELECT lower(u.email) AS email FROM "user" u
 WHERE EXISTS (SELECT 1 FROM association a WHERE a.administrator_id=u.id)
 OR EXISTS (SELECT 1 FROM access_grant g WHERE g.user_id=u.id AND g.action='access.manage')
), delivered AS (
 SELECT email FROM "user" WHERE email_verified
 UNION ALL SELECT destination FROM billing_delivery WHERE method='email' AND state='accepted'
 UNION ALL SELECT unnest(m.recipients||m.cc||m.bcc) FROM mail_attempt t JOIN mail_message m ON m.id=t.message_id
 WHERE t.outcome IN ('sent','partial','bounced')
 UNION ALL SELECT p.email FROM notice_delivery d JOIN person p ON p.id=d.person_id
 WHERE d.status='sent' OR (d.status='failed' AND d.reason='Returned by the recipient''s mail server')
 UNION ALL SELECT s.receipt_email FROM form_notice n JOIN form_submission s ON s.id=n.submission_id WHERE n.state='accepted'
 UNION ALL SELECT p.email FROM mandate_notice n JOIN payment_mandate m ON m.id=n.mandate_id JOIN person p ON p.id=m.payer_id
 WHERE n.state='accepted'
)
INSERT INTO "mail_restriction" ("limited")
SELECT NOT EXISTS (
 SELECT 1 FROM delivered WHERE coalesce(lower(delivered.email),'') NOT IN (SELECT email FROM administrator)
);
