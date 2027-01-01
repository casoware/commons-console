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
ALTER TABLE "user" ADD COLUMN "last_sign_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "closed_address" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "closed_reason" text;--> statement-breakpoint
ALTER TABLE "mail_restriction" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_restriction" ADD COLUMN "confirmed_by" text;--> statement-breakpoint
ALTER TABLE "account_address_change" ADD CONSTRAINT "account_address_change_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_address_change" ADD CONSTRAINT "account_address_change_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "address_change_open" ON "account_address_change" USING btree ("user_id") WHERE "account_address_change"."cancelled_at" is null and "account_address_change"."confirmed_at" is null;--> statement-breakpoint
ALTER TABLE "mail_restriction" ADD CONSTRAINT "mail_restriction_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_closed" CHECK (num_nulls("user"."closed_at","user"."closed_address","user"."closed_reason") in (0,3));--> statement-breakpoint
-- Hand-written from here to the end of the file.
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
END $$;--> statement-breakpoint
CREATE TRIGGER access_grant_open_account BEFORE INSERT OR UPDATE OF user_id ON access_grant
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();--> statement-breakpoint
CREATE TRIGGER office_term_open_account BEFORE INSERT OR UPDATE OF user_id ON office_term
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();--> statement-breakpoint
CREATE TRIGGER delegation_open_account BEFORE INSERT OR UPDATE OF user_id ON delegation
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();--> statement-breakpoint
CREATE TRIGGER matter_party_open_account BEFORE INSERT OR UPDATE OF user_id ON matter_party
 FOR EACH ROW EXECUTE FUNCTION refuse_closed_account();--> statement-breakpoint
-- Sessions are the only trace of earlier sign-ins. Signing out removed the rest.
UPDATE "user" u SET last_sign_in_at=s.at
FROM (SELECT user_id,max(created_at) AS at FROM "session" GROUP BY user_id) s WHERE s.user_id=u.id;--> statement-breakpoint
-- An administrator who saved the mail limits has decided.
UPDATE mail_restriction SET confirmed_at=changed_at,confirmed_by=changed_by WHERE changed_by IS NOT NULL;--> statement-breakpoint
-- Decide again where nobody has. Migration 0054 took one delivery or one
-- verified account for an installation in use. Mail now stays open only after
-- confirmed deliveries to at least 5 different addresses, none of them an
-- administrator's, with more than a day between the first and the last. This
-- only ever turns the restriction on.
WITH administrator AS (
 SELECT lower(u.email) AS email FROM "user" u
 WHERE EXISTS (SELECT 1 FROM association a WHERE a.administrator_id=u.id)
 OR EXISTS (SELECT 1 FROM access_grant g WHERE g.user_id=u.id AND g.action='access.manage')
), delivered(email,at) AS (
 SELECT destination,created_at FROM billing_delivery WHERE method='email' AND state='accepted'
 UNION ALL SELECT r.address,t.changed_at FROM mail_attempt t JOIN mail_message m ON m.id=t.message_id
 CROSS JOIN LATERAL unnest(m.recipients||m.cc||m.bcc) r(address)
 WHERE t.outcome='sent' AND NOT lower(r.address)=ANY(SELECT lower(x) FROM unnest(m.bounced) x)
 UNION ALL SELECT p.email,d.updated_at FROM notice_delivery d JOIN person p ON p.id=d.person_id WHERE d.status='sent'
 UNION ALL SELECT s.receipt_email,coalesce(n.attempted_at,n.created_at) FROM form_notice n JOIN form_submission s ON s.id=n.submission_id WHERE n.state='accepted'
 UNION ALL SELECT p.email,n.created_at FROM mandate_notice n JOIN payment_mandate m ON m.id=n.mandate_id JOIN person p ON p.id=m.payer_id
 WHERE n.state='accepted'
)
UPDATE mail_restriction SET limited=true,changed_at=now()
WHERE NOT limited AND changed_by IS NULL AND NOT (
 SELECT count(DISTINCT lower(email))>=5 AND max(at)-min(at)>interval '1 day' FROM delivered
 WHERE email<>'' AND lower(email) NOT IN (SELECT email FROM administrator)
);
