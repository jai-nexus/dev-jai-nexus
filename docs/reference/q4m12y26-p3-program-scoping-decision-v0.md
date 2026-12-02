# Q4M12Y26-P3 Program Scoping and Rolling Opening Decision v0

> P3-OPEN-1 record. Drafted by `JAI::COUNCIL::ARCHITECT:SUPPORT` (Claude) in candidate `Q4M12Y26-P3_sovereign_v1` against
> `dev-jai-nexus@fa0cee1e`; decision fields recorded by CONTROL_THREAD (Jerry Ingram). It is a documentary CONTROL_THREAD decision in `docs/reference/` (Git commit/blob-anchored, human-merged, unsigned, W1).
> It takes effect only when CONTROL_THREAD merges it to `main`; the drafting seat holds no authority.


## Decision identity

| Field | Value |
| -- | -- |
| decision_id | `CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-SCOPING-AND-ROLLING-OPENING-v0` |
| decision | `RATIFY` |
| decided_at | `2026-12-02T07:30:00Z` |
| recorded_by | CONTROL_THREAD (Jerry Ingram) |
| record form | documentary CONTROL_THREAD decision in `docs/reference/` (Git commit/blob-anchored, human-merged, unsigned, W1). Not a ledger receipt: no `B9-CLASS-*` receipt can exist before P3-OPEN-2 commits `program.yaml` and `lanes/A1/contract.yaml`. Optional: after P3-OPEN-2, CONTROL_THREAD may mirror this decision as a `B9-CLASS-005` ledger receipt on `A1/control-thread` |
| authority / principal | `VERIFIED_HUMAN_OPERATOR / CONTROL_THREAD` — Jerry Ingram |
| governing Motion | `corpus-v1/motion-0248`, Program sequence order 3 (`motion-0249` stays unallocated) |
| program | `Q4M12Y26-P3` · `jai-founder-developer-workflow-pilot-v0` · Founder Developer Workflow Pilot v0 |
| subtitle | Sovereign Worktree Spool & Chamber A Canonical Graduation |
| baseline | `dev-jai-nexus@fa0cee1e1a7b165c3d4968ab03ebca071074177a` — 66 Format 2 documents, 38 receipts / 24 streams, 42/42 required suites, Layer 2 `$0.00` |

## Predecessor and verdict (resolved)

Q4M11Y26-P2 is `CLOSED_ACCEPTED` on `main`. C4 recommended `DOWNGRADE` to the 2-Seat Baseline; overlays O1 (0/45
role-collapse diagnostics) and O2 (15/15 packet replays) are not triggered. Pre-registered branch table
`config/dispatch/q4m12y26-p3-c1-verdict-branch-table-v0.yaml` (SHA-256 `4dcd6d1e11e5fb5088dcdf917b4f90bb0a98b14c0dfea0811c1b4adfb0dac026`, frozen 2026-12-01T02:09:17Z) therefore resolves to **Rule R3 — `two-seat`**.
Five-slot and three-seat are unreachable in this Program.

| Name | Path | Commit | Git blob (Format 2 `evidence`) | JAI-RECEIPT-v1 ledger hash | Note |
| -- | -- | -- | -- | -- | -- |
| `p2_program` | `.nexus/programs/corpus-v1/motion-0248/jai-five-slot-compounded-reasoning-shadow-kernel-v0/program.yaml` | `fa0cee1e1a7b165c3d4968ab03ebca071074177a` | `9fd58165c2de7101f7ade6242358736748b9e201` | — (not a ledger receipt) | status: CLOSED_ACCEPTED (#476) |
| `p2_closeout` | `docs/reference/q4m11y26-p2-c4-program-closeout-dossier-v0.md` | `06e3b56c83140736e5f4caaa7caa1bbb8e516add` | `77272622039fdc3423fe3921b855093a2ded9e85` | — (not a ledger receipt) | C4 recommendation DOWNGRADE to the 2-Seat Baseline (#474) |
| `c3_score` | `portal/src/lib/controlPlane/motionKernel/c3-phase-b-score-report-v1.json` | `6fd7a050d8f8d742450b62f1c13b754142c905e6` | `d18de107d5edc1cc25d189f9a8409af2ae299aa7` | — (not a ledger receipt) | same blob as its last touch 6f2f91c857e2fd832bebe9ee23cde01945c33906 (#471) |
| `c4_007` | `.nexus/ledger/corpus-v1/motion-0248/jai-five-slot-compounded-reasoning-shadow-kernel-v0/C4/control-thread/20261202T005834783Z-01M8T45BCZ1NMCJDPJ64KBPYPR.json` | `80c64affe18d1ee468281513239b85f0a46c410d` | `2cc1c7ecb3dad2f2b32726aeaa56c2bacd0a10a6` | `3dd78860d806dc78b1e9d6a84c3f455275d09122bf34ddfdec85f5073c2c938e` | B9-CLASS-007 ACCEPTED (#475); 3dd78860… is the JAI-RECEIPT-v1 ledger hash, not a git blob |

For `c4_007`, Format 2 `evidence` binds the git blob `2cc1c7ecb3dad2f2b32726aeaa56c2bacd0a10a6` (commit
`80c64affe18d1ee468281513239b85f0a46c410d`); its JAI-RECEIPT-v1 ledger hash `3dd78860d806dc78b1e9d6a84c3f455275d09122bf34ddfdec85f5073c2c938e` is recorded alongside
for chain verification. The two values are different objects and must not be substituted for each other.

## motion-0248 opening crosswalk (17 items)

Sources at `fa0cee1e`: `.nexus/motions/motion-0248/motion.yaml` `opening_policy` (11 keys, O-1…O-11) and
`proposal.md` § Program 3 (6 prerequisites, P3-1…P3-6). Status values: `SATISFIED_AT_SNAPSHOT` (true at `fa0cee1e`,
re-confirmed in the main-state receipt), `SATISFIED_IN_P3_OPEN_1` (by a record in this P3-OPEN-1 commit), `BY_DESIGN`
(guaranteed by this package's structure), `RATIFIED` (written here, ratified by this decision, effective on merge),
`PENDING_P3_OPEN_2` (produced by the Opening commit), `SATISFIED_BY_CT_DOCUMENTARY_RULING`.

| # | motion-0248 item (verbatim key or text) | Evidence / where satisfied | Status |
| -- | -- | -- | -- |
| O-1 | `motion_0248_accepted_on_origin_main_required` | `.nexus/motions` tree `efacb71341c16dd10da5de402721cbdf5a58f505`; `motion-0248` subtree `5082a21a70175c70bfe95ed25e07cd8fcf687e7d` (historical, ratified) | SATISFIED_AT_SNAPSHOT |
| O-2 | `fresh_main_state_receipt_required` | `docs/reference/q4m12y26-p3-main-state-receipt-v0.md`, observed `2026-12-02T07:30:00Z` at `fa0cee1e1a7b165c3d4968ab03ebca071074177a` | SATISFIED_IN_P3_OPEN_1 |
| O-3 | `named_program_opening_receipt_required` | `docs/reference/q4m12y26-p3-program-opening-receipt-v0.md` | PENDING_P3_OPEN_2 |
| O-4 | `opening_receipt_origin_main_sha_required` | opening receipt cites a fresh `origin/main` SHA (observed `fa0cee1e1a7b165c3d4968ab03ebca071074177a`) | PENDING_P3_OPEN_2 |
| O-5 | `explicit_acceptance_and_exit_conditions_required` | per-lane checkable exit (lane briefs); Program exit = C3 closeout candidate + human decision | RATIFIED |
| O-6 | `explicit_scope_budget_credentials_rollback_and_non_authorizations_required` | scope: lane table; budget: L2 `USD 0.00`, four-layer rule; credentials: no seat or portal route holds a GitHub credential or signing path; rollback: disposable worktrees, `SUPERSEDED_UNEXECUTED`; hold/cancellation/NO_GO: null-result rule; non-authorizations below | RATIFIED |
| O-7 | `blocker_free_required` | snapshot: P2 closed, 0 open Programs, validator PASS | SATISFIED_AT_SNAPSHOT |
| O-8 | `stale_or_stacked_work_ambiguity_prohibited` | main-state receipt: `0` open PRs on `jai-nexus/dev-jai-nexus` (`gh pr list`, CONTROL_THREAD preflight); local checkout clean at `fa0cee1e1a7b165c3d4968ab03ebca071074177a`; no active or stacked P3 branches; P2 branch residue disclosed there | SATISFIED_IN_P3_OPEN_1 |
| O-9 | `opening_authorizes_batch_planning_only` | Opening binds Batch A only, `ZERO_LANE_EXECUTION_GATES_GRANTED` | BY_DESIGN |
| O-10 | `batch_and_lane_execution_requires_separate_control_thread_route` | universal no-authority clause; `bind-batch` per batch under its own route | BY_DESIGN |
| O-11 | `predecessor_state_required_for_programs_2_through_4: CLOSED_ACCEPTED` | P2 `program.yaml` blob `9fd58165…` @ `fa0cee1e…`; C4-007 (below) | SATISFIED_AT_SNAPSHOT |
| P3-1 | "Program 2 is `CLOSED_ACCEPTED`" | same as O-11 | SATISFIED_AT_SNAPSHOT |
| P3-2 | "the five-slot shadow kernel produced a reproducible, traceable packet" | dossier: 15/15 packets cold-reconstructed and matched; `c3_score` | SATISFIED_AT_SNAPSHOT |
| P3-3 | "required dissent, provenance, evidence, confidence, synthesis, failure, and authority tests passed" | 42/42 required suites; C1 seven-failure fixtures | SATISFIED_AT_SNAPSHOT |
| P3-4 | "a fresh main-state receipt confirms the kernel remains accepted" | **F2-C** documentary ruling (below); the main-state receipt confirms the kernel artifact is intact and its effectiveness assessment provisional | SATISFIED_BY_CT_DOCUMENTARY_RULING (F2-C — `CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-F2-KERNEL-STATUS-RULING-v0` — `2026-12-02T07:30:00Z` — Jerry Ingram) |
| P3-5 | "one low-risk founder developer workflow is explicitly selected" | § Selected workflow | RATIFIED |
| P3-6 | "measurement criteria include time to close, operator interactions, failures/retries, evidence quality, cost, rollback, and residual risk" | C2 preregistration (T1–T5) and per-case Decision Evidence Packets | RATIFIED |

### F2 — P2 `DOWNGRADE` vs the "kernel remains accepted" prerequisite (P3-4)

*Naming note: this is the P3 opening finding F2. It is unrelated to "F2 declared cross-family separation" in the P2 C4 dossier.*

**Facts at `fa0cee1e`.** P2 is `CLOSED_ACCEPTED` and its packets are reproducible (15/15). The C4 dossier recommends
`DOWNGRADE_5_TO_3_TO_2_SEATS` and says to "withhold promotion of the 5-Slot Shadow Kernel" (+0 additional critical defects;
founder-minute ratio 2.682884×).

| Reading | Meaning of "kernel remains accepted" | Effect on P3-4 | What it requires |
| -- | -- | -- | -- |
| F2-A artifact | the kernel is an accepted, reproducible P2 deliverable; `DOWNGRADE` governs only which configuration is used | SATISFIED once the main-state receipt confirms the kernel code and replays are intact | a documentary CONTROL_THREAD ruling adopting F2-A |
| F2-B operational | the kernel must be accepted for use; withheld promotion means it is not | NOT SATISFIED | a CONTROL_THREAD human amendment or superseding Motion (motion-0248: material change), recorded as a documentary CONTROL_THREAD decision; the amendment profile is P2-locked |
| F2-C provisional | the kernel artifact is intact and accepted as a P2 deliverable; its five-slot *effectiveness* is provisional, pending a later multi-model benchmark (`AI \| JAI::AGENT::ATLAS \| JAI::DEV::BUILDER`, L1–L4) reserved for Q4M12Y26-P4 | SATISFIED as "artifact intact, assessment provisional" once the main-state receipt confirms both | an explicit documentary CONTROL_THREAD ruling by Jerry Ingram adopting F2-C |

**F2 ruling (documentary).**

| Field | Value |
| -- | -- |
| decision_id | `CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-F2-KERNEL-STATUS-RULING-v0` |
| reading adopted | **F2-C provisional**: the kernel artifact is intact and accepted as a P2 deliverable; its five-slot effectiveness is provisional, pending the multi-model / `JAI::AGENT::ATLAS` / `JAI::DEV::BUILDER` benchmark reserved for Q4M12Y26-P4 |
| effect | P3-4 `SATISFIED_BY_CT_DOCUMENTARY_RULING`; P3 runs R3 `two-seat`; promotion of the 5-Slot Shadow Kernel stays withheld |
| decided_at | `2026-12-02T07:30:00Z` |
| decided_by | Jerry Ingram (CONTROL_THREAD) |
| record form | documentary CONTROL_THREAD decision in `docs/reference/` (Git commit/blob-anchored, human-merged, unsigned, W1); carried in this P3-OPEN-1 record. Optional post-P3-OPEN-2 `B9-CLASS-005` ledger mirror on `A1/control-thread` |

No other CONTROL_THREAD authority or permission is inferred from this ruling, from any seat, or from silence.

**Decision-id convention.** Every Q4M12Y26-P3 decision id follows `CT-DECISION-YYYY-MM-DD-M0248-Q4M12Y26-P3-{SUBJECT}-v0`. The
date is the UTC date of the record's own time: `timestamp` for a ledger receipt, `decided_at` for a documentary decision
(a time after 23:59:59Z takes the next UTC date). The rule applies prospectively from Q4M12Y26-P3; historical ids (P1, P2 and
earlier) are not re-dated, renamed or re-validated against it.

## Selected workflow

Lane execution relay, two-seat: Builder → independent Verifier → CONTROL_THREAD gate. In P2 each hop crossed the
founder's clipboard and receipts were transcribed by one writer. This Program replaces the clipboard with a local
writer-locked spool, isolated worktrees and terminal-signed control receipts, and adds LOCAL_DEV_ONLY portal wiring (B4).

## Rolling-wave opening

The Opening binds **Batch A only** (A1, A2) in valid Format 2.0. A1 lands Format 2.1. Later batches are bound by
separate CONTROL_THREAD routes using `instantiate_p3.py bind-batch`. An unexecuted bound lane may be superseded
(`SUPERSEDED_UNEXECUTED`, zero receipts of any class); committed contract and estimate files are never edited.

| Batch | Wave | Lane | Title | Write repo | depends_on | Prior | Priority | Binding |
| -- | -- | -- | -- | -- | -- | -- | -- | -- |
| A | A-A | A1 | Chamber A Quarantine Pin and Package Format 2.1 Sovereign Schema Amendment | `dev-jai-nexus` | — | 60 | 1 Urgent | Opening (Format 2.0) |
| A | A-B | A2 | Canonical jai_handle 0.3.1-A1, JAI::PING v1.3 Bridge and Cross-Repo Writer Identity Registry | `dev-jai-nexus` | A1 | 60 | 2 High | Opening (Format 2.0) |
| B | B-A | B1 | Atomic Writer-Locked Local Spool (~/.jai-spool) and Ledger Receipt Emission Bridge | `dev-jai-nexus` | A1, A2 | 60 | 2 High | `bind-batch --batch B` |
| B | B-A | B2 | Isolated Git-Worktree Two-Seat Runner with SOD-001 and Ten-Gate Preflight | `dev-jai-nexus` | A1, A2 | 75 | 2 High | `bind-batch --batch B` |
| B | B-B | B3 | CONTROL_THREAD Terminal Approval Gate with Signed B9-CLASS-005/007 Receipts | `dev-jai-nexus` | A1, A2, B1 | 45 | 2 High | `bind-batch --batch B` |
| B | B-C | B4 | LOCAL_DEV_ONLY Wave B Wiring: /operator/grid, Branch File/Diff Editor and JAI-IDE Worktree Launcher | `dev-jai-nexus` | B1, B2, B3 | 60 | 2 High | `bind-batch --batch B` |
| C | C-A | C1 | Verdict-Bound Two-Seat Dispatch Planner (R3 Resolved) | `orchestrator-nexus` | A2, B2 | 30 | 3 Medium | `bind-batch --batch C` |
| C | C-B | C2 | Pre-Registered Two-Seat Founder Workflow Comparison (Clipboard vs Spool) | `dev-jai-nexus` | B1, B2, B3, C1 | 150 | 2 High | `bind-batch --batch C` |
| C | C-C | C3 | Independent Cold Reconstruction, Threshold Adjudication and Closeout Candidate | `audit-nexus` | A1, A2, B1, B2, B3, B4, C1, C2 | 45 | 3 Medium | `bind-batch --batch C` |
| | | **9** | | | **25 edges** | **585** | | |

Sum of frozen priors: **585** founder minutes (each prior is frozen when its batch is bound).

**Interim coverage rule (until A1 enforces Format 2.1).** Every lane contract under `jai-founder-developer-workflow-pilot-v0` must be listed in
`batches.yaml` **or** carry a lineage record (interim: `docs/reference/q4m12y26-p3-lane-lineage-v0.json`; from 2.1: `lanes/{lane}/lineage.yaml`). The 2.0
validator does not check this (an unbatched, lineage-free contract passes), so `instantiate_p3.py` enforces it until A1
adds the rule to the validator.

## B4 fence and P4 reservation

B4 is `LOCAL_DEV_ONLY`: dev build, `JAI_LOCAL_DEV_ONLY=1`, loopback peer and a CONTROL_THREAD session are all required;
no remote GitHub push/PR, no portal signing, no process spawn from HTTP routes. The three-arm
`AI | JAI::AGENT::ATLAS | JAI::DEV::BUILDER` (L1–L4) benchmark is reserved for Q4M12Y26-P4; C2 is a two-seat comparison only.

## Package format and address-only seats

* **Format.** Every document keeps the integer `package_format: 2`. Revision 2.1 lives in a new schema file
  `.nexus/context/package-format-2-1.schema.json` (`$id` `urn:jai-nexus:package-format:2:v1`); the 2.0 file (blob
  `71a01eeb7d21947d7756b7a576f27488a8371c07`) stays byte-identical. Optional `format_revision: "2.1"` metadata is allowed
  only after A1 lands 2.1 (the 2.0 schema rejects unknown keys). No string or decimal `package_format` value is used anywhere.
* **Address-only seats.** `VERIFIER:AUDITOR` (bare) and `JAI::COUNCIL::VERIFIER:AUDITOR`, `ARCHITECT:SUPPORT` (bare) and
  `JAI::COUNCIL::ARCHITECT:SUPPORT`, every `JAI::COUNCIL::*` seat and `JAI::AGENT::ATLAS` are addressing labels only. They may appear as PING `from`/`to`, but never as a lane `writers`
  entry, a ledger `principal_id`/`actor_id`, a registry writer role, or a signer. They carry no authority, no evidence class
  and no execution capability in P3.

## Receipt posture

Every P2 receipt, and every P3 receipt created before attestation takes effect, is **Git commit/blob-anchored,
human-merged and unsigned**. A hash proves integrity, not who decided. Nothing is signed retroactively. Attestation phases:

| Window | Control-thread receipts | How |
| -- | -- | -- |
| P3-OPEN-1 (this record, the F2 ruling, the main-state receipt) | not receipts: documentary, unsigned, W1 | `docs/reference/` documentary route |
| Opening → attestation anchor (derived: valid earlier-move CT `005`, else A2's signed control-thread `007`) | unsigned, disclosed | 2.0 / pre-anchor posture (includes A1's receipts and the D-9 ruling) |
| attestation anchor → B3 ACCEPTED | signed | manual `ssh-keygen -Y sign` procedure (Format 2.1 spec §5.2) |
| after B3 ACCEPTED | signed | `jai-gate` one-command signing; C2's unsigned-receipt failure rule applies from here |

## Sovereignty

The repository is canonical. No lane requires a Linear identifier or a `B9-CLASS-013` mirror; Linear is optional.

## Capability posture

Batches A and B: mock seats; every `SYN-CAP` CLOSED. C2 live window: time-boxed `SYN-CAP-001/002/003` (D-3) under
`B9-CLASS-012` receipts; `SYN-CAP-004..008` CLOSED. `JAI_MANUAL_INFERENCE_KILL_SWITCH` defaults `ON`. No seat or portal
route holds a GitHub credential or signing path.

## Null-result rule and cost

Preregistered null outcomes may close `CLOSED_ACCEPTED` by human disposition; `CLOSED_NO_GO` only for integrity,
authority or constitutional breach. `FOUR_LAYER_COST_RULE_2026-11-19`; Layer 2 authorized `USD 0.00`; layers never summed.

## Non-authorizations

No lane execution gate is granted by this record. No T1, `SYN-CAP-004+`, paid API, database, network listener, public
API/SDK, new repository, Council UI, operational agent voting, `.jai` parser or Pulse. Chamber A artifacts are lineage,
never evidence.

## Ratification

```text
decision_id:  CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-SCOPING-AND-ROLLING-OPENING-v0
decision:     RATIFY
decided_at:   2026-12-02T07:30:00Z
recorded_by:  CONTROL_THREAD (Jerry Ingram)
record form:  documentary CONTROL_THREAD decision in docs/reference/
              (Git commit/blob-anchored, human-merged, unsigned, W1)
ledger:       none before P3-OPEN-2; optional B9-CLASS-005 mirror on A1/control-thread afterwards
```
