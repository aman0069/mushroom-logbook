# AryaShrooms LabOS 2.0.0 verification

The baseline was add-on 1.6.6 at `0bba0c5`. All records and sensor values in these tests and screenshots come from disposable fixtures. No test used an installed database, credentials from a running installation or live devices.

## Build and functional checks

The following commands ran in `cordyceps_lab_console/` on Linux x86-64, Node 24.22.3.

| Command | Result and scope |
|---|---|
| `npm ci` | Passed with 201 packages. npm reported install-script policy warnings for Prisma and esbuild. |
| `npm audit` | Reported zero known vulnerabilities in the active lockfile after updating Zod, Vite and affected dependencies. |
| `npm run prisma:generate` | Passed with Prisma Client 5.22.0. |
| `npm run build` | Passed both TypeScript checks and the Vite production build. |
| `npm run test:activities` | Passed legacy value handling, validation, local time conversion, backoff and relative paths. |
| `npm run test:storage` | Passed fresh boot, four legacy layouts, repeat boot, backup verification and rejection of schema drift and broken references. |
| `npm run test:api` | Passed activity creation, links, concurrent replay, correction versions, audit, soft deletion, restoration, old labels, photos, HA discovery and sensor capture, backup and rollback. |
| `npm run test:reports` | Passed grouped results, paginated history and exports, missing measurements, date boundaries and Trash exclusions. |
| `npm run test:queue` | Passed in Chromium with an Ingress prefix, draft recovery, interrupted submission, lost response, competing tabs, correction, photo submission, Trash, restoration and legacy import. |
| `npm run test:visual` | Passed the viewport and theme matrix after visual corrections. |
| `npm run benchmark` | The [benchmark script and results](PERFORMANCE.md) cover 100,000 activities, 50,000 jars, 10,000 batches and 10,000 synthetic photo attachments. |

The original 1.6.6 Prisma schema was also used to prepare a database with committed WAL records and no migration history. See [migration test coverage](DATA_MIGRATION.md#test-coverage). The [OpenAPI 3.1 contract](openapi.yaml) passed Swagger Parser validation. Browser tests run the built client and Express API. A local stub supplies Home Assistant states.

An earlier browser assertion could match the correction in an open editor before the save had completed. The revised test waits for the saved detail view and verifies the original request ID on the server. Repeated runs passed.

## Screen review

Chromium rendered 25 views at each size in both color schemes, producing 250 captures. The tests check for browser exceptions, unexpected alerts, horizontal page overflow, placement of dashboard values, successful label rendering, QR lookup and production charts. Additional runs covered the More menu, browser history, a fresh database, simulated HTTP failure, a delayed response and print layouts.

| Viewport | Light | Dark | Layout |
|---|---|---|---|
| 360 × 800 | Passed | Passed | Narrow phone |
| 412 × 915 | Passed | Passed | Phone |
| 768 × 1024 | Passed | Passed | Portrait tablet |
| 1366 × 768 | Passed | Passed | Laptop |
| 1920 × 1080 | Passed | Passed | Large desktop |

Visual review covered Home, notifications, batch list and detail tabs, history and saved entries, Quick log, room monitoring, analytics, equipment and flask inventory, labels, lookup, tools, settings, sensors, recovery, the local queue and Trash. Adjustments included aligning icons, stacking room readings and batch rows on phones, allowing space for form selections and keeping dashboard values below their labels. The 360 px review caught a weight splitting between digits even though the page width check passed. The final check covers both value placement and height.

| Previous add-on, empty | LabOS, empty |
|---|---|
| [![1.6.6 home](screenshots/before.png)](screenshots/before.png) | [![2.0.0 home](screenshots/empty.png)](screenshots/empty.png) |

[Desktop Home](screenshots/home.png) · [Mobile Home](screenshots/mobile.png) · [Batch](screenshots/batch.png) · [Tablet form](screenshots/log.png) · [Environment](screenshots/environment.png) · [Analytics](screenshots/analytics.png) · [Labels](screenshots/labels.png)

To retain all captures, set `LABOS_SCREENSHOTS` to a dedicated directory before running `npm run test:visual`. The script saves the visible viewport for phone and tablet sizes, and full pages for desktop. It also produces a print-media report and a sample one-page label PDF. The sample page measured 163.92 × 163.92 points, approximately 58 × 58 mm.

## Container and field validation

The amd64 image was built against the Home Assistant base. The Cloud package proxy required temporary BuildKit certificate mounts for Alpine, npm and Prisma downloads. The certificate and mount instructions stayed outside the repository. The image started using its normal entry point, disconnected from the network, with temporary storage for `/data`. Startup reported `LabOS schema 5 ready.` and the home page, health and workspace endpoints returned HTTP 200.

Before deployment, test an upgrade and restore with a protected copy on an isolated Home Assistant installation. Check the configured sensor entities, printed labels and real photograph sizes. Measure actual Pi response times and free space during backups. Raspberry Pi 5, aarch64 and armv7 image execution, Supervisor Ingress, Companion App webviews, ESPHome hardware and physical printer output remain unverified. See [operating limits](ARCHITECTURE.md#limits) and [rollback instructions](DATA_MIGRATION.md#rolling-back-to-166).
