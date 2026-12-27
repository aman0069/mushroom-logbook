# Data migration and recovery

## Before upgrading a Home Assistant installation

1. Verify that the existing add-on is the one with slug `cordyceps_lab_console`. Record its version and the active batch and jar counts. Keep a copy of the exact installed release. The tested source baseline is 1.6.6.
2. Pause entry on all devices. Let pending submissions complete. Keep the original browsers, webviews and Home Assistant origins available. A Home Assistant backup cannot capture browser storage.
3. Stop the add-on. In **Home Assistant → Settings → System → Backups**, create a backup including this add-on, its configuration and data. Download it to separate protected storage and verify it is readable. Retain the backup recovery key if encryption is enabled. Include any external attachments separately.
4. Test the restore on an isolated system when possible. Allow free space for the original DB, a full pre-upgrade copy, migration journal and additional growth. A full backup may be as large as all photos and rows combined.
5. Upgrade in place through the same repository and slug after the release becomes available. Do not uninstall the add-on. Start it and check its log for `LabOS schema 5 ready.`

## How the upgrade works

The service still opens `file:/data/lab.db`. Node with built-in SQLite support (22.13 or newer) runs `node --import tsx server/migrate.ts` before the API starts. This replaces the old startup schema push. The runner is the schema writer for this add-on. Avoid mixing it with Prisma schema push, reset or deploy on an installation.

- The runner takes a SQLite write reservation and compares the tables, column types, nullability, primary keys, foreign keys and explicit indexes with reference databases built from committed migrations. An empty database starts at revision 0. Known layouts 1–4 can have no Prisma migration history. Existing Prisma metadata stays in place. Unknown schemas, interrupted Prisma migrations and incompatible user versions stop startup.
- For an older recognized layout, SQLite `VACUUM INTO` makes a consistent copy of committed data, including any WAL contents, in `/data/lab.db.backups/pre-upgrade-<uuid>.db`. The copy must pass schema, integrity and foreign key checks. An incomplete file ending in `.pending` is unusable.
- Missing migrations run in sequence inside the transaction. Revision 5 only adds columns, indexes and tables. It preserves identifiers, timestamps, request keys, label tokens and relationships. It initializes activity version 1 and copies the saved timestamp to the new update field. The original `timestamp` remains the creation time. Batch versions, rack and shelf, recoverable activity and jar retirement fields, photo bytes, audit events and shared settings storage are added. Historical audit changes cannot be reconstructed.
- The upgraded layout and database integrity are checked before commit. SQLite `user_version` records the revision. A routine restart verifies the layout without another full upgrade copy. A blank flask inventory created by older schema push installations is initialized on first inventory access using the original fixed set of 46 identifiers.
- On failure, leave the original database and any journal or WAL files together. Check the add-on log and free space. Diagnose a copy before retrying. Never force a reset or accept data loss to resolve schema drift.

## Verify data after upgrade

Check saved identifiers and dates, compare batch counts and individual timelines, scan a previously printed label, compare an all-time report and review mapped sensors in Environment. The current active jar total includes unlabelled loads and subtracts explicit discards. The older dashboard counted individual labels, so these figures can differ.

Use the migration utility on **each original browser profile and origin**. A different hostname, HTTP vs HTTPS, Companion App webview or cleared profile can produce an empty preview. Review `cordyceps.pendingActivities`, `cordyceps.labSettings` and `cml_f43_*` entries. Compare the preview with existing logs, resolve missing relationships and confirm only the items you can verify. Keep the exported browser recovery data until you have checked the results. Incomplete worksheet fields require review as drafts. Browser entries are never evidence that a server save succeeded. Replayed submissions retain their request ID and original event time. A newly captured sensor reading has its own capture time.

## Version 2 backups and restore

Use Settings to make a server-side snapshot, then download it to protected storage. Each backup includes all confirmed records, trash, audit history, workspace settings and in-database photos. New photo bytes live in SQLite. Old path-only entries retain their metadata. Files outside the database, HA options, local preferences, drafts and queued submissions need separate protection. Database downloads are unencrypted and can contain sensitive notes and photographs. Monitor free space and retain verified off-device copies. There is no automatic snapshot deletion.

1. Pause edits in every tab and device. Check outstanding queues. After restoration, any client holding a pending change can resend it.
2. Preview a server-generated v2 backup. Review the number of activities including trash, batches, photo rows and matching IDs. Matching identifiers indicate overlap. Compare the record contents separately. Restore replaces all operational tables, including workspace values and audit history, with the selected snapshot. It does not merge records.
3. Confirm within ten minutes. The server checks the backup again, reserves the writer lock and creates a verified `rollback-<uuid>.db` first. It copies in dependency order inside one transaction with foreign keys on, verifies integrity and commits. A failed restore rolls back. A response lost after commit requires checking the records and backup list before retrying.
4. Reload all tabs, recheck the totals and spot-check photos and labels. To undo a restore, preview and restore the newly created rollback copy. Keep that copy until the restored records are verified.

The API accepts only local, application-created v2 snapshots. For lost storage use a Home Assistant backup. An administrator can also recover a trusted off-device SQLite snapshot while stopped, on a separate test installation, after preserving the entire current data directory. Check integrity and revision first. Place the verified, standalone snapshot at the same database path in a clean data directory with the expected ownership. Never pair a restored file with another database's WAL, shared memory or journal files.

## Rolling back to 1.6.6

Stop the add-on and preserve the complete v2 installation separately. Restore the pre-upgrade Home Assistant backup with the matching previous add-on release and configuration. If the Supervisor cannot retrieve that build, recover using the exact saved release and its **pre-upgrade** database copy on an isolated installation. Verify the old version, rows, tokens, sensors and ingress before reopening it. Never start the old schema-push script against a v2 database. Entries made after the pre-upgrade backup remain in the preserved v2 copy and require reconciliation.

## Test coverage

In the add-on directory, `npm run test:storage` checks fresh startup, four history-free legacy layouts, preserved rows and relationships, repeat boot, verified pre-upgrade copies and failure on unknown structure or broken references. `npm run test:api` exercises active-server snapshots, verification, preview, confirmation, replacement, image recovery and rollback on disposable files.

An additional isolated trial used the 1.6.6 Prisma schema from `0bba0c5` and a disposable database created by schema push. With an open writer connection and uncheckpointed committed records in its WAL, the upgrade ran twice. Both the pre-upgrade snapshot and the migrated database preserved the tested IDs, token and timestamp and passed integrity and foreign key checks. Home Assistant and Raspberry Pi hardware still require separate testing.
