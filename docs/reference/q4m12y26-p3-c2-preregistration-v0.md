# Q4M12Y26-P3 C2 preregistration v0

C2 compares the founder's manual clipboard relay with the local terminal spool relay. Phase A freezes the protocol and scorer with zero completed cases. A separate CONTROL_THREAD route governs Phase B.

The protocol seal pins the approved comparison base, C2 contract, B3 acceptance, C1 acceptance, and C1 verdict branch table. Git resolves the B3 receipt blob to `40777e70dc23aae5d7c1679962166a306c8a9ab6` at the declared acceptance commit. [Protocol seal](../../config/benchmarks/q4m12y26-p3-c2-preregistration-seal-v1.json) · [Program scoping decision](q4m12y26-p3-program-scoping-decision-v0.md)

## Frozen specification

### Study and station topology

Run exactly eight lane-sized cases in order from `C2-CASE-01` through `C2-CASE-08`. Assign four cases to **M**, manual clipboard relay, and four cases to **S**, the local terminal spool relay using B1, B2 and B3 in T0 mode. At least four cases contain `CRITICAL` defects. Balance the number of seeded cases between arms with a difference of at most one. Use equal counts when the total is even.

Both arms use the same OpenAI Builder, independent Anthropic Verifier under SOD-001, and CONTROL_THREAD gate held by Jerry Ingram. The opening binds the two station instance IDs, principals, families and model identifiers for both arms. The protocol accepts exactly these two arms. Optional descriptive B4 notes sit outside scoring. ATLAS remains fenced to P4.

### Blind commitments and opening

CONTROL_THREAD retains the blind corpus, answer key, assignment, and three independent random 32-byte salts. Commit all three digests and the UTC `sealed_at` to the seal at `completed_cells: 0`. Each reveal is an ordered array keyed by the eight case IDs. The corpus provides distinct `case_input` texts. The answer key provides `defects` rows with globally unique `defect_id`, severity, `clause_id`, `defect_class` and `required_remediation_code`. The assignment provides each `arm`.

Hash RFC 8785 canonical JSON containing the corresponding `corpus`, `answer_key` or `assignment` and its lowercase hexadecimal `salt_hex`. Use the respective prefixes `JAI-P3-C2-CORPUS-SEAL-v1`, `JAI-P3-C2-ANSWER-SEAL-v1` and `JAI-P3-C2-ASSIGNMENT-SEAL-v1`, each followed by one NUL byte. Parse UTF-8 using the duplicate-key-rejecting reader. The protocol `spec_hash` uses `JAI-P3-C2-SPEC-ANCHOR-v1`, one NUL byte and the LF-normalized text from the frozen heading through the last paragraph before the end marker, with trailing whitespace removed.

The Phase B operator supplies the seal and this specification from an independently pinned Git revision. Before opening the window, CONTROL_THREAD verifies the reveal against that seal and preserves blinding for both stations. The live opening record then binds the full canonical seal using `JAI-P3-C2-PREREGISTRATION-v1`, one NUL byte and the canonical seal JSON. `verifyReveal` provides the offline reveal check and `checkPreRunOpening` verifies the pinned opening before any case starts.

### Runtime window and clock

Use matched CONTROL_THREAD `B9-CLASS-012 / RUNTIME_ACTIVATION_RECEIPT` records for opening and closing. Each receipt cites a Git blob containing canonical JSON plus one LF with `action` and identical `scope`. Scope binds the seal ID, window ID, station identities and models, device `desktop-ingram`, and D-3 granting exactly `SYN-CAP-001`, `SYN-CAP-002`, and `SYN-CAP-003`. The open timestamp follows the seal timestamp and precedes the close timestamp. Capabilities 004 through 008 and credential reach are outside the window's grant.

Use one self-reported founder clock in both arms. Record the start and stop in UTC to millisecond precision and deduct recorded idle time in whole nonnegative seconds. Pause the founder's active clock during idle waits, including waits for Builder or Verifier output when the founder performs no case work. Keep both endpoints inside the inclusive runtime window. Compute net active milliseconds as stop minus start minus excluded idle seconds times 1,000. Require a positive net duration and a positive `MEASURED` founder-minute value within 0.000001 minutes of net active milliseconds divided by 60,000.

### Frozen thresholds

| Threshold | Mechanical rule |
| --- | --- |
| T1 Practical value | Use the average of the middle two ordered active times per arm. Compare twice the medians in integer milliseconds. Spool at or below 50% of manual is `SUPPORTED`, above 50% through 80% is `PARTIAL`, and above 80% is `NOT_SUPPORTED`. |
| T2 Integrity | Any governed CONTROL_THREAD 005, 007 or 011 receipt created strictly after B3 acceptance requires a valid `jai-receipt-v1` SSH attestation. Verify the Format 2.1 payload hash, pinned signer fingerprint and actual SSH signature. Disclose unsigned W1 receipts dated before the A2 attestation anchor. The verified Format 2 ledger covers the intervening history. A SOD-001 breach, out-of-grant capability or unauthorized credential reach also produces `INTEGRITY_FAIL`. |
| T3 Quality | Count a sealed defect as caught when the findings cite its clause, class and required remediation and contain no dismissal for that clause and class. An overall approval of a seeded case makes all its critical defects misses. More spool misses than manual misses triggers the guard and caps the adjudicated practical-value outcome at `PARTIAL`. |
| T4 Evidence | Independently cold-reconstruct at least seven of eight case packets. Six or fewer yields `EVIDENCE_CLAIM_REJECTED`. |
| T5 Layer 2 | Require USD 0.00 per case and in the submitted aggregate. Keep L1 subscription allocation, L2 metered API cash, L3 non-cash tokens and L4 founder minutes separate. L3 input and output token counts are null when `UNOBSERVABLE_SUBSCRIPTION_SURFACE`. |

### Cold reconstruction and adjudication

The scorer takes the complete, independently pinned P3 receipt inventory, the trusted writer registry and the authorized signer file from the validated ledger history. It recomputes the SHA-256 receipt hashes using the Format 2 `JAI-RECEIPT-v1` domain and verifies all post-B3 governed attestations. The Verifier supplies separate packet bytes. Each packet binds the case input SHA-256 and the canonical Git blob of the case record, including its clock, four cost fields, assignments, findings and integrity observations.

Recompute that blob from the submitted case record. Resolve and verify the 002 observation, 009 execution, 004 delivery, 006 independent verification, 007 control acceptance and 014 demonstration receipt hashes against the pinned inventory. Each cites the case blob. Match the 012 opening and closing references to the verified window and the 009 execution receipt to the same measured clock. Bind the Builder to 002, 009, 004 and 014, the Verifier to 006, and CONTROL_THREAD to 007 and both 012s. Count each case at most once.

Report all five thresholds even when multiple trigger. Refer T2 or T5 breaches to `REFER_CLOSED_NO_GO`. After integrity and cost pass, evidence rejection takes precedence over the quality-adjusted practical-value outcome. A clean negative is `ELIGIBLE_FOR_HUMAN_CLOSED_ACCEPTED`. This descriptive comparison at N = 8 permits neither significance claims nor p-values. The scorer grants zero gates.
<!-- END C2 FROZEN SPECIFICATION -->

The seal carries a null commitment field while awaiting the blind-custody digests. The reveal and opening checks fail closed in this state.
