# Q4M12Y26-P3 A2 handle, PING, and writer identity bridge v0

The shared handle module implements `jai_handle/0.3.1-A1`. The portal and ledger use the same structural address parser. Neither parsing a handle nor resolving a registry entry grants authority.

## Grammar and compatibility

- Canonical handles use the three Candidate A1 tiers. Catalog checks, real calendar dates, sequence bounds, terminal status, epoch updates, and filename round-trips are covered by the conformance vectors. The dual-sequence form remains an explicit option.
- Structural address parsing accepts the existing six-block positional session IDs and the registered address-only labels. Format 2.0 receipt writers retain their positional session form. Canonical thread titles carry no declared model. Canonical epochs with `UNSPEC` or `UNKNOWN` do not satisfy the declared-instance check. Canonical handle parsing still rejects the `CONTROL_THREAD` sentinel. The packet adapter accepts it as an address.
- Parser error codes follow the reference vocabulary. The port uses errors without the Python diagnostic suffix and deterministic wire-seat lookup in the order provided by the caller. Dates with year zero and text ending in a newline are rejected.

## Read-only PING bridge

The 1.3 envelope is closed and retains its source protocol, message ID, timestamp, sender, addresses, quarantine posture, and authority constraints at validation. The adapter emits frozen `JAI::PING:1.1` observation packets for each `to` and `cc` address, using the caller's trusted base SHA. Source replies, PONGs, and RECEIPTs remain identified in the import result, including their independently checked reply references. The canonical packet contains only a read-only review scope. The existing `JAI::PING/1.0` import remains available.

The bridge checks PONG sender-slot equality, registered addresses, and recipient disjointness. It hashes the full validated envelope with canonically sorted JSON keys, flags duplicate IDs with identical bytes after canonicalization, rejects conflicting digests, and requires reply and supersession references in the caller's observed ledger. Actor and message ID patterns require the true end of the string. Mutation language adds a warning and carries no execution authority.

## Signer enrollment and attestation

The writer registry binds agent principal, writer role, seat, and model family. The operator has no writer role, and address-only identities are rejected at writer and signer boundaries. Agent append requests use the registry at the pinned proposal base and the receipt ledger's existing compare-and-swap append. The seat CLI permits Builder and Verifier appends only.

The code ships with Jerry Ingram's signer list empty. CONTROL_THREAD enrollment adds the quoted SSH principal, matching registry fingerprint, and a SHA-256-bound, signed control-thread `005` in one commit. The validator verifies a signature against the exact allowed-signers row for the declared fingerprint. Key rotation requires two signed control-thread `B9-CLASS-005` receipts. One is signed by a key in the preceding `allowed_signers` set and authorizes the new `allowed_signers_sha256`. The newly enrolled key signs its own self-registration `005` for the same digest. Both signed receipts must land in the same commit (or squash commit) as the `config/identity/allowed_signers` update.

`ssh-keygen -Y sign` signs the exact **64 lowercase ASCII hex bytes** of `payload_sha256` (`attested_payload_hash` in the receipt), with **no trailing LF or CRLF**. Write the payload file using `printf '%s'` or `WriteAllBytes`. Never use `echo` for this payload because it can append a line ending and change the signed bytes.

On each validator invocation, OpenSSH capability is checked before records are read. Voluntary signatures in W1 are verified. The validator walks first-parent snapshots when attestation material exists. It binds key changes and mirror updates to their corresponding receipts, checks earlier moves against committed unsigned receipts, and compares the mirror with the independently derived value and governing receipt. Until a valid anchor exists, the derived value is null. Once the A2 acceptance receipt is committed, new governed `005/007/011` records require signatures even when their timestamps precede the anchor. If the comparison base contains the anchor, unsigned W1 records must already exist in that base. Public keys and the mirror are supplied later through the CONTROL_THREAD route.

## Chamber A source pins

These are lineage references from the A1 quarantine manifest and the routed A2 packet. No Format 2 `evidence` entry cites them.

| Reference | Version | Git blob | SHA-256 | Bytes |
| --- | --- | --- | --- | ---: |
| `track7-namespace-mailbox-v0.1.3/track7/jai_handle.py` | `jai_handle/0.3.1-A1` | `68910131f53f3d44684a404dc13113e6583f6c35` | `c988be3b5214bcceca87c2f1a99a35b9939ceae06a87ba3f5a739ed5f7735507` | 14036 |
| `track7-namespace-mailbox-v0.1.3/track7/jai_handle_v0_3.schema.json` | `urn:jai:handle:v0.3-a1` | `bf6545898baeb782909a5402e3d40626dcff10b7` | `89c2a3e117de7178f07a2dd59e2820deb40ee8a2153399b620fcc666a74e057e` | 4220 |
| `track7-namespace-mailbox-v0.1.3/docs/JAI_NAMESPACE_DRAFT_v0_3.md` | Exploration draft v0.3 | `8aed4822e5f00e5819d86be9be853513ac529aee` | `90fef7b2384f416af0c08d8a7103daabeceb32f34dc729fc4380172bc297d77e` | 24900 |
| `tracks1-6-fleet-final/track3/ping_lint.py` | Seat registry reference | `c7989fa442db1bbb128af832e9ecbd3bfca14a35` | `14bcc43e373e61e66ec050ac712cc333a8d51018b5594c93aefae802f07048ef` | 4010 |
| `tracks1-6-fleet-final/track3/jai_ping_v1_3.schema.json` | `urn:jai:ping:v1.3` | `4fdcd9e5da3daa0792fc38ad7dc1e0487b4223da` | `58d3cc0d2e67511d49b66d9bbdf852feb26c0f2b557bbf22463d7a2ea40905d2` | 10417 |

Seal object `1cd30c5fef54957c8b2c42e6de3c2402f68d4f24` names `chamber-a-7of7-seal`, commit `80999b4a697ecfcfed517b89cb49ef4dd0e9550e`. [A1 quarantine manifest](../../config/quarantine/chamber-a-7of7-seal-manifest-v0.json)
