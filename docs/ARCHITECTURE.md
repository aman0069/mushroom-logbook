# AryaShrooms LabOS architecture

## Deployment and trust

The Home Assistant repository entry points at the existing add-on directory. The manifest retains the slug, data mapping, sensor option names, architectures, Home Assistant API permission and Ingress port 3001. The Supervisor provides authenticated Ingress and the server-only token. The web client uses relative asset and API paths and hash-based navigation, so a proxy prefix can change. New QR payloads contain stable identifiers only. The old /lab-scan links and #reports route still work within a valid session.

The add-on runs one Express process against SQLite on local disk. The Docker image uses the Home Assistant base, Node with built-in SQLite, OpenSSL and the local generated Prisma Client. Startup runs the verified schema upgrade before Express. The Vite bundle, icons, fonts and UI code ship with the add-on. No external application service or account is required.

## Request and storage flow

|Boundary|Responsibilities|
|---|---|
|src/app, components, styles|Navigation, appearance, connection state, abortable reads, shared query controls, toast feedback, browser history|
|src/features/activities and src/services/queue.ts|Process fields and shared rules, date conversion, IndexedDB drafts and leased retries, corrections, audit, legacy preview|
|server/validation.ts, create-log.ts, state.ts, labels.ts|Zod input validation, daily grouping, request ID, relationships, count invariants, latest-state projections and label continuity|
|server/records.ts and corrections.ts|Paged lists, individual details and media, scans, versioned edits, Trash, restore and audit|
|server/workspace.ts, home-assistant.ts and sensors.ts|Shared preferences, equipment and tasks, Home Assistant discovery and normalized measurements|
|server/reporting.ts, cultivation-report.ts and report-*|Home aggregates, report pages, scoped metrics, printable reports and bounded export streams|
|server/storage.ts, migrate.ts, backups.ts and backup-worker.ts|Schema introspection, transactional migration, SQLite snapshot verification and recovery|

The React shell owns the active operator, shared settings, current queue counts and refresh signal. Feature pages load on demand. Home and the submission queue are eager so that saving from a loaded form does not depend on fetching a queue module during a disconnection. Navigation and query parameters retain batch, jar, flask and equipment context. Search inputs debounce requests. Unmounted views cancel reads.

The browser keeps drafts and submission bodies in IndexedDB. One tab claims an entry before transport. A lease permits crash recovery. The original timestamp and clientRequestId survive retries. A unique SQLite key protects against duplicated writes after a lost response. The server captures available readings before the write transaction, then validates links, creates or updates the record and associated rows and writes the audit event atomically. Backdated entries are evaluated against newer stage and flask events. Edits include versions from the displayed record. Older API clients may omit the version.

The eight original data models remain. AuditEvent records changes to batches and activities. KeyValue stores validated shared settings, the equipment register, reminder list and legacy label mappings. Each shared collection has a last-update precondition. Photos submitted in v2 travel with the activity as compressed images. The image bytes live in SQLite and are read only through the individual media endpoint. Older path-only metadata survives upgrades.

## Environment and calculations

Current conditions come from Home Assistant states. Activity snapshots retain source timestamps, raw units and normalized values. Server receipt time can differ from the activity time, particularly on retry. Home and Environment refresh in visible tabs at two-minute intervals. Thirty minutes without a fresh source update triggers a stale indicator. An unchanged sensor can be flagged if Home Assistant does not update its timestamp.

Environment uses the Magnus approximation for saturation vapor pressure, dew point, absolute humidity and vapor pressure deficit when both temperature and humidity are present and valid. These display calculations never control equipment. The dashboard counts active batch loads, including unlabelled jars, less explicit recorded discards. Missing harvest weights stay null. Reports count affected batches against distinct observed batches for the selected period. The affected-jar sum can include repeat observations. See [performance measurements](PERFORMANCE.md) for query boundaries.

## Limits

- Home Assistant authenticates access. Operator names are self-reported. The change log is application history and has no independent tamper-proof guarantee. There is no compliance certification or standalone mobile authentication.
- Recovery is scoped to the original browser origin, and device storage can be evicted. The add-on cannot start offline through unreachable Home Assistant. Time zone changes affect display and future grouping, without renaming old batches.
- Schedules are manual reminders with due dates. There is no external notification service. Environmental history consists of saved activity snapshots, with no continuous recorder backfill. A display limit does not actuate hardware.
- Old worksheet packet printing has been divided into reference sheets, recorded reports and labels. Recovered worksheet values require operator review. QR input uses a scanner or pasted text. Browser printing and native date fields vary by device.
- Restore replaces the full operational database from a verified server-side copy. A downloaded DB requires administrator recovery if the original storage is lost. Legacy external attachments need their own backup. Exports can span concurrent edits. Pause writes for reconciliation.
- The application is intended for one add-on instance. Long SQLite reports can temporarily delay other requests. The [API notes](API.md) describe work required for future Android synchronization.
