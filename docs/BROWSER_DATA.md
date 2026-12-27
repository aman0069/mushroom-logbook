# Browser data migration and offline recovery

## Recover 1.6.6 data

A Home Assistant backup preserves add-on data. Browser storage lives separately on each computer, phone or tablet. Keep those profiles intact until every pending item and legacy worksheet has been reviewed. Never clear site data as an upgrade step.

1. Open **Settings → Data and backup → Import browser data** from the original browser, profile and Home Assistant origin. Use the same protocol, hostname and port. The Companion App webview and a phone browser can have separate data. Repeat for every profile that held records. Close older copies of the app first to prevent legacy queue replay.
2. Choose **Download originals** and protect the JSON file like a database backup. It contains the original raw strings, including malformed values and potentially sensitive notes. It supports manual recovery and review. The import tool reads the original site storage directly.
3. Choose **Preview import**. Check the operator, timestamps, original fields, labels, relationships and any skipped items. Nothing is selected by default. Preview checks the current database for duplicate request IDs, records already in Trash and missing references. If an older worksheet label cannot identify a registered jar, select the matching batch and jar from your records and preview again. Leave uncertain matches unchecked.
4. Select only the items you can verify. Confirm with **Confirm selected imports**. Operator preferences apply to the current device. Shared settings, including selected sensor mappings, affect all users. Importing a nonempty legacy sensor list replaces the current list. Apply shared settings once from the intended source profile.
5. Review the import report, open **Activities → Drafts & queue**, and compare the newly saved activities and label lookups with the original entries. Confirm pending items have reached the server before relying on totals. Repeat the preview after an interruption. Each submission is independently recoverable. An error partway through an import can leave earlier selections saved.
6. Complete any recovered drafts that represent real activities. Verify the operator, local time and references before saving each one. Unfinished worksheets remain drafts on the device. The application retains the original legacy keys after import.

| Earlier storage | Recovery behavior |
|---|---|
| `cordyceps.labSettings` | Checks operator name, load and label preferences, reference fields, and sensor mappings. Invalid settings are reported. |
| `cordyceps.pendingActivities` | Validates the original submission and request ID. Eligible items retain the original activity timestamp and key. A newly captured reading has its own capture time. |
| `cml_f43_contamination-events` | Checks distinct IDs, jar references and required fields. Uses a stable request key based on the legacy event ID. The aggregate counter alone cannot establish a loss record. |
| `cml_f43_qr-opaque-ids` | Checks opaque tokens, printed identifiers and conflicts. Confirmed mappings resolve through server lookup. An unmatched worksheet code does not create a batch or jar. |
| Other `cml_f43_*` inputs | Recognized worksheet fields become local drafts after confirmation. Incomplete dates require review. Calculator inputs, orphaned fields, unreadable values and examples stay available in the original export. |

Duplicate checks use identifiers. Two different IDs can describe the same real event. Review the timeline before submitting either. A local recovery marker prevents repeatedly copying an unchanged worksheet on one profile. If a draft has since been discarded, use the original data to reconstruct it after checking history. A blank preview can mean a different origin or profile, previously cleared data, or blocked browser storage.

## Work through a temporary disconnection

An already loaded form can preserve work when its connection drops. Opening Home Assistant or a new workspace still requires network access. The device must allow IndexedDB. Private browsing, low disk space, device cleanup and browser policies can remove or block local data. If storage is unavailable, keep the page open and copy your work before navigating away.

| Status | Meaning and action |
|---|---|
| Draft | Changes are saved locally as you edit. Resume from **Activities → Drafts & queue**. A stale tab cannot overwrite a newer draft. Copy any conflicting edits before reopening it. |
| Pending | The payload, request key, event time and photo copies are stored on this device. Keep LabOS open to let it retry. |
| Syncing | One tab holds a short lease. If it closes, another tab can retry after the lease expires. |
| Failed | Check the server error and history. Use **Correct entry** when available for a rejected form, or **Retry** to resend the same payload after a service problem is resolved. |
| Saved | The server returned an activity identifier. The local queue copy is removed. Open the saved activity to verify details and review its change history. |

Retries start after five seconds, double to a maximum delay of five minutes and stop after ten failed attempts. Background tabs may run less frequently. A lost receipt can leave a committed record pending. Retrying with its original request ID lets the server return the existing record. Avoid entering a second copy by hand. **Download copy** exports one local entry. **Discard** permanently removes the local item only, after confirmation. Check server history and retain an export before discarding anything unresolved.

Pause entry on all devices and resolve their queues before restoring a database. A client with pending changes can submit them again after restoration. See [Data migration and recovery](DATA_MIGRATION.md) for server-side backup and rollback.
