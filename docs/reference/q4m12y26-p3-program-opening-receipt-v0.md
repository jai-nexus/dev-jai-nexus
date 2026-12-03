# Q4M12Y26-P3 Program Opening Receipt v0

> P3-OPEN-2 record: the named CONTROL_THREAD PROGRAM_OPENING_RECEIPT required by motion-0248 `opening_policy` O-3.
> A documentary CONTROL_THREAD decision in `docs/reference/` (Git commit/blob-anchored, human-merged, unsigned, W1), not a
> ledger receipt. Once this commit lands, CONTROL_THREAD may optionally mirror it as a `B9-CLASS-005` receipt on
> `A1/control-thread`. Drafted by `JAI::COUNCIL::ARCHITECT:SUPPORT` (Claude); written by `instantiate_p3.py package`.
> It takes effect only when CONTROL_THREAD merges it to `main`.

## Decision identity

| Field | Value |
| -- | -- |
| decision_id | `CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-PROGRAM-OPENING-v0` |
| decision | `OPEN` — Q4M12Y26-P3 `RESERVED_NOT_OPENED` → `OPEN` |
| opened_at_utc / decided_at | `2026-12-02T13:40:00Z` |
| recorded_by | CONTROL_THREAD (Jerry Ingram) |
| program | `Q4M12Y26-P3` · `corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0` · Program sequence order 3 (`motion-0249` unallocated) |
| record form | documentary CONTROL_THREAD decision in `docs/reference/` (Git commit/blob-anchored, human-merged, unsigned, W1) |
| opening commit | the P3-OPEN-2 merge commit on `main` that contains this file (a file cannot cite its own commit; record it in the optional `B9-CLASS-005` mirror) |

## Base: origin/main at opening (O-4)

| Field | Value |
| -- | -- |
| origin/main | `0b251eee2e67b156cf2dcddf14e5dd86db573b0c` — chore(governance): establish Q4M12Y26-P3 opening scope and main-state receipt (#477) |
| tree | `ae7c694b4b0426baac60969953091631c29bd300` |
| parent | `fa0cee1e1a7b165c3d4968ab03ebca071074177a` (Q4M11Y26-P2 closeout, #476) |
| `.nexus/motions` tree | `efacb71341c16dd10da5de402721cbdf5a58f505` (unchanged since the P3-OPEN-1 main-state receipt) |
| `.nexus/context/package-format-2.schema.json` | blob `71a01eeb7d21947d7756b7a576f27488a8371c07` (unchanged; Format 2.0 governs this commit) |

## P3-OPEN-1 records bound as Format 2 `evidence` (all at `0b251eee2e67b156cf2dcddf14e5dd86db573b0c`)

| Record | Path | Git blob |
| -- | -- | -- |
| scoping decision + F2-C ruling | `docs/reference/q4m12y26-p3-program-scoping-decision-v0.md` | `8ee24afe1e824cacfc716b6d8e736138135b6ead` |
| main-state receipt (observed `2026-12-02T07:30:00Z`) | `docs/reference/q4m12y26-p3-main-state-receipt-v0.md` | `afbdb9fb2f6d4c9c3946ef8869a3ef15d8f9bf18` |
| C1 verdict branch table (SHA-256 `4dcd6d1e11e5fb5088dcdf917b4f90bb0a98b14c0dfea0811c1b4adfb0dac026`) | `config/dispatch/q4m12y26-p3-c1-verdict-branch-table-v0.yaml` | `49d59779d1d3edb1274b7033462ca851b5fa481f` |

Predecessor evidence (unchanged): Q4M11Y26-P2 `program.yaml` `CLOSED_ACCEPTED` (blob `9fd58165…` @ `fa0cee1e…`); C4-007 git
blob `2cc1c7ecb3dad2f2b32726aeaa56c2bacd0a10a6` @ `80c64affe18d1ee468281513239b85f0a46c410d` (JAI-RECEIPT-v1 ledger hash
`3dd78860d806dc78b1e9d6a84c3f455275d09122bf34ddfdec85f5073c2c938e`, a different object); P2 closeout dossier blob `77272622…` @ `06e3b56c…`; C3 score report blob
`d18de107…` @ `6fd7a050…`.

## Package written by this commit (Format 2.0)

`package_format: 2` (integer) on every document; no Format 2.1 field (`format_revision`, `founder_minutes_status`,
`founder_clock`, `human_attestation`, `worktree_provenance`, `lane_lineage`) appears; `status: OPEN`.

| Path | Git blob |
| -- | -- |
| `.nexus/programs/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/program.yaml` | `481af2040227e3ede9749ae9ee200977b1472a30` |
| `.nexus/programs/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/lanes/A1/contract.yaml` | `a511098099e355788c6db2de06edb3eff3f59419` |
| `.nexus/programs/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/lanes/A1/estimate.yaml` | `7b27453de83ed171956a5b3cf5e184f1946936ff` |
| `.nexus/programs/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/lanes/A2/contract.yaml` | `bc16bfae2182c6c975d46de5904da94cee9ce839` |
| `.nexus/programs/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/lanes/A2/estimate.yaml` | `77216ec2ee4c99849a579cd685b51490068ae78c` |
| `.nexus/programs/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/batches.yaml` | `af8c28bd8f9649db23e3017833b753bf695f9e0d` |

| Binding | Lanes |
| -- | -- |
| bound at opening (Batch A) | A1, A2 |
| not bound (separate CONTROL_THREAD routes via `bind-batch`) | B1, B2, B3, B4 (Batch B) · C1, C2, C3 (Batch C) |
| verdict | R3 `two-seat` (branch table above) |
| frozen priors bound now | A1 60 · A2 60 founder minutes (program total 585 across 9 lanes; each batch freezes at binding) |
| gates | `ZERO_LANE_EXECUTION_GATES_GRANTED` |
| Layer 2 authorized | `USD 0.00` |
| mirror | none required (Linear optional) |

## motion-0248 opening crosswalk (17/17)

| # | Item | Resolution at opening | Status |
| -- | -- | -- | -- |
| O-1 | `motion_0248_accepted_on_origin_main_required` | `.nexus/motions` tree `efacb713…` at `0b251eee` | SATISFIED |
| O-2 | `fresh_main_state_receipt_required` | main-state receipt blob `afbdb9fb…`, observed `2026-12-02T07:30:00Z`; `origin/main` moved only by P3-OPEN-1 (#477, 3 documentary files) since | SATISFIED_IN_P3_OPEN_1 |
| O-3 | `named_program_opening_receipt_required` | this receipt | SATISFIED_BY_THIS_RECORD |
| O-4 | `opening_receipt_origin_main_sha_required` | `origin/main` = `0b251eee2e67b156cf2dcddf14e5dd86db573b0c` (above) | SATISFIED_BY_THIS_RECORD |
| O-5 | `explicit_acceptance_and_exit_conditions_required` | per-lane checkable exits (scoping decision; A1/A2 contracts); Program exit = C3 closeout candidate + human decision | RATIFIED_IN_P3_OPEN_1 |
| O-6 | `explicit_scope_budget_credentials_rollback_and_non_authorizations_required` | scoping decision § scope, cost, capability posture, rollback (`SUPERSEDED_UNEXECUTED`), non-authorizations; Layer 2 `USD 0.00` | RATIFIED_IN_P3_OPEN_1 |
| O-7 | `blocker_free_required` | P2 `CLOSED_ACCEPTED`; 0 open Programs before this commit; Package Format 2 validator `PASS` at the base | SATISFIED |
| O-8 | `stale_or_stacked_work_ambiguity_prohibited` | CONTROL_THREAD workstation checkout clean at `0b251eee`, `HEAD` == `origin/main`. No P3 branch exists on origin: the P3-OPEN-1 head branch `chore/q4m12y26-p3-open-1-program-scoping-v0` was deleted on the PR #477 merge (`git ls-remote --heads origin` at `2026-12-02T16:41:18Z`: no P3 branch; `main` = `0b251eee`). The workstation still shows a stale remote-tracking ref for it until the next `git fetch --prune`. Disclosed residue: the 5 local P2 branches listed in the main-state receipt. Open PRs other than this P3-OPEN-2 PR: none, as confirmed by CONTROL_THREAD when merging this record; the drafting seat cannot query GitHub PRs | SATISFIED |
| O-9 | `opening_authorizes_batch_planning_only` | Batch A bound only; `ZERO_LANE_EXECUTION_GATES_GRANTED` | BY_DESIGN |
| O-10 | `batch_and_lane_execution_requires_separate_control_thread_route` | A1 and A2 execution, and every `bind-batch`, each need their own CONTROL_THREAD route | BY_DESIGN |
| O-11 | `predecessor_state_required_for_programs_2_through_4: CLOSED_ACCEPTED` | P2 `program.yaml` blob `9fd58165…`; C4-007 | SATISFIED |
| P3-1 | Program 2 is `CLOSED_ACCEPTED` | same as O-11 | SATISFIED |
| P3-2 | reproducible, traceable packet | 15/15 cold reconstructions (dossier; main-state receipt) | SATISFIED |
| P3-3 | dissent, provenance, evidence, confidence, synthesis, failure and authority tests passed | 42/42 required suites (main-state receipt) | SATISFIED |
| P3-4 | fresh main-state receipt confirms the kernel remains accepted | F2-C documentary ruling `CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-F2-KERNEL-STATUS-RULING-v0` (`2026-12-02T07:30:00Z`, Jerry Ingram): artifact intact, effectiveness provisional | SATISFIED_BY_CT_DOCUMENTARY_RULING |
| P3-5 | one low-risk founder developer workflow selected | lane execution relay, two-seat (scoping decision § Selected workflow) | RATIFIED_IN_P3_OPEN_1 |
| P3-6 | measurement criteria | C2 preregistration T1–T5 and per-case Decision Evidence Packets (bound later with Batch C) | RATIFIED_IN_P3_OPEN_1 |

## Basis

* **Observer:** Jerry Ingram (CONTROL_THREAD).
* **Advisory non-Claude cross-check (`JAI::COUNCIL::ARCHITECT`, Gemini, address-only, read-only, not an observer):** verified the 7 staged P3-OPEN-2 files, Format 2.0 compliance, and 17/17 crosswalk against `0b251eee` (`PASS`; zero authority).
* **Drafting-seat checks (`JAI::COUNCIL::ARCHITECT:SUPPORT`, Claude, read-only, not an observer):** `2026-12-02T16:41Z` (latest): `HEAD` == `origin/main` == `0b251eee` on the CONTROL_THREAD workstation, `git status --short` empty; `git ls-remote` confirms origin `main` == `0b251eee` with no P3 branch. `2026-12-02T14:13Z`: the 3 P3-OPEN-1 blobs equal the bundle files byte-for-byte; in a scratch clone at `0b251eee`, `instantiate_p3.py package` followed by `validate-package-format-2.mjs --base-sha 0b251eee…` returns `PASS` (see the bundle's `07_verification/`). The open-PR count was not checked by this seat.
* **Timing (M-4).** `decided_at` / `opened_at_utc` `2026-12-02T13:40:00Z` is CONTROL_THREAD's ratification time, set after the CONTROL_THREAD preflight on the same base. The drafting-seat checks above ran later (14:13Z, 16:41Z) and only re-confirm that `origin/main` has stayed at `0b251eee` since then; they add no precondition the decision relied on. The opening takes effect at the CONTROL_THREAD merge of this record, which is after every check listed here.

Authority granted by this receipt beyond opening Q4M12Y26-P3 with Batch A bound: none.
