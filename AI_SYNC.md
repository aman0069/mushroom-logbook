# AryaShrooms LabOS · project handoff

The maintained application is in `cordyceps_lab_console/`. Version 2.0.0 combines the previous interfaces under one React shell. The original root-level application is an inactive scaffold. Use the active package scripts in [README.md](README.md).

Read [architecture](docs/ARCHITECTURE.md), [API](docs/API.md), [upgrade and rollback](docs/DATA_MIGRATION.md) and [browser recovery](docs/BROWSER_DATA.md) before changing storage or workflows. The Prisma schema and five committed revisions define the supported SQLite layouts. Startup runs the verified upgrade runner. Keep the existing add-on identity, request IDs and QR tokens stable. Update these references when storage, app logic or major navigation changes.
