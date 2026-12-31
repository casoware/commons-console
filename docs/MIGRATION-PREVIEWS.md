# Migration previews

Open Migration previews with association-wide migration.manage and properties.view in the same context. Only operators with both grants can see or download originals, row details and decisions. Keep this access limited to staff reconciling the roster.

1. Stage each original with its source label. UTF-8 CSV and XLSX tables can be mapped. Preserve PDFs, unconverted exports and other supporting files as references. Keep a reference copy of any original you need to convert. The private store verifies the SHA-256 digest. Uploading identical content of the same kind returns the same record.
2. Choose the sheet, header and last row. Check the suggested columns. Map stable person, lot and source row IDs wherever available and store IDs as text to retain leading zeroes. Review addresses, co-owners and source totals. Each mapping retains its original.
3. Resolve each conflict explicitly. Compare normalized names and addresses to the current roster. Link a known person, correct the proposed identity or exclude a duplicate with a reason. Preserve separate identities for co-owners. Decisions have a revision, actor and office context.
4. Independently enter counts for source records, distinct lots, distinct people and exclusions. Include the control amount if mapped. Resolve disagreements and refresh if the roster changed. Confirming the preview records the comparison. It never applies roster changes, creates accounts, posts balances or sends messages.

A table can contain up to 5,000 rows and 64 columns per sheet, 4,096 characters per cell, and 4 MiB of input. Workbooks support up to 32 sheets, 200,000 cells, 384 archive entries and 16 MiB expanded. Reference files can be up to 16 MiB. Split larger exports into labeled parts and reconcile the parts to the source.
