# Q4M12Y26-P3 B2 mock worktree runner

B2 admits a two-seat local fixture and leaves all live capabilities closed. The runner creates a fresh bare store, requires the pinned base to descend from the Format 2 historical baseline, and can deepen from an explicitly supplied local history source. The Builder runs on `jai/<program>/<lane>/build`. After the Builder's `004` is confirmed in the fixture ledger, the Verifier runs detached at the delivered head. The fixture receipt branch is never checked out. The A2 seat CLI enforces writer binding and validates both receipt commits.

The fixture is disposable. The runner removes the store and worktrees on exit and leaves the one-use confirmation marker in the state root. The `halt` command creates a persistent `HALTED` marker in the state root. The A3 manual inference gate is checked at preflight, before each mock subprocess, and before each receipt append.

## Preflight and KAC fit

B2 retains the admitted parts of `kac-evaluator-0.3.0` and its closed schema design. The TypeScript port uses canonical input digests, independently pinned evidence, closed records, exact UTC bounds, and an all-gates admission decision. KAC knowledge-claim rules for licensing, corpus overlap, supersession, and coverage manifests remain specific to that domain. The runner binds the ported rules to the operator gate model.

| Gate | Required evidence |
| --- | --- |
| SYN-GATE-001 | Bound operator, recent presence, and proof digest |
| SYN-GATE-002 | Exact route, repository, program, lane, base, and mock action |
| SYN-GATE-003 | Named doctrine digest and affirmative compatibility review |
| SYN-GATE-004 | Passing validation, reviewer, and artifact digest |
| SYN-GATE-005 | Action-bound CONTROL_THREAD decision digest |
| SYN-GATE-006 | Mock mode, zero spend, no live capability grants, and A3 kill-switch clearance |
| SYN-GATE-007 | Local-only scope, bounded timeout, pinned base, and disposable rollback |
| SYN-GATE-008 | Operator- and route-bound confirmation with expiry and replay protection |
| SYN-GATE-009 | Recovery owner, base restore point, and fixture removal |
| SYN-GATE-010 | Fixture audit sink and expected agent receipts with zero authority |

The temporary seat environment isolates HOME, USERPROFILE, and XDG configuration, excludes host credentials, and restricts Git to file transport. Process-level environment separation alone does not enforce host file permissions. Mock processes call the existing motion-kernel mock model slot through a fixed built-in program and return a closed output shape. Separate operating-system sandboxing remains necessary before running untrusted code.

Run the CLI with `mock-pair --root <fixture-state-directory> --plan-sha256 <independent-sha256>`. The directory contains the operator-reviewed `plan.json`, with `request` holding the local source, evidence, and the two unsigned fixture receipts, and `trusted` holding the bound scope and evidence pins. The CLI checks the plan digest against the independently supplied value. The `halt --root <fixture-state-directory>` command stops subsequent fixture actions.

## Chamber A lineage

The pinned `kac_evaluator.py` and `kac_v0_3.schema.json` are lineage references to the `chamber-a-7of7-seal` tag object `1cd30c5fef54957c8b2c42e6de3c2402f68d4f24`. The Python is not vendored. `council_output_gate/0.2` remains dormant.

| Artifact | Git blob | SHA-256 |
| --- | --- | --- |
| KAC evaluator | `ab7b371c85934e75fb939d43b801e9fa631925c7` | `9af1eaa363ac617b50267c0371a3116865e02a513166541d906daf357c7d111b` |
| KAC schema | `ef007b5b03f4698261a5be0ceb2366be8b9d6e19` | `0c79f8361917e35d8f73ca33bd09e4bed07e24484e0173938a81fde6f80fd2f4` |
