# AryaShrooms LabOS API · 2.0.0

The [OpenAPI contract](openapi.yaml) describes the add-on's internal HTTP API. Paths below are relative to the current add-on page. Use `api/` within the authenticated Home Assistant Ingress session. Preserve the proxy prefix and encode query values. The browser client uses `src/api.ts`.

## Access and future Android support

Home Assistant authenticates the session upstream. Express trusts this deployment boundary. It does not verify independent mobile credentials or distinguish administrators from operators. Keep port 3001 private to the add-on network, restrict Ingress access to trusted users, and never send a Supervisor token to a client. Operator names in records are supplied by the user. They record attribution without verifying identity.

A standalone Android app needs a separately reviewed, authenticated integration. One option is a Home Assistant integration exposing a small set of authorized commands behind Home Assistant's authenticated API. It would validate the caller, check permissions per operation, proxy requests privately and restrict backup, restore and configuration to administrators. Use HTTPS, Home Assistant's supported authorization flow and device-protected credential storage. Do not save an Ingress URL or reuse browser session cookies as mobile credentials. No public API or Android binary ships with this change.

Before adding incremental sync, define a monotonic change cursor covering inserts, edits, deletions and restores, including a new sync generation after database restore. Date-sorted activity pagination is insufficient for that job because entries can be backdated. The current API offers version checks, audit events, request IDs and a Trash query. It has no complete change feed or permanent purge endpoint.

## Data contract

- Send JSON with `Content-Type: application/json`. The aggregate request limit is 5 MiB. JSON responses use UTF-8. Binary media and report downloads have their own content types.
- Treat record `id`, request keys and label tokens as opaque strings. Use record IDs for relations. Codes are display identifiers. A scanned label does not grant access.
- Send ISO 8601 instants with seconds and an explicit offset or Z. Responses serialize database times in UTC. `activityDateTime` is the event time. `timestamp` is the original save time, also exposed as `createdAt` by the activity list and detail endpoints. `updatedAt` tracks edits. A non-null `deletedAt` marks a record in Trash. Activity and batch versions start at 1.
- Date filters include `from` and exclude `to`. Convert the start of the following local day separately for daylight saving transitions. The default time zone is Asia/Kolkata. Specify `activityTimeZone` on writes for local batch grouping and `timezone` on reports for printed dates.
- For lists with cursors, use the last returned ID as `after`, repeat the same filters and sort, and stop at a short or empty page. Restart on filter changes. Separate page requests do not share a snapshot.
- Standard errors contain `{"error":"message"}`. Expect 400 for malformed input and broken relationships, 404 for missing records, 409 for conflicts or busy backup jobs, 413 for oversized requests, 500 for unexpected failures, 502 for failed HA discovery and 503 for temporary unavailability. Health and migration preview have separate response shapes. The authentication proxy can also return a sign-in page or non-JSON error. Never treat these as successful writes.

## Activity entry and correction

|Method and relative URL|Input and result|
|---|---|
|GET `api/activities`|Returns up to 100 active activities as an array, descending by `activityDateTime`, then ID. Supports `limit` 1–100, `after`, `from`, `to`, `q`, `process`, `id`, `batchId`, `jarId`, `flaskId`, `equipmentId`, `clientRequestId`. Set `incomplete=1` for missing operators, `deleted=1` for Trash only. `process=liquid-culture` selects linked flask actions.|
|GET `api/activities/{id}`|Active record with batch, jar, flask link, snapshots and photo metadata where present. Use the Trash list for deleted entries.|
|POST `api/activities`|Accepts an activity as below. Returns 201 on creation or 200 on duplicate request.|
|PATCH `api/activities/{id}`|Requires `operator`, `notes` and a string map named `details`. Send the current `version`. Optional `actor` and `reason` describe the change. `jarCount` can resize a run only. Returns `{id, version}`.|
|DELETE `api/activities/{id}`|Moves the record to Trash. Optional JSON `{version, actor, operator, reason}`. Reason limit 500 characters.|
|POST `api/activities/{id}/restore`|Same optional body as delete. Reactivates the record after checking parent records, totals and identifiers.|
|GET `api/activities/{id}/audit` or `api/batches/{id}/audit`|Array ordered newest first. Includes `action`, `createdAt`, nullable actor in `operator`, reason and serialized `beforeJson` and `afterJson`. A batch audit also includes linked activity changes.|

A minimal example of a new entry follows.

```json
{
  "processType": "Equipment maintenance",
  "clientRequestId": "b7568585-94f8-4697-89b2-572fd8cf6851",
  "activityDateTime": "2026-05-02T10:15:00+05:30",
  "activityTimeZone": "Asia/Kolkata",
  "operator": "Example operator",
  "detailsJson": { "workPerformed": "Inspected display" }
}
```

The response includes `activityId`, nullable `batchId` and `batchCode`, optional `autoclaveCycleNumber`, `idempotent` and legacy `googleSyncStatus`. The legacy flag is not evidence of external synchronization.

1. Allocate one random `clientRequestId` (8–120 characters) per intended entry. Persist it with the original timestamp before sending. Retry unchanged after an ambiguous response. A matching key returns the existing ID even if the original entry is in Trash. It does not compare the new payload, edit the original or restore it.
2. Use a supported `processType` from [the shared rules](../cordyceps_lab_console/src/features/activities/rules.ts). Supply a string map for `detailsJson` (20,000 serialized characters maximum). Older serialized strings and unstructured history remain readable. Send an operator (up to 120 characters), notes up to 5,000 characters and the relevant references. The UI requires an operator. The API permits missing names for older clients.
3. When linking a jar, send one ID in `jarIds`. Legacy arrays of up to 500 are checked against the batch, but the stored relation is singular. Link a flask via `cultureFlaskId` only on a supported flask action or inoculation entry. A new run joins the active daily batch, with an integer count of 1–75. Set `createJarLabels` explicitly when individual labels are needed. Dish, agar and culture register IDs must be unique among active entries of the same type.
4. Send measurements as decimal strings with the units in the form. Omit unknown values. Zero is a recorded value. Counts are integers. A discarded count needs a reference jar and supporting fields. Duplicate loss references, discards above the recorded batch total and changes that strand linked records are rejected.
5. Use `sensorInputs` for the selected room and entity mappings. A replay captures the readings available at save time. Sensor timestamps remain distinct from the event time. Attach up to three JPEG, PNG or WebP images, each at most 1 MiB decoded, as `{name, dataUrl}`.

Corrections merge supplied fields into existing details. An empty map retains all existing details. Send an empty string to clear a text field. Legacy free text cannot be replaced by a new map. Do not send a replacement process, time, request ID or generated cycle number. For activity writes, version is optional only to maintain old client behavior. Without it a stale edit can overwrite a newer value. After a conflict, read the latest record and reconcile. Repeating delete or restore in its already requested state returns `{id, version, idempotent: true}`. Restore a retired jar's parent run before dependent records.

## Batches, equipment and labels

|Method and relative URL|Input and result|
|---|---|
|GET `api/batches`|Use `compact=1` to omit relations and default to 50 rows. Without compact mode or a limit the v1 route returns all batches with active jars and ten recent logs each. Accepts `q`, `location`, `status=active\|archived\|all`, `sort=newest\|oldest\|code`, creation range, `limit` and `after`.|
|GET `api/batches/{id}`|One batch including active jars. Use `compact=1` to omit unbounded activity history. Fetch the timeline through the activities cursor.|
|PATCH `api/batches/{id}`|Requires current `version` and at least one change among status (active or archived), currentLocation, rack, shelf and notes. Optional operator. Returns the updated batch.|
|GET `api/culture-flasks`|Inventory in code order with active linked history, omitted for `compact=1`. On an empty installation the original 46 inventory IDs are initialized.|
|GET `api/lab-scan?t=…`|Accepts batch or jar token or code, batch barcode, flask code, `dish:<activityId>`, `equipment:<id>` or migrated opaque ID. Returns `{kind, record}`, `{kind:"dish", activity}` or `{kind:"equipment", equipment}`. An unresolved imported mapping has kind `legacy`. Extract the token from a scan URL before calling.|
|GET `api/photos?batchId=…`|Up to 24 photo references, newest first. Supports `after`.|
|GET `api/photos/{id}`|Returns image bytes. Deleted activities and path-only historical photos return 404.|

## Dashboard, reports and sensors

- GET `api/health` returns `{ok, status, database}` with 200 or 503.
- GET `api/dashboard` requires `from` and `to` for the dry weight period. It returns `activeBatches`, `activeJars`, `dryYieldG`, `incomplete` and the five most recent active records in `recent`. Only dry weight uses the range. Active jars include unlabelled loads and subtract explicit discards.
- GET `api/reports/cultivation` accepts `from`, `to`, `process`, `batchId`, `q`, `timezone` and `view` (overview, production, batches, losses, environment or equipment). `format=json` returns `{summary, rows, total, page, pageSize, processes, batches}`. Use `compact=1` to omit the complete batch picker. Rows use one-based pages of 25, with separate `groupPage` pages of ten production or equipment groups. Summary totals use all matches. Missing weights remain null. The affected-batch percentage uses affected batches divided by observed batches, with no percentage for an empty denominator.
- Use `format=csv`, `format=export` (JSON array) or `format=print` (HTML) for every matching row. Exports stream in chunks. A concurrent edit can affect later chunks. Pause changes for a fixed reconciliation point or take a SQLite backup.
- GET `api/home-assistant/entities` returns `{status, entities}` with sensor IDs, friendly names, units and recognized metrics. Missing credentials give `unconfigured` and an empty list.
- GET `api/environment` reads current mappings. Each room can include temperature in °C, humidity in % RH, CO₂ in ppm and light in lx. Missing or unavailable values are null. The room source can be mixed, so use the per-measure statuses and `metadataJson` for entity IDs, original values and timestamps. Historical snapshots are attached to activities. Display-only derived quantities are not independent measurements.

## Workspace, migration and recovery

GET `api/workspace` returns settings, equipment, reminders and a `versions` map. PUT `api/workspace/{key}` replaces one complete collection. Send `{value, version}` with its last UTC version string or null on first save. Preserve existing equipment and reminder IDs. The response contains the new value and version. A conflict requires a fresh read. Browser operator and appearance preferences stay separate.

POST `api/legacy/preview` checks one candidate activity and returns `{ready, message}`. This is a preliminary check. Confirmed imports still pass normal write validation. POST `api/legacy/labels` accepts 1–100 pairs of `{opaque, code}` in `labels`, plus boolean `confirm`. Use false to preview and true to import. The response lists each code and status. Original browser storage remains on that device.

GET `api/backups` lists server-managed snapshots. POST `api/backups` creates a verified copy and returns 201 with `{id, bytes, createdAt}`. GET `api/backups/{id}` downloads the unencrypted database. GET `api/backups/{id}/preview` verifies it and returns counts including overlapping IDs. POST `api/backups/{id}/restore` requires `{"confirm":"<same backup id>"}` within ten minutes of preview. It replaces all operational tables and returns `{rollbackId}`. Never retry a restore blindly. Follow the [backup and recovery procedure](DATA_MIGRATION.md).
