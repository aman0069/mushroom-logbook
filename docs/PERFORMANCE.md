# AryaShrooms LabOS performance

## Workload targets

The requested scale is 10,000 batches, 50,000 jars, 100,000 activity logs and a large photograph collection. No latency objective was supplied. The target deployment is a Raspberry Pi 5 with Home Assistant OS. This test ran on a different processor, storage stack and operating environment. Test a staging installation before drawing conclusions about the Pi.

## Method

From `cordyceps_lab_console/` with the locked dependencies installed and Prisma Client generated, run `npx tsx tests/benchmark.ts`. The script sets a new temporary SQLite file path **before** importing Prisma, applies the committed migrations, creates a synthetic workload, starts the real route handlers in a loopback HTTP server and removes the private test directory on completion.

The run used Linux x86-64 on an Intel Xeon Platinum 8573C, Node 24.22.3, a two-core CPU quota and an 8 GiB memory limit. The generated database occupied 143,204,352 bytes. Each endpoint had one warm-up and five sequential timed samples. The measured interval starts before fetch and ends after reading the full response body. Validation and JSON parsing follow the measurement. No simulated network delay, parallel clients, Home Assistant calls, browser layout, image decoding or print rendering are included.

The fixture covers the exact target record counts plus 25,000 sensor snapshots and 10,000 image attachments of 8,192 bytes each. The attachments contain synthetic zero-filled BLOBs, suitable for measuring query and transfer behavior only. The fixture includes 10,000 harvests with recorded weights and 10,000 explicit losses. Checks include foreign keys, active jar and weight totals, cursor continuity, paginated group sizes, metadata-only photo membership, single-photo response size and total history size.

## Observed results

The first run captured the optimized query before the dependency refresh. The final run followed a clean install with Vite 7 and Zod 4 on a resumed Cloud workspace with the same CPU model and quota. Both runs used the same fixture. The difference between runs does not establish a cause.

|Request|First median ms|First min–max ms|Final median ms|Final min–max ms|Response bytes|
|---|---:|---:|---:|---:|---:|
|January 2026 dashboard|58.6|53.9–64.9|82.0|73.5–177.0|1,326|
|25 compact batches|3.4|2.9–4.8|7.5|3.5–10.0|9,901|
|Search for SYN-9999|15.4|13.7–21.8|21.1|17.6–24.7|397|
|100 activities after a50000|21.8|16.8–33.0|25.8|22.1–27.3|142,451|
|One batch with five jars|2.0|1.9–2.6|3.8|3.6–4.5|1,987|
|Ten linked photograph references|3.4|2.1–5.2|4.3|2.1–6.0|1,085|
|Single photograph payload|2.0|1.6–4.2|1.8|1.5–5.9|8,192|
|One batch report|25.9|23.6–33.4|41.8|32.6–42.4|8,246|
|Production summary over 10,000 harvests|292.2|280.1–319.4|430.0|378.5–548.6|22,275|
|Overview across 100,000 activities|578.4|530.7–639.0|671.6|619.3–970.9|21,539|

The dashboard query originally took 132.9 ms median in a run on the same synthetic data. Splitting the current and legacy process lookups into disjoint indexed queries reduced that median to 58.6 ms. Raw timings vary with host load. The changed query also retains a fallback for legacy nonstandard numeric strings, which can cost more than the canonical fixture.

## Trade-offs and field checks

- Dashboard requests use active batch totals, explicit discards and five recent rows. Batches and history use compact or bounded responses. The compatible legacy batch listing still expands all relationships when requested without compact mode.
- Overview and production calculations include all matching records. Measurements are folded from projections of at most 1,000 records at a time. Per-batch and equipment totals scale with the number of distinct groups. History returns 25 records, grouped charts return ten groups per page and exports stream 250 records per query. Downloads can span concurrent edits. Pause changes for point-in-time reconciliation.
- Substring searches and broad all-time reports can require scans. A single Prisma connection serializes transactions, so a broad report can delay concurrent work. Large report printouts also depend on browser memory.
- Staging checks should include a cold boot, concurrent entry while running a broad report, actual JPEG sizes, backup and restore free-space requirements, Ingress on the Companion App and the installed Pi storage medium. No Pi result, service-level guarantee or production load claim follows from the loopback measurements.
