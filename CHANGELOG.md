# Changelog

All notable changes to this project will be documented in this file.

## [2.0.0] — AryaShrooms LabOS

### Upgrade notes
- Back up the stopped add-on and retain the original browser profiles before updating in place. Verify the [migration and rollback procedure](docs/DATA_MIGRATION.md). The first startup checks the schema and makes a verified copy of recognized older databases.
- Import recoverable browser data separately on each original origin. Review [legacy data and the offline queue](docs/BROWSER_DATA.md).

### Added
- A unified responsive workspace with light, dark, system and Home Assistant appearance options, reminders, global search and QR lookup.
- Batch timelines, photos, related records, archive controls, equipment and flask inventory, audit history, restore, and individually versioned corrections.
- Durable submission retry, sensor status and derived displays, room thresholds, accessible analytics and CSV, JSON and printable exports.
- Snapshot verification, restore preview and rollback copies. Stable codes continue to resolve through the existing add-on identity.

### Changed or removed
- Replaced the Logbook and F43 mode switch, duplicate entry screens, QR implementations and separate history pages. Reference worksheets, reports and labels now print separately. Specialist calculators are in Tools.
- Removed routine permanent deletion, browser-only confirmed registers, startup schema push and unneeded animation, CORS and utility CSS dependencies. No default operator or successful equipment outcome is assumed.

See [QA and limitations](docs/QA.md) before deployment.

## [1.6.6] - 2026-12-21

### Changed
- Suggest an editable end time one hour after the start in new runs, history edits and F43 cycles. Flag overnight runs and keep the activity time aligned with the start for new runs.

## [1.6.5] - 2026-12-21

### Added
- Expand a saved activity to edit its operator, details, load count or notes, or confirm permanent deletion. Show older logs to reach earlier entries.
- Protect jars with linked records and preserve surviving QR labels when correcting an autoclave load.

## [1.6.4] - 2026-12-21

### Fixed
- Allow fourth and subsequent autoclave runs in the same daily batch with continuous cycle and jar numbering.

## [1.6.3] - 2026-12-21

### Changed
- Share the operator default across logbook, flask and F43 contamination forms.
- Apply autoclave defaults to direct links and offer per-cycle defaults in F43 without changing times or indicator results.

## [1.6.2] - 2026-12-21

### Changed
- Prefill new autoclave runs with editable defaults while preserving date and time behavior, configured operators, and planned loads.

## [1.6.1] - 2026-11-29

### Changed
- Use SOP-CM-F43-V3 ingredient quantities in F43 calculators, reference tables, and printable worksheets.
- Add a Config preset for the F43 recipe while preserving existing custom defaults.

### Fixed
- Remove the legacy LSFM view that swapped three quantities between the 1 L and 2.5 L columns.

## [1.6.0] - 2026-11-29

### Added
- Automatic Home Assistant sensor discovery in Config, with a dropdown grouped by reading type, entity refresh, and manual ID entry.

### Changed
- Sensor capture converts Fahrenheit and Kelvin to Celsius and CO2 readings in ppb to ppm. Conflicting sensor mappings are marked unavailable.

## [1.5.0] - 2026-11-29

### Added
- Process-specific activity forms and histories, with editable timestamps and explicit batch, jar, and flask references.
- Separate fresh and dry yield totals, harvest weight coverage, and quality and contamination fields in CSV exports.
- Source and preparation records in F43 worksheets and registered jar links on batch scans.

### Changed
- F43 environmental views show saved readings with capture times. New worksheets start with blank record fields.
- Backdated entries preserve newer batch, jar, and flask state.

## [1.4.0] - 2026-11-29

### Added
- Cultivation Reports workspace with date, batch, and process filters, text search, and paginated activity history.
- Summaries of recorded harvest weights, linked batches, and sensor coverage, with expandable activity and sensor details.
- CSV export of all matching server records for spreadsheet reporting.

## [1.3.0] - 2026-11-01

### Added
- Initial public release metadata update for the Cordyceps Lab Console add-on.
- Version alignment across the add-on manifest and package metadata.

### Changed
- Bumped the add-on version from 1.2.0 to 1.3.0.
- Updated package version metadata to match the add-on release.

### Notes
- This release is intended to reflect the current build state and prepare the repository for a clean Home Assistant add-on release.
