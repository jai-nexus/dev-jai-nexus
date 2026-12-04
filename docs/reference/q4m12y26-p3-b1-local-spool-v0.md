# Q4M12Y26-P3 B1 local spool v0

The T0 spool defaults to `~/.jai-spool`. Each named mailbox has a local append-only history of enqueued, opened, decided, and dead-letter events. Use a mailbox per delivery context and supply the current base, reply reference, and attested recipient from the operator’s trusted context. Claiming a shared mailbox with a different attested recipient dead-letters a unicast packet addressed to another instance as `INVALID_PACKET`. Packet addresses and journal entries confer zero execution authority.

## Local operation

Run `node portal/scripts/jai-spool/jai-spool.mjs` with a command. `--root` selects an alternate local location. The root may be inside a Git working tree only when its directory is ignored and contains zero tracked files.

| Command | Arguments |
| --- | --- |
| `init` | `--mailbox <name>` |
| `enqueue` | `--mailbox <name> --base <sha> --packet <file>` |
| `claim` | `--mailbox <name> --base <sha>` |
| `decide` | `--mailbox <name> --id <packet-id>` |
| `inspect` | `--mailbox <name> [--journal-head <hash-or-none>]` |
| `receipt` | `--mailbox <name> --id <packet-id> --repository <local-bare-repo> --branch <proposal> --base <sha> --head <sha> --role <builder-or-verifier> --principal <principal> --actor <actor> --file <receipt-json>` |
| `halt` | No mailbox argument. Writes the root-wide `HALTED` marker. |

`enqueue` and `claim` also accept `--reply-to` for PONG and `--recipient` for instance unicast. A stale packet becomes a dead letter when claimed. Repeating an identical packet ID returns the existing entry. Reusing it for a different packet fails. `decide` returns the UTC timestamps recorded by claim and decision as a `SPOOL_INSTRUMENTED` clock. It reports the observed window and leaves receipt authoring and founder-minute accounting to the caller.

Initialization, inspection, and halting remain available when `JAI_MANUAL_INFERENCE_KILL_SWITCH` is on. Mutating packet operations and receipt delegation require an explicit `OFF` and a root without a halt marker. `--mode T1` is rejected. To resume a halted spool, the local operator removes the marker while all spool clients are stopped.

## Durability and receipt boundary

A JSONL snapshot contains hash-linked events and a footer that binds the expected head and event count. Publish the complete replacement with an exclusive temporary file, file flush, atomic rename in the same directory, and directory flush. Linux uses Node’s filesystem API. Windows uses a local PowerShell worker to flush an actual Win32 directory handle. Retries after a crash can observe either the old or the full new snapshot. A pinned external head additionally detects replacement by another internally consistent history. Git and ratified decisions remain the canonical records.

A mailbox writer uses an exclusive lock containing hostname, PID, and ULID. Recovery removes a same-host owner only when the operating system reports that its PID no longer exists. A second exclusive recovery lock serializes reclamation. Foreign, malformed, or unverifiable ownership fails closed. If an interrupted initialization or recovery leaves a lock that cannot be safely reclaimed, stop all spool clients and inspect the directory and recorded ownership before attempting offline repair.

Receipt delegation requires an explicitly addressed, decided packet and a matching base and seat. The caller supplies the unsigned 2.1 Builder `004` or Verifier `006` and the expected Git refs. The spool passes the event to `portal/scripts/jai-receipt.mjs append`, which resolves the registry, validates Format 2, and appends by compare-and-swap to a local bare proposal branch. This command does not dispatch a model, push a branch, or assert human approval.

## Verification

The B1 suite exercises 22 tests, including eight regressions for the verifier’s guard mutants. The scripted mutation checks cover 131 mutants across the original candidate and this rework, with 131 killed and zero survivors. The rework leaves the production source bytes identical to the original candidate.

## Chamber A lineage

These are reference pins from `chamber-a-7of7-seal`, tag object `1cd30c5fef54957c8b2c42e6de3c2402f68d4f24` and commit `80999b4a697ecfcfed517b89cb49ef4dd0e9550e`. The TypeScript implementation derives local delivery and projection behavior from these references. The pins are lineage only.

| Artifact | Git blob | SHA-256 | Bytes |
| --- | --- | --- | ---: |
| `jai_mailbox.py` | `61a0fa96581fc5f7db6dc49a8a0a8cda6be7c4fe` | `593033a54ac25a318e0bbe630163f84bf6c77104902403eefbdb8d3ed42be7d7` | 23197 |
| `jai_mailbox_v0_1.schema.json` | `5da2fa1ac6b58651dc93e947d95f33ac12a3c654` | `2684d56817a8fa766f07a187dd0695b761c5d561ab7a4a5e4cf5c8aa53f50180` | 4197 |
| `workspace_state_reducer.py` | `3d1cd31f75d8f25d289475ad9e5abce39c0dec6f` | `742ab7c8be0833505aa4d27eb41ecc377d08f7b0941460c0f5258758c140d7ab` | 29890 |
| `workspace_event_v0_3.schema.json` | `b552203f1a7812ad9a8c00ffd4a5d023a7f7ee99` | `d98bf79a5ad54e5d209e1d8bfcf2704f4689d8955a9f151ec980e1edc8702d73` | 12251 |
