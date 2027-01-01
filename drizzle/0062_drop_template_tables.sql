-- Hand-written guard. Add it again after generating this file anew.
-- These tables came with features that were removed, and nothing reads or writes
-- them. If one holds rows all the same, nothing is dropped and the upgrade stops.
DO $$
DECLARE
 name text;
 found boolean;
 held text[] := '{}';
BEGIN
 FOREACH name IN ARRAY ARRAY['apikey', 'file_ui_files', 'feature_flag', 'feature_flag_override',
  'organization', 'member', 'invitation', 'organization_note', 'invoice_ninja_binding',
  'invoice_ninja_client', 'invoice_ninja_inbox', 'invoice_ninja_invoice', 'invoice_ninja_operation',
  'medusa_binding', 'medusa_inbox', 'medusa_operation', 'medusa_projection'] LOOP
  EXECUTE format('LOCK TABLE %I IN ACCESS EXCLUSIVE MODE', name);
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I)', name) INTO found;
  IF found THEN held := held || name; END IF;
 END LOOP;
 IF held <> '{}' THEN
  RAISE EXCEPTION 'Nothing was dropped or changed. These unused tables still hold rows: %. Save what you need, empty them and start the upgrade again.', array_to_string(held, ', ');
 END IF;
END;
$$;
--> statement-breakpoint
DROP TABLE "apikey" CASCADE;--> statement-breakpoint
DROP TABLE "file_ui_files" CASCADE;--> statement-breakpoint
DROP TABLE "feature_flag" CASCADE;--> statement-breakpoint
DROP TABLE "feature_flag_override" CASCADE;--> statement-breakpoint
DROP TABLE "invitation" CASCADE;--> statement-breakpoint
DROP TABLE "invoice_ninja_binding" CASCADE;--> statement-breakpoint
DROP TABLE "invoice_ninja_client" CASCADE;--> statement-breakpoint
DROP TABLE "invoice_ninja_inbox" CASCADE;--> statement-breakpoint
DROP TABLE "invoice_ninja_invoice" CASCADE;--> statement-breakpoint
DROP TABLE "invoice_ninja_operation" CASCADE;--> statement-breakpoint
DROP TABLE "medusa_binding" CASCADE;--> statement-breakpoint
DROP TABLE "medusa_inbox" CASCADE;--> statement-breakpoint
DROP TABLE "medusa_operation" CASCADE;--> statement-breakpoint
DROP TABLE "medusa_projection" CASCADE;--> statement-breakpoint
DROP TABLE "member" CASCADE;--> statement-breakpoint
DROP TABLE "organization" CASCADE;--> statement-breakpoint
DROP TABLE "organization_note" CASCADE;--> statement-breakpoint
ALTER TABLE "session" DROP COLUMN "active_organization_id";