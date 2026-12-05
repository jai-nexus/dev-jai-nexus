# Q4M12Y26-P3 B3 terminal approval gate

Run `node portal/scripts/jai-gate.mjs <lane> APPROVE|HOLD|REWORK` in an interactive terminal. Supply `--repository` for a local bare repository, `--branch` for its proposal ref, `--base` and `--head` for the full observed SHAs, `--key` for a local operator key path, and `--fingerprint` for its enrolled public SHA-256 fingerprint. Repeat `--evidence` with paths already committed on the pinned `main`.

The terminal prints the full receipt preview and the signing digest. The operator types the displayed decision, lane, and short digest to proceed. OpenSSH receives the key path directly and handles passphrase prompts. Node writes exactly 64 ASCII hex bytes to a temporary signing file and deletes the temporary payload and signature after attaching the proof.

| Decision | Receipt | Status | Rework delta |
| --- | --- | --- | ---: |
| APPROVE | 007 | ACCEPTED | 0 |
| HOLD | 005 | HOLD | 0 |
| REWORK | 005 | REWORK | 1 |

The receipt grants no execution authority. The existing ledger append validates the SSH signature against pinned enrollment and atomically compares both Git refs. The terminal performs no integration, push, or branch deletion. Agent and portal entry points have no signing route.

Supply `--clock-file` with the `founder_clock` object from B1 to record `MEASURED` and `SPOOL_INSTRUMENTED`. An omitted clock records `UNMEASURED` and `null`. A supplied clock must contain positive active time.

## C1 signed handoff

For C1 APPROVE, `--plan` names a regular JSON plan already bound to the pinned main tree. It must declare `seat_topology: two-seat` and a true `no_execution_guarantee`. Supply a B1 spool root and an existing mailbox using `--spool-root` and `--mailbox`.

After the signed 007 passes the ledger append, the gate prints and enqueues a canonical read-only B1 packet. Its opaque action-scope item is a base64url canonical JSON envelope containing the signed approval and exact plan source binding. The attestation binds the plan via the receipt evidence. The packet ID is derived from the signed receipt hash. A consumer must verify the attestation and replay the plan blob binding before treating the envelope as evidence. If enqueue fails after append, the printed packet can be retried as-is through B1. The packet carries zero execution and mutation authority.

B3 graduates no Chamber A artifact. The Council output gate remains outside the lane’s signing path.
