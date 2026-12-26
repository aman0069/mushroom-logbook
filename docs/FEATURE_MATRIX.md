# Feature decisions

|1.6.6 area|Decision|2.0 destination|
|---|---|---|
|Home Assistant identity, Ingress, /data and architectures|KEEP|Same slug and manifest contract|
|Prisma identifiers, relationships and old API paths|KEEP|Additive migrations and compatibility queries|
|Logbook overview, F43 overview, checkpoint cards|MERGE|Home, contextual batch links and timeline|
|Application mode toggle and duplicate tabs|REMOVE|One navigation hierarchy|
|Activity tabs, modal, separate flask form and F43 registers|MERGE|Quick Log with conditional fields, shared defaults and photos|
|Separate process, worksheet and report histories|MERGE|Activities and filtered Analytics with linked records|
|Browser worksheet inputs, quality events, legacy labels|IMPROVE|Review, migration and recovery from original origin|
|Batch, jar and flask drill-down, date grouping, cycle times, backdating|IMPROVE|Batch workspace, inventory, links and stable QR lookup|
|F43 calculations, recipe reference and load planner|KEEP|Tools and shared defaults|
|Worksheet packet and report print actions|MERGE|Print tools, reports and labels by purpose|
|Report filters, weights, quality, sensor coverage and CSV|IMPROVE|Analytics, full filtered exports, print|
|Image and CODE128 batch labels, opaque worksheet QR stickers|MERGE|Labels and lookup|
|HA discovery, manual mapping, normalized values and snapshots|IMPROVE|Environment, Settings and record timelines|
|Retry list, request IDs and operator preference|IMPROVE|Durable outbox and browser preferences|
|History corrections and deletion confirmation|IMPROVE|Version checks, Trash, restore and audit|
|Permanent regular deletion, demo IDs, redundant sync actions, unused libraries|REMOVE|No routine purge or injected sample data|
|Duplicate root scaffold|DEFER|Outside add-on, preserved for repository compatibility|
|External sync fields and proposed Android client|DEFER|Keep historical columns, document authenticated boundary|
|AI, commerce, ERP, public accounts, paid plans, complex roles|DEFER|Outside v2|
