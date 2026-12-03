# Q4M12Y26-P3 A1 Package Format 2.1 v0

The validator selects the [2.1 schema](../../.nexus/context/package-format-2-1.schema.json), `urn:jai-nexus:package-format:2:v1`, for the exact `corpus-v1 / motion-0248 / Q4M12Y26-P3 / jai-founder-developer-workflow-pilot-v0` identity. It uses [Format 2.0](../../.nexus/context/package-format-2.schema.json) for other records. All records use the raw integer token `2` for `package_format`. The optional `format_revision` token is the double-quoted string `"2.1"`. The six markerless Batch A opening records pass as committed, and prior Program receipts continue to use 2.0.

## Receipts

Every 2.1 receipt declares `founder_minutes_status`. `MEASURED` requires positive observed minutes. `UNMEASURED` and `NOT_APPLICABLE` require an explicit null. When present, the founder clock's elapsed interval less excluded idle seconds must match the measured minutes. The receipt schema closes the founder clock, human attestation, worktree provenance, and effective-move objects and restricts each to its applicable writer or receipt class.

Receipt filenames retain their UTC millisecond and ULID components. The validator binds the ULID time to the receipt timestamp, enforces increasing ULIDs within each 2.1 stream, and rejects a receipt dated before its evidence-bound contract commit. Existing receipt hashes retain the `JAI-RECEIPT-v1` domain and canonical JSON. The 2.1 writer rejects address-only labels in writer, principal, actor, and signer fields.

A1 supplies the presence check for 2.1 control-thread `005`, `007`, and `011` receipts at or after an attestation anchor. A1 runs in pre-anchor W1. If an attestation is supplied, A1 checks its shape, signer attribution and, for a ledger receipt, the hash of the receipt payload with the attestation omitted. A2 owns anchor derivation and SSH signature verification, including verification of any attestation supplied during W1.

## Lane coverage

Each 2.1 lane contract appears in its Program's `batches.yaml` or has a canonical `lanes/{lane}/lineage.yaml` record. A `SUPERSEDED_UNEXECUTED` record binds the predecessor contract and decision, names the bound control-thread signer, and names a different batched successor in the same batch coordinate with a contract and estimate. The predecessor has zero ledger receipts. Only contracts already committed before the lineage may depend on the predecessor. The validator treats committed lineage as immutable.

The [quarantine manifest](q4m12y26-p3-a1-chamber-a-quarantine-manifest-v0.md) records Chamber A provenance for reference. Canonical Format 2 evidence remains bound to reachable Git objects from this repository.
