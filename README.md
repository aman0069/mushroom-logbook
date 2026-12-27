# AryaShrooms LabOS · 2.0.0

A local laboratory logbook for Home Assistant OS. The existing Mushroom Logbook / Cordyceps Lab Console add-on keeps its installation identity, Ingress panel and SQLite database.

![LabOS Home showing synthetic test data](docs/screenshots/home.png)

## Upgrade from 1.6.6

**Before installing**, stop entry on all devices, resolve outstanding submissions, and take a complete Home Assistant backup of the add-on. Download a copy and keep the recovery key. Keep every original browser profile intact. Read the [upgrade and rollback procedure](docs/DATA_MIGRATION.md) before proceeding.

When 2.0.0 is available from the existing repository, update the installed add-on in place. Do not uninstall. Check startup logs for `LabOS schema 5 ready.` Open Settings → Data and backup → Import browser data in each original browser or Companion App webview. Review the [migration and recovery guide](docs/BROWSER_DATA.md). Verify old labels, totals, photos, settings and timelines before resuming normal entry.

For a new installation, add `https://github.com/aman0069/mushroom-logbook` in the Home Assistant add-on store repositories, install **AryaShrooms LabOS**, start the add-on and open its Ingress panel. Configure the operator, rooms and sensors under Settings. The slug remains `cordyceps_lab_console`. The database remains `/data/lab.db`. There is no public port mapping. LabOS relies on Home Assistant for authenticated access.

## Daily use

- **Home** shows open reminders, attention items, four operational totals, recent activities and measured room conditions.
- **Quick log** records activities, registered references and photographs. Open a batch first to carry its ID into the form. The queue on each device keeps drafts and retries interrupted submissions.
- **Batches** links timelines, photos, individual jar records and correction history. **Activities** supports search, corrections and recoverable Trash.
- **Environment** distinguishes configured readings, missing values, stale data and derived room metrics. **Analytics** provides filters, interactive breakdowns, full CSV and JSON exports and print-to-PDF reports.
- **Equipment** includes the flask inventory. **Labels** manages QR lookup and 58 mm or sheet printing. **Tools** contains reference calculators, migration, exports and diagnostics.

See the [add-on guide](cordyceps_lab_console/DOCS.md), [release notes](CHANGELOG.md), [visual review](docs/QA.md), [performance results](docs/PERFORMANCE.md) and [known limitations](docs/ARCHITECTURE.md#limits).

## Development

Work from `cordyceps_lab_console/`. The older files in the repository root are a separate, inactive scaffold. Use Node 22.13 or newer with built-in SQLite, npm and OpenSSL. Run these commands in a development checkout with a new local database.

```sh
cd cordyceps_lab_console
npm ci
npm run prisma:generate
npm run build
export DATABASE_URL="file:$PWD/prisma/dev.db"
npm run db:migrate
npm run server
```

For local development use an isolated, trusted network. The server serves the production build and API on port 3001. Run `npm run dev` in a second terminal for Vite on 8099. Neither development port should be published externally. Never point development or test processes at the installed database.

```sh
npm run test:activities
npm run test:storage
npm run test:api
npm run test:reports
npm run test:queue
npm run test:visual
npm run benchmark
```

The browser tests use a built bundle and a local Chromium executable. Set `CHROMIUM_PATH` if it is outside `/usr/bin/chromium`. Set `LABOS_SCREENSHOTS` to a dedicated output directory to retain the visual run. The benchmark creates a disposable large SQLite file.

## Design and integration

[Audit](docs/REPOSITORY_AUDIT.md) · [Feature matrix](docs/FEATURE_MATRIX.md) · [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [OpenAPI 3.1](docs/openapi.yaml)
