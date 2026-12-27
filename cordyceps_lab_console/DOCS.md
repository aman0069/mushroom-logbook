# AryaShrooms LabOS

## Before updating

Pause entries on every device and resolve pending submissions. Stop this add-on, make a Home Assistant backup including its data and options, and download it to separate storage. Preserve the original browser profiles, Home Assistant addresses and Companion App webviews. Browser data is outside the server backup. Allow space for a full copy of the database, its photos and the migration journal.

Update the existing installation in place. Keep the original slug and data directory. Start the add-on and check for **LabOS schema 5 ready** in its logs. An unknown schema or failed integrity check stops startup. Preserve the files and diagnose a copy. Never force a schema reset.

## First use

1. In Settings → Laboratory choose the operator for this device, the local time zone, and room names. Asia/Kolkata is the default. Displayed readings use °C and recorded weights use grams. Native date editors may follow the device locale.
2. In Settings → Data and backup → Import browser data, download the originals, preview the records and confirm only verified selections. Repeat in each original profile. Unfinished worksheets stay as drafts. Check the submission queue and old labels before clearing any browser storage.
3. In Settings → Sensors, choose Home Assistant entities or enter IDs manually. Check units, rooms and any optional display limits. The original add-on options seed initial mappings. Saved lab settings take precedence. The web app never needs the Supervisor token.
4. Use the batch timeline or Quick log. For a temporary outage, leave the loaded page open. Review Activities → Drafts & queue after reconnecting. Access to the add-on itself requires Home Assistant.
5. In Labels, choose the record and layout. Scan new QR values using a scanner that enters text, or paste them into QR lookup. Old scan links can also be pasted. Choose no margins and actual size on compatible thermal printers. Test one physical label first.

## Backup and restore

Use Settings → Data and backup → Backup and restore. Download verified snapshots to protected storage. They include in-database photographs, records, audit history and shared settings. Keep Home Assistant backups for configuration and external files. The application does not automatically discard snapshots.

Resolve any pending submissions and stop edits across all devices before restoring. Preview the server-managed backup, check overlapping IDs and confirm replacement within ten minutes. Restoring replaces the database contents and creates a recovery copy. Reload all clients and verify totals, labels and photos. For a version rollback, stop the add-on, retain the newer installation separately and restore the matching **pre-upgrade** Home Assistant backup with its old code and database. Do not open the new database with the old startup script.

[Detailed migration instructions](https://github.com/aman0069/mushroom-logbook/blob/main/docs/DATA_MIGRATION.md) · [Browser data recovery](https://github.com/aman0069/mushroom-logbook/blob/main/docs/BROWSER_DATA.md)
