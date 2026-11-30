# B5 three-repo closeout reference

JAI-282 (`Q4M11Y26-P2:B5`, `motion-0248`) reconstructs the B2, B3 and B4 packet across three repositories and verifies that the parent consumes only accepted children. The `CONTROL_THREAD` adopted AUDITOR ruling `94fe17c7` for the standalone read-only harness, adversarial tests and this dossier. This route has zero product, UI, API or runtime code writes and USD 0.00 Layer 2 spend. [JAI-282 and the adopted ruling](https://linear.app/jai-nexus/issue/JAI-282/q4m11y26-p2b5-three-repo-packet-parent-and-45-minute-cold#comment-94fe17c7-3fa6-4f02-8f1d-292586796d3e)

| Frozen input | Git blob | Meaning |
| --- | --- | --- |
| B5 `contract.yaml` | `d442d31d6385c691a853ab8d802d03ffe38c258e` | Declares B2, B3 and B4 as dependencies |
| B5 `estimate.yaml` | `e9a236ec850ef38451be22370a6987b5fb7ef03f` | 20-minute planning prior |
| `amendment-01-q4m11y26-p2-scoping-and-format-2.yaml` | `b8557877d6fe978998beb08a078fac6394690cdc` | Governs Program scoping and Package Format 2 |

## Cold-reconstruction coordinates

| Lane | Repository | Recorded reconstruction tip | Evidence |
| --- | --- | --- | --- |
| B2 | `jai-nexus/dev-jai-nexus` | `e088cd730a95cd142507ccc0bb651cd2d57c39b9` | [Canonical fleet snapshot, PR #456](https://github.com/jai-nexus/dev-jai-nexus/pull/456). The builder cites export commit `29f5da39c0c6a8d4ac55ce6b5db96bea2bfe2e6c` and snapshot blob `232e8ad99768938bf46c6bea83e915e37bacc33f`. |
| B3 | `jai-nexus/orchestrator-nexus` | `b39a276626c0a83432a7e460006f7d0dc7e80181` | [Generated orchestrator fleet view, PR #126](https://github.com/jai-nexus/orchestrator-nexus/pull/126). |
| B4 | `jai-nexus/audit-nexus` | `292a1ad93f01966c566cde2a7e6864c66df9a79d` | [Audit input, ledger verification and stale audit cleanup, PR #78](https://github.com/jai-nexus/audit-nexus/pull/78). |

The JAI-282 reconstruction reported 23 verified receipts in nine streams. The pinned B5 validation base `1fdc54f160f9d1b8bf3acb443fba9ba7f2ba56bb` and the earlier `dev-jai-nexus` reconstruction tip share ledger tree `e6b2e624a03275ba273e6eb26929cbbe2d2ac3c6`. The records below are under `.nexus/ledger/corpus-v1/motion-0248/jai-five-slot-compounded-reasoning-shadow-kernel-v0/<lane>/<writer>/`. Hashes are B1's domain-separated SHA-256 receipt hashes. [JAI-282 cold-reconstruction report](https://linear.app/jai-nexus/issue/JAI-282/q4m11y26-p2b5-three-repo-packet-parent-and-45-minute-cold#comment-c8df7ff2-821f-4831-a6e8-8e5e86c25d12)

| Lane | Writer stream | B9 class | Receipt event ID | Receipt hash |
| --- | --- | --- | --- | --- |
| B2 | builder | 004 | `01M7ZW69QGMYM4K1RDTR3WFVRH` | `b45509fb3ff38b20d9dc82e5a301928151c7bd7d95a1f70d494aa4e7ad5c5a26` |
| B2 | control-thread | 007 | `01M805N458KZR7Q6EQ3A1HMHDK` | `3fde6959c4f4854fb57b922cc3f86d4abf4a1ce5848153cb044d7c97dab976b7` |
| B2 | control-thread | 008 | `01M806NYY8YGQV5HT6DVZG8EF0` | `4273e666bc0b52d0888a15b93726e2c91c559793abe81c37941312f8b7733e55` |
| B2 | verifier | 006 | `01M804XBVJWF0QTAHWSGJRF682` | `52405411cef186fb99236ed0f1732b1da832a3ed6594fb391083eac2e87479a6` |
| B2 | verifier | 004 | `01M805VBC8HYTE43P80J5MKE1Q` | `5b2448c820308853215899d7e648381e2e602f9d6cdf9f111a69210472ecd1b3` |
| B3 | builder | 004 | `01M8074SHR5WP5PKSEJNDDZNWC` | `d77ae28b0e2cf7cae565c60717fbe9ee6c5097cabfd20e9acd49c3eadddf9294` |
| B3 | control-thread | 007 | `01M807QD8817Q8MW3XRC8J14B0` | `57690aa9a1ac76e1eed76d84786c254377c21387bd3e915c73ba5ae95a93576c` |
| B3 | verifier | 006 | `01M807GZMART0MB9HVBM1WYK3T` | `1b9430948cebcd7509b28a1f998a602c1e33431c603341ef1010ea457fa6d514` |
| B4 | builder | 004 | `01M80DV9T0WV6JDSAFMZXQP4Q0` | `76a1f6a611c4e96b681b94c7c21c61c1c22e45d410a6da29a4ffcb761580c047` |
| B4 | control-thread | 005 | `01M809A0CR9T68C9R8B1CQA23M` | `b0bc0e7bdf927b69fd98e3b75e4ac305a6c8b83ab1d32af8f53b35d8cbf04e52` |
| B4 | control-thread | 005 | `01M809AQTRPWP9ZHEX6Z23FANM` | `ed26fd7c06843bc9123e7a0bab79e05261322e1551d4c8c805b77b9e5c65c933` |
| B4 | control-thread | 005 | `01M809AXP89JBCKQ6EQF7MZSWK` | `c159e81eaf8451e564a3426124b3b6cf982dac6d6707960ed240d1f5fa121943` |
| B4 | control-thread | 005 | `01M809BQ2R1JWBJ25S7AF12MM9` | `c3588a1f8f6945c388dabd87f81e1de6ab1735a11cb7d3c3e595907b64d45805` |
| B4 | control-thread | 005 | `01M809BYWR25TEGWFQXZH7N2E0` | `83934f913e99d828888d5620411890b8e235ba518d37e835031a70a795cc7865` |
| B4 | control-thread | 005 | `01M809CCJ8MXVTRQ75R6WC30S7` | `530ec74d5462ba3c65023deb196e9a68e58f4da7baa34300d3efe1754e8cb466` |
| B4 | control-thread | 005 | `01M809CPARCAATG92FNSDFV6HE` | `2196908d3e1cdc5a223360f9f3d5b1093a2e290ab219512cbedb883ca34c3719` |
| B4 | control-thread | 005 | `01M809D0387SWXZAJ1CTT84504` | `33df5245285f4e504758596a11b568204f39f2b2191741c3bc8b4d51a93f6fd2` |
| B4 | control-thread | 010 | `01M80CTD2GXJ6N8B2MN05N9NX2` | `b7a1d07cffd03024cdf36c7ecd6ea2188e574fd2f2683ce6b1ef3848e1dd4046` |
| B4 | control-thread | 010 | `01M80CWPA8NH6WED228PQSSH0G` | `4e773a29313572fdd97980b8c921a153663c21571cda16bd3a9e714179cc765f` |
| B4 | control-thread | 010 | `01M80CXKKR7QYZ72J64TEH8926` | `1425280a1d73be985a57145fb972d846c4db5f07ca396685d27d0e402b8d73e2` |
| B4 | control-thread | 005 | `01M80D3H28CZF5C1Z99NSN92YC` | `0545d2b5308aae01a3033221db71d453f7c3a0243459de275629b2163b369105` |
| B4 | control-thread | 007 | `01M80EFZXGHFP8PE2EZ092MRAN` | `a06784c34e287328d3582a632812791683c78f6778f66e98cc6ac379757bc5b2` |
| B4 | verifier | 006 | `01M80E4PPDHGZ16MACRYR2N3RQ` | `b1cd8b4fc6f5cf9cef55ba75ec96b9b6e031dc029c68a1acfa509e4041d50d8d` |

## Consumption barrier

- The harness takes a full Git commit SHA and a pinned parent contract blob. It parses the canonical Package Format 2 contract and reads its dependency list. It verifies each program ledger blob, canonical JSON bytes, B1 event schema, location, evidence bindings and contract-bound writer identity. It checks globally unique ULIDs, their encoded UTC timestamps and each stream's ordered B1 predecessor chain.
- Each required child needs a builder `004` with `DELIVERED`, an independent verifier `006` with `VERIFIED`, and a frozen human principal's `007` with `ACCEPTED`. Under SOD-001, the verifier principal and recognized model family must be distinct from the builder's. The latest human `007` must follow the delivery and verification, and the child's terminal posture must be `ACCEPTED`.
- The pinned base has zero B5 receipts and reports `ready_for_parent_receipts: true` because all three children pass. If any B5 receipt exists, every B5 receipt must be strictly later than every required child's human acceptance. Matching UTC milliseconds cannot establish cross-stream precedence from ULID entropy. A missing child acceptance or an early parent receipt fails with `B5_PREMATURE_PARENT_CONSUMPTION`.
- The integration test replays the pinned 23-receipt base and checks ledger files, index entries and Git refs for mutation. It also checks the committed candidate when it differs from the pinned base. The acceptance result records ledger evidence and grants no execution or human closeout authority.

## Post-merge closeout

1. After fresh-session blind verification and the separately authorized merge of this harness, route the VERIFIER's one-line manifest pin PR. Required suites move from 40 to 41.
2. After the pinned barrier passes, route B5's ledger receipts in a separate change. Replay the barrier on the receipt-bearing candidate before disposition. B5 closeout still requires an explicit CONTROL_THREAD decision accepting the evidence ceiling.

## Honest Founder Clock & Evidence Ceiling Disclosure

Historical B2-B4 receipts carry schema-mandated `observed_founder_minutes: 0` placeholders from the CRED-1 unmeasured period (`NOT_MEASURED`). The B2-B5 `<= 45` minute aggregate target is `UNEVALUABLE` (neither met nor overrun, never estimated or manufactured). The harness reports `HISTORICAL_UNMEASURED_CRED1` and `UNEVALUABLE_HISTORICAL_UNMEASURED`.

B5's own delta window began `2026-11-30T06:58:00Z` with explicit idle exclusion. Record the verified completion time, declared overnight operator idle intervals and active founder minutes. Include founder wait and rework within the measured window outside the declared exclusions. The completion time and measured minutes are pending.

C4's dossier must note Claude's multi-step involvement across B5 reconstruction, ruling `94fe17c7`, and fresh-session blind verification. The blind verification is a separate step and remains pending for this change.
