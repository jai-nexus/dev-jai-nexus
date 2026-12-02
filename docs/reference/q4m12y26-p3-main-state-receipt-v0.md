# Q4M12Y26-P3 Main-State Receipt v0

> P3-OPEN-1 record. A documentary CONTROL_THREAD decision in `docs/reference/` (Git commit/blob-anchored, human-merged,
> unsigned, W1), not a ledger receipt: no `B9-CLASS-*` receipt can exist before P3-OPEN-2 commits `program.yaml` and
> `lanes/A1/contract.yaml`. Optional: after P3-OPEN-2, CONTROL_THREAD may mirror it as a `B9-CLASS-005` receipt on
> `A1/control-thread`. Drafted by `JAI::COUNCIL::ARCHITECT:SUPPORT` (Claude); observed by the observers named below.

| Field | Value |
| -- | -- |
| observed_at_utc | `2026-12-02T07:30:00Z` |
| origin/main | `fa0cee1e1a7b165c3d4968ab03ebca071074177a` |
| decision context | `CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-SCOPING-AND-ROLLING-OPENING-v0` (`docs/reference/q4m12y26-p3-program-scoping-decision-v0.md`) |

## Main state

| Field | Snapshot (recon 2026-12-01, read-only clone) | Observed `2026-12-02T07:30:00Z` |
| -- | -- | -- |
| origin/main commit | `fa0cee1e1a7b165c3d4968ab03ebca071074177a` | `fa0cee1e1a7b165c3d4968ab03ebca071074177a` (unchanged) |
| tree | `ee240d7355640b9b6883d05d9bca89dda114e9d3` | `ee240d7355640b9b6883d05d9bca89dda114e9d3` |
| `.nexus/motions` tree (invariant) | `efacb71341c16dd10da5de402721cbdf5a58f505` | `efacb71341c16dd10da5de402721cbdf5a58f505` (match) |
| `.nexus/context/package-format-2.schema.json` blob (invariant) | `71a01eeb7d21947d7756b7a576f27488a8371c07` | `71a01eeb7d21947d7756b7a576f27488a8371c07` (match) |
| Package Format 2 validator | `PASS` — 66 documents, 247 historical Motions, `ZERO_GATES_GRANTED` | `PASS`, 66 documents (see Basis) |
| ledger | 38 receipts in 24 streams; chains PASS | 38 / 24 |
| required suites | 42/42 (`control-plane-required-tests-v0.json`) | 42/42 (same commit; see Basis) |
| Q4M11Y26-P2 `program.yaml` | `status: CLOSED_ACCEPTED`, blob `9fd58165c2de7101f7ade6242358736748b9e201` | `CLOSED_ACCEPTED` / `9fd58165c2de7101f7ade6242358736748b9e201` |
| C4-007 (CONTROL_ACCEPTANCE) | git blob `2cc1c7ecb3dad2f2b32726aeaa56c2bacd0a10a6` @ `80c64affe18d1ee468281513239b85f0a46c410d` · ledger hash `3dd78860d806dc78b1e9d6a84c3f455275d09122bf34ddfdec85f5073c2c938e` | both confirmed |
| P2 closeout dossier | `docs/reference/q4m11y26-p2-c4-program-closeout-dossier-v0.md` — blob `77272622039fdc3423fe3921b855093a2ded9e85` @ `06e3b56c83140736e5f4caaa7caa1bbb8e516add`; `DOWNGRADE` → R3 `two-seat` | confirmed |
| active Program count | `0` | `0` |
| Layer 2 | `$0.00` | `$0.00` |
| branch table | `config/dispatch/q4m12y26-p3-c1-verdict-branch-table-v0.yaml` SHA-256 `4dcd6d1e11e5fb5088dcdf917b4f90bb0a98b14c0dfea0811c1b4adfb0dac026` | `4dcd6d1e11e5fb5088dcdf917b4f90bb0a98b14c0dfea0811c1b4adfb0dac026` (match; byte-immutable) |

## Opening-time confirmations (from the 17-item crosswalk)

| Crosswalk item | Confirmation | Observed `2026-12-02T07:30:00Z` |
| -- | -- | -- |
| O-1 | `.nexus/motions` tree unchanged (motion-0248 subtree `5082a21a…`) | `efacb71341c16dd10da5de402721cbdf5a58f505` |
| O-2 / O-4 | this receipt is fresh and cites `origin/main` | `2026-12-02T07:30:00Z` · `fa0cee1e1a7b165c3d4968ab03ebca071074177a` |
| O-7 | no unresolved blocker | none |
| O-8 | no stale or stacked work | `gh pr list` on `jai-nexus/dev-jai-nexus`: `0` open PRs. Local checkout clean at `fa0cee1e1a7b165c3d4968ab03ebca071074177a` on `main`; no active or stacked P3 branch, local or remote-tracking. Disclosed residue: 5 local P2 branches with no P3 content (`chore/q4m11y26-p2-c3-desktop-reseal`, `chore/q4m11y26-p2-c3-phase-b-lock`, `docs/q4m11y26-p2-c4-program-closeout-dossier`, `fix/q4m11y26-p2-c3b-squash-anchor`: their files are byte-identical on `main`; `feat/q4m11y26-p2-c3-phase-b-reveal`: one line in one file differs from `main`). They predate P3 and are not stacked under it |
| O-11 / P3-1 | P2 `CLOSED_ACCEPTED` | blob `9fd58165c2de7101f7ade6242358736748b9e201` |
| P3-2 | P2 packets cold-reconstruct | 15/15 (dossier at `fa0cee1e`) |
| P3-3 | required suites green | 42/42 |
| P3-4 | kernel artifact intact **and** effectiveness assessment provisional | F2-C documentary ruling `CT-DECISION-2026-12-02-M0248-Q4M12Y26-P3-F2-KERNEL-STATUS-RULING-v0` (`2026-12-02T07:30:00Z`, Jerry Ingram): code at `fa0cee1e` and 15/15 replays intact; `DOWNGRADE`, promotion withheld |
| receipt posture | P2 receipts are Git commit/blob-anchored, human-merged, unsigned | 38 receipts, 0 signed; P3-OPEN-1 records are documentary, unsigned, W1 |

## Basis

* **Observer:** Jerry Ingram (CONTROL_THREAD workstation preflight) + JAI::COUNCIL::ARCHITECT (Gemini, non-Claude cross-check).
* **Fixed by commit identity:** every tree, blob and file-content row follows from `origin/main == fa0cee1e1a7b165c3d4968ab03ebca071074177a`; the
  required-suite count is the value recorded at that same commit.
* **Drafting-seat cross-check (`JAI::COUNCIL::ARCHITECT:SUPPORT`, Claude, read-only, not an observer):** validator `PASS`
  (66 documents) on a read-only clone at `fa0cee1e`; on the CONTROL_THREAD workstation checkout, `HEAD`
  and `origin/main` (last fetch `2026-12-02T03:22:25Z`) both `fa0cee1e1a7b165c3d4968ab03ebca071074177a`, `git status --short` empty, branch residue as
  listed under O-8. The open-PR count was **not** independently checked by this seat (no GitHub API access); it rests on
  the CONTROL_THREAD preflight.

Authority granted by this receipt: none.
