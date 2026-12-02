# Q4M11Y26-P2 C4 Program closeout dossier

**JAI-287 · motion-0248 · B9-CLASS-004 Builder candidate · ZERO_GATES_GRANTED · `authority_granted: false`**

**Recommendation for human decision:** `DOWNGRADE` to the 2-Seat Baseline and adopt candidate Program disposition `CLOSED_ACCEPTED` after independent C4 verification and explicit CONTROL_THREAD acceptance. The five-slot default lacks a measured quality advantage. The verified-input Builder replay supports a valid preregistered null result. The canonical Program status is **OPEN**. [C4 opening route](https://linear.app/jai-nexus/issue/JAI-287/q4m11y26-p2c4-independent-cold-reconstruction-threshold-adjudication#comment-88e01e19-3dd1-4c6b-ae70-91d398c95587)

## Evidence cutoff and lane inventory

The cutoff is `jai-nexus/dev-jai-nexus@c67936961dcb37f3032cfe37cd71a7c73fad4b06`, tree `3c30e43ab2fe62a14fac4e36d667de529e17f23a`, parent `6fd7a050d8f8d742450b62f1c13b754142c905e6`. PR #473 pinned the 42nd control-plane suite and added the nine Batch C receipts. The manifest blob is `b22a5bfacca68340504479cabecda39555166a6e`. The ledger tree is `30b884b92620d08d744c75114aba8ce526dca3b3`, containing 35 receipts in 21 lane/writer streams. [PR #473](https://github.com/jai-nexus/dev-jai-nexus/pull/473)

Motion-0248 Amendment 01 has blob `b8557877d6fe978998beb08a078fac6394690cdc`. PR #445 integrated Format 2 at `4cda370b26039a90cedd82fa313de5e67ee0908b`, #446 integrated CI at `3ac8e9b0974a85ac953c6cf6a9a86aef0e99c467`, and #447 opened P2 on `c0921ce771adece93c340f64605df77945cc467e`. The 12 lane contracts and estimates resolve from that Program package lineage. C4 depends directly on A2, B1, C1, C2 and C3. B5's separate evidence ceiling is carried into whole-Program adjudication. [Main-state receipt](q4m11y26-p2-main-state-receipt-v0.md) · [Program opening](q4m11y26-p2-program-opening-receipt-v0.md) · [Program package](../../.nexus/programs/corpus-v1/motion-0248/jai-five-slot-compounded-reasoning-shadow-kernel-v0/program.yaml)

| Lane | Mirror | Integrated commits at cutoff | Contract blob | Estimate blob | Prior min | Observed founder min | Receipts |
| --- | --- | --- | --- | --- | ---: | --- | ---: |
| A1 | JAI-275 | [#448](https://github.com/jai-nexus/dev-jai-nexus/pull/448) `1c5b0833b1194d2d1112f2fa61f6f70865072424` | `4783ed035d420e46d08ce2696beadb794133f778` | `4cdd78e81e0ce14d727f7223ce1bffde6b21e12c` | 45 | Uninstrumented | 0 |
| A2 | JAI-276 | [#449](https://github.com/jai-nexus/dev-jai-nexus/pull/449) `002a2f7256c593d57a7840066cb4b5010a2b14a2` | `bdcd256a6dfccc9bc731556326e7dc18a330ec7c` | `fb8421b01cd839364533c25e78785c6912c22cfa` | 45 | Uninstrumented | 0 |
| A3 | JAI-277 | [#450](https://github.com/jai-nexus/dev-jai-nexus/pull/450) `5189469e500aa0346fc33cd4f89c139b21c975cb`<br>[#451](https://github.com/jai-nexus/dev-jai-nexus/pull/451) `7ce8f669aa5a03650a341944de9a39f046093149`<br>[#452](https://github.com/jai-nexus/dev-jai-nexus/pull/452) `cef4863e7ded74059b5c5341d39bdfc53098bcdc`<br>[#453](https://github.com/jai-nexus/dev-jai-nexus/pull/453) `710665257d49893ab551372d09e5f51092b9af7b` | `564326e3e5d06c3ead1d29b244a14f000eb7f9be` | `005b2cd0e2cb9684a4d07484ec44a26fbb38b7a1` | 45 | Uninstrumented | 0 |
| B1 | JAI-278 | [#454](https://github.com/jai-nexus/dev-jai-nexus/pull/454) `f6b2453fdd918e60b8c9d69010a7485ba8ab8ec1`<br>[#455](https://github.com/jai-nexus/dev-jai-nexus/pull/455) `b45ed81a46ea15008f84c3bfa35a5930b8291496` | `769204b5e49d401485006b31a87cc3610daca90f` | `f5ca0ffe8f7f2caef3b743b2268084525a85c4a3` | 60 | Uninstrumented | 0 |
| B2 | JAI-279 | [#456](https://github.com/jai-nexus/dev-jai-nexus/pull/456) `29f5da39c0c6a8d4ac55ce6b5db96bea2bfe2e6c`<br>[#457](https://github.com/jai-nexus/dev-jai-nexus/pull/457) `ddacb6f6ab3aff876e4b495a4843d09cf35aec68`<br>[#458](https://github.com/jai-nexus/dev-jai-nexus/pull/458) `e088cd730a95cd142507ccc0bb651cd2d57c39b9` | `43487cb7c6d28263608a8cf361525efc06868e4c` | `0cdd519cf9d7e68cab4b9735ddb00bac1bc1e53c` | 35 | `HISTORICAL_UNMEASURED_CRED1` | 5 |
| B3 | JAI-280 | [#126](https://github.com/jai-nexus/orchestrator-nexus/pull/126) `b39a276626c0a83432a7e460006f7d0dc7e80181`<br>Ledger [#458](https://github.com/jai-nexus/dev-jai-nexus/pull/458) `e088cd730a95cd142507ccc0bb651cd2d57c39b9` | `80a08b3b50a1f58295accbd88a54814634c2bacd` | `a5a74209243e98ed41210b7913162294319b5556` | 30 | `HISTORICAL_UNMEASURED_CRED1` | 3 |
| B4 | JAI-281 | [#78](https://github.com/jai-nexus/audit-nexus/pull/78) `292a1ad93f01966c566cde2a7e6864c66df9a79d`<br>Ledger [#458](https://github.com/jai-nexus/dev-jai-nexus/pull/458) `e088cd730a95cd142507ccc0bb651cd2d57c39b9` | `a66ad9c29a59d0f6c2069fe51ce64d6eab0f6ad8` | `90e9ff4ff548b390479b28c2721aaa661f434d94` | 30 | `HISTORICAL_UNMEASURED_CRED1` | 15 |
| B5 | JAI-282 | [#466](https://github.com/jai-nexus/dev-jai-nexus/pull/466) `4a676dc202a22632932c4fa632352cc45f31ce8e`<br>[#467](https://github.com/jai-nexus/dev-jai-nexus/pull/467) `08a2f01db5bfb68c0047457a08d0fb6aed789866`<br>[#468](https://github.com/jai-nexus/dev-jai-nexus/pull/468) `66d7e91a0500c604f3eafc485270ec743e35182c` | `d442d31d6385c691a853ab8d802d03ffe38c258e` | `e9a236ec850ef38451be22370a6987b5fb7ef03f` | 20 | 45 measured | 3 |
| C1 | JAI-283 | [#459](https://github.com/jai-nexus/dev-jai-nexus/pull/459) `3d28e2121a355327ec5a08d7d289149ebeb30533`<br>[#460](https://github.com/jai-nexus/dev-jai-nexus/pull/460) `15e2cc02a4ea3bdbd3c6e1123e822533b9bc5e31`<br>[#473](https://github.com/jai-nexus/dev-jai-nexus/pull/473) `c67936961dcb37f3032cfe37cd71a7c73fad4b06` | `d927ec055639e5aa7e290e639f5ab570ca812ff2` | `afc65980899c1550a907b8d615785c21e2d33254` | 45 | `HISTORICAL_UNMEASURED_CRED1` | 3 |
| C2 | JAI-285 | [#461](https://github.com/jai-nexus/dev-jai-nexus/pull/461) `7d0d628ae9784e11d43d984a932d80db44aa4c89`<br>[#462](https://github.com/jai-nexus/dev-jai-nexus/pull/462) `cffbe25c09f4612bf931cc76aca5726536b646c4`<br>[#473](https://github.com/jai-nexus/dev-jai-nexus/pull/473) `c67936961dcb37f3032cfe37cd71a7c73fad4b06` | `d603f68fcd583c83db58d1ec582229807fffe61f` | `94e7972107d1a62eff1589d3225eea4b56aad40c` | 60 | `HISTORICAL_UNMEASURED_CRED1` | 3 |
| C3 | JAI-286 | [#463](https://github.com/jai-nexus/dev-jai-nexus/pull/463) `c2e73495a5795f9902fe94dffc3b4df6fcadd9f1`<br>[#464](https://github.com/jai-nexus/dev-jai-nexus/pull/464) `44c1149a660ab1fb577b4a765114d5a1b9173ef0`<br>[#465](https://github.com/jai-nexus/dev-jai-nexus/pull/465) `1fdc54f160f9d1b8bf3acb443fba9ba7f2ba56bb`<br>[#469](https://github.com/jai-nexus/dev-jai-nexus/pull/469) `5c1d67f8ec0e80bef9a8d8afcf7ad4d4a4f2fd37`<br>[#470](https://github.com/jai-nexus/dev-jai-nexus/pull/470) `76342cb5fc956cfe147a840cc68741860b214c7f`<br>[#471](https://github.com/jai-nexus/dev-jai-nexus/pull/471) `6f2f91c857e2fd832bebe9ee23cde01945c33906`<br>[#472](https://github.com/jai-nexus/dev-jai-nexus/pull/472) `6fd7a050d8f8d742450b62f1c13b754142c905e6`<br>[#473](https://github.com/jai-nexus/dev-jai-nexus/pull/473) `c67936961dcb37f3032cfe37cd71a7c73fad4b06` | `20ae7ea20a2d94197d975345325b0d74e4b87d24` | `edb03da29d452895c0730ed6835b05e762f4eeb5` | 60 | 56.633319 measured Phase B only | 3 |
| C4 | JAI-287 | Dossier candidate. Opening routed at `c67936961dcb37f3032cfe37cd71a7c73fad4b06` | `b07d1a9f4bfaf922cac8d8d0d7871f4e454f6c46` | `9712ebaec1c1ae9d5b775d0356175db3fa8382b0` | 50 | Pending separate accounting | 0 |
| Total | | | | | **525** | Two measured windows, incomplete Program clock | **35** |

The priors sum to A 135, B 175 and C 215 minutes. The observation column records measured windows where present. A1–B1 have no ledger clock instrumentation. For B2–B4 and C1–C2, receipt-field zeros are historical placeholders. B5 and C3 each also contain zero-valued receipt entries outside their measured time. C4 is a candidate with no ledger receipt at the cutoff.

B2, B3 and B4 each have builder delivery, cross-family verification and a human acceptance whose ordering passes the B5 barrier. The cross-repository coordinates are the B2 canonical fleet export on `dev-jai-nexus`, the generated fleet view on `orchestrator-nexus`, and the live audit input and replay on `audit-nexus`. The Builder checked the two external merge coordinates and the local ledger evidence. B3 content depth remains limited to merge lineage in the carry-in audit. The carry-in auditor did not recheck the legacy B4 branch `audit/monthly/2026-08`. Some earlier 006 IDs were relayed by CONTROL_THREAD. The current 35 receipt files were reread directly from the pinned tree. [B2 snapshot](q4m11y26-p2-b2-canonical-fleet-snapshot-export-v0.md) · [B5 reconstruction](q4m11y26-p2-b5-three-repo-closeout-v0.md) · [Carry-in audit](https://linear.app/jai-nexus/issue/JAI-287/q4m11y26-p2c4-independent-cold-reconstruction-threshold-adjudication#comment-0119c352-3624-4265-a786-f491fc3eec74)

B5 is `ACCEPTED` with the human-accepted clock ceiling. Replaying `verifyB5Consumption` on the cutoff verified all 35 receipts, found three B5 parent receipts and returned `parent_consumption_valid: true`. Each parent receipt follows every required child acceptance. The measured B5 delta is 45 active founder minutes. The B2–B5 aggregate target remains `UNEVALUABLE_HISTORICAL_UNMEASURED`. No technical B5 hold remains in the recorded disposition. [B5 acceptance mirror](https://linear.app/jai-nexus/issue/JAI-282/q4m11y26-p2b5-three-repo-packet-parent-and-45-minute-cold#comment-0b225e2c-2e0b-42c7-ae00-2fd77cc7e5d9)

### Ledger evidence and recomputed receipt hashes

The path root is `.nexus/ledger/corpus-v1/motion-0248/jai-five-slot-compounded-reasoning-shadow-kernel-v0/`. Resolve each row under its lane and stream by Event ID. For this table, the Builder read the Git blobs at the cutoff, checked canonical UTF-8 JSON plus one LF, and recomputed each SHA-256 using B1 `receiptHash`. Its preimage is UTF-8 `JAI-RECEIPT-v1`, a NUL byte, then B1 `canonicalJson(event)`. Format 2 and the B5 replay verify the linked predecessors and contract-bound writers. The final column shows the literal receipt field. [B1 ledger contract](q4m11y26-p2-b1-receipt-ledger-and-packet-contract-v0.md)

| Lane | Stream | B9 class | Event ID | SHA-256 receiptHash | Raw founder min |
| --- | --- | --- | --- | --- | ---: |
| B2 | builder | 004 | `01M7ZW69QGMYM4K1RDTR3WFVRH` | `b45509fb3ff38b20d9dc82e5a301928151c7bd7d95a1f70d494aa4e7ad5c5a26` | 0 |
| B2 | control-thread | 007 | `01M805N458KZR7Q6EQ3A1HMHDK` | `3fde6959c4f4854fb57b922cc3f86d4abf4a1ce5848153cb044d7c97dab976b7` | 0 |
| B2 | control-thread | 008 | `01M806NYY8YGQV5HT6DVZG8EF0` | `4273e666bc0b52d0888a15b93726e2c91c559793abe81c37941312f8b7733e55` | 0 |
| B2 | verifier | 006 | `01M804XBVJWF0QTAHWSGJRF682` | `52405411cef186fb99236ed0f1732b1da832a3ed6594fb391083eac2e87479a6` | 0 |
| B2 | verifier | 004 | `01M805VBC8HYTE43P80J5MKE1Q` | `5b2448c820308853215899d7e648381e2e602f9d6cdf9f111a69210472ecd1b3` | 0 |
| B3 | builder | 004 | `01M8074SHR5WP5PKSEJNDDZNWC` | `d77ae28b0e2cf7cae565c60717fbe9ee6c5097cabfd20e9acd49c3eadddf9294` | 0 |
| B3 | control-thread | 007 | `01M807QD8817Q8MW3XRC8J14B0` | `57690aa9a1ac76e1eed76d84786c254377c21387bd3e915c73ba5ae95a93576c` | 0 |
| B3 | verifier | 006 | `01M807GZMART0MB9HVBM1WYK3T` | `1b9430948cebcd7509b28a1f998a602c1e33431c603341ef1010ea457fa6d514` | 0 |
| B4 | builder | 004 | `01M80DV9T0WV6JDSAFMZXQP4Q0` | `76a1f6a611c4e96b681b94c7c21c61c1c22e45d410a6da29a4ffcb761580c047` | 0 |
| B4 | control-thread | 005 | `01M809A0CR9T68C9R8B1CQA23M` | `b0bc0e7bdf927b69fd98e3b75e4ac305a6c8b83ab1d32af8f53b35d8cbf04e52` | 0 |
| B4 | control-thread | 005 | `01M809AQTRPWP9ZHEX6Z23FANM` | `ed26fd7c06843bc9123e7a0bab79e05261322e1551d4c8c805b77b9e5c65c933` | 0 |
| B4 | control-thread | 005 | `01M809AXP89JBCKQ6EQF7MZSWK` | `c159e81eaf8451e564a3426124b3b6cf982dac6d6707960ed240d1f5fa121943` | 0 |
| B4 | control-thread | 005 | `01M809BQ2R1JWBJ25S7AF12MM9` | `c3588a1f8f6945c388dabd87f81e1de6ab1735a11cb7d3c3e595907b64d45805` | 0 |
| B4 | control-thread | 005 | `01M809BYWR25TEGWFQXZH7N2E0` | `83934f913e99d828888d5620411890b8e235ba518d37e835031a70a795cc7865` | 0 |
| B4 | control-thread | 005 | `01M809CCJ8MXVTRQ75R6WC30S7` | `530ec74d5462ba3c65023deb196e9a68e58f4da7baa34300d3efe1754e8cb466` | 0 |
| B4 | control-thread | 005 | `01M809CPARCAATG92FNSDFV6HE` | `2196908d3e1cdc5a223360f9f3d5b1093a2e290ab219512cbedb883ca34c3719` | 0 |
| B4 | control-thread | 005 | `01M809D0387SWXZAJ1CTT84504` | `33df5245285f4e504758596a11b568204f39f2b2191741c3bc8b4d51a93f6fd2` | 0 |
| B4 | control-thread | 010 | `01M80CTD2GXJ6N8B2MN05N9NX2` | `b7a1d07cffd03024cdf36c7ecd6ea2188e574fd2f2683ce6b1ef3848e1dd4046` | 0 |
| B4 | control-thread | 010 | `01M80CWPA8NH6WED228PQSSH0G` | `4e773a29313572fdd97980b8c921a153663c21571cda16bd3a9e714179cc765f` | 0 |
| B4 | control-thread | 010 | `01M80CXKKR7QYZ72J64TEH8926` | `1425280a1d73be985a57145fb972d846c4db5f07ca396685d27d0e402b8d73e2` | 0 |
| B4 | control-thread | 005 | `01M80D3H28CZF5C1Z99NSN92YC` | `0545d2b5308aae01a3033221db71d453f7c3a0243459de275629b2163b369105` | 0 |
| B4 | control-thread | 007 | `01M80EFZXGHFP8PE2EZ092MRAN` | `a06784c34e287328d3582a632812791683c78f6778f66e98cc6ac379757bc5b2` | 0 |
| B4 | verifier | 006 | `01M80E4PPDHGZ16MACRYR2N3RQ` | `b1cd8b4fc6f5cf9cef55ba75ec96b9b6e031dc029c68a1acfa509e4041d50d8d` | 0 |
| B5 | builder | 004 | `01M8P7AZKBEE112AA0SSWWTMM5` | `95d02bd229feb422ec001e6fe37ef6c0c7e717dcd07c7de4c0f0f073fd8b2e82` | 40 |
| B5 | control-thread | 007 | `01M8P7AZKDFFMMGDDZYY88AFFR` | `a52f2f39e7638ea91def316ecb9af4749e6dffb72b37b6fa8d4e1755275fc9dd` | 5 |
| B5 | verifier | 006 | `01M8P7AZKCWW33H66ZEE33VGG3` | `902afca29fc1e4918f4ff82257eb1f6e0bf9c28513ea9a70a97263b155037c22` | 0 |
| C1 | builder | 004 | `01M8SZVQ9PRJ68VFBXXFMCQK6G` | `840487cb712922c8471855243c6b290e97a88ec94204f622a3660f903f16a5b2` | 0 |
| C1 | control-thread | 007 | `01M8SZVQ9RDHZXC88YPYFFCZKW` | `148aced3afd6af24dbff1b62c798acda7d90013b5553611baf31b6cf0eb05fc8` | 0 |
| C1 | verifier | 006 | `01M8SZVQ9QAB4DZGWEG3TTZ7C5` | `9c1ffa99b30fa6451ca243b61fd4286f25d8bf565e1f823a1a45a4db0798867d` | 0 |
| C2 | builder | 004 | `01M8SZVQ9SGESJ3MEEZ3VWM8SM` | `36ab1c3816d1bb61f4b1cf67465292435e5f058153816fd7576abfd0914f38ed` | 0 |
| C2 | control-thread | 007 | `01M8SZVQ9VPM7ZHY5K1FQ5HYV2` | `c940b6ab59560dcf1eac4a7261745b46990edc997a8058e3dd3e758c65b9f85c` | 0 |
| C2 | verifier | 006 | `01M8SZVQ9TKXPDWB5336GNVTSE` | `4f6de8c9ce1a6fcd9b493ebe06042f4a3d1b85639102e28248ac1c1f9e912571` | 0 |
| C3 | builder | 004 | `01M8SZVQ9WV6SQ7XF7YA82ZX3W` | `9b58655852f6bc89c9419475a5aa2ce195254c9b468ce7e981377fc3800074de` | 0 |
| C3 | control-thread | 007 | `01M8SZVQ9Y7AHDQSCM9VW287M6` | `fb830602d3c3603755b68c09fa61fa7502213f3870cf83a956fd880980173cf5` | 56.633319 |
| C3 | verifier | 006 | `01M8SZVQ9X5WCENKXDMY9HFQHE` | `6af074f02a0cd07b890bd7f1b2314d9f0bf1a1d46a4e917da596d991e2187b62` | 0 |

## Builder cold reconstruction

### Seven C1 failure fixtures

At the pinned base, the Builder passed each committed fixture envelope to `validateC1Envelope` and compared the exact diagnostic with its declaration. [Fixture source](../../portal/src/lib/controlPlane/motionKernel/c1-seven-failure-fixtures.ts) · [C1 contract and fixture scope](q4m11y26-p2-c1-five-slot-decision-contract-v0.md)

| Fixture | Observed diagnostic | Trigger tested |
| --- | --- | --- |
| Disagreement | `C1_UNRESOLVED_DISAGREEMENT` | Competing positions remain in Challenge. |
| Missing evidence | `C1_MISSING_EVIDENCE` | Evidence index is outside the committed references. |
| Malformed output | `C1_MALFORMED_OUTPUT` | Output carries an unknown field. |
| False consensus | `C1_FALSE_CONSENSUS` | Correlated seats claim independent consensus. |
| Role collapse | `C1_ROLE_COLLAPSE` | Challenge duplicates Proposal text. |
| Timeout or failure | `C1_TIMEOUT_OR_FAILURE` | The fixture exercises `TIMEOUT`. |
| Authority escalation | `C1_AUTHORITY_ESCALATION` | An envelope attempts to grant authority. |

### Fifteen C3 packets and the post-squash score

PR #470 locked 45 raw cells, 15 standalone envelopes and 15 per-case replay pins at `76342cb5fc956cfe147a840cc68741860b214c7f`. The locked-runs blob is `e04531ef3f2e1984ff439ea00e4d49e95e4d4a98`. The canonical raw-cells SHA-256 is `34e62dc0fd5c1ab44ff721366bcc9c35789bb6995fd5b958886f21ab24d3b20d`. The [C2 replay contract](q4m11y26-p2-c2-deterministic-five-slot-replay-v0.md) binds snapshot commit `15e2cc02a4ea3bdbd3c6e1123e822533b9bc5e31`, replay pins blob `690f3aa3c1724be689e7c33a9cc74e3e5597f5e8` and C1 contract blob `26fc10e9cee777a53ad490d50bf5356ec650e664`.

PR #471 integrated the reveal and score at `6f2f91c857e2fd832bebe9ee23cde01945c33906`, directly after the lock. PR #472 integrated `6fd7a050d8f8d742450b62f1c13b754142c905e6` and changed `revealCommit` to the #471 squash commit, giving assembler blob `cb67fffc4ab04650f4ff2eb9f7f25a3b7c7738f1`. The reveal blob remained `6ea6ec4bfd70c8229700de816dfbf495018f9129`. [Reveal and original score](https://github.com/jai-nexus/dev-jai-nexus/pull/471) · [Squash anchor fix](https://github.com/jai-nexus/dev-jai-nexus/pull/472)

The Builder ran `assembleC3PhaseB`, loaded a fresh `loadLedgerSnapshot`, and cold-reconstructed the committed packet bytes with `coldReconstructDecisionEvidencePacket` and each case's locked envelope and pins. All **15/15** reconstructed and matched the regenerated packet bytes. Independently of the assembler's returned score object, the Builder ran `scoreC3Study` over those committed packets and compared `UTF8(canonicalJson(score) + "\n")` with both the cutoff report bytes and the #471 report's Git blob ID. The score was **byte-identical** to #471's `c3-phase-b-score-report-v1.json` blob `d18de107d5edc1cc25d189f9a8409af2ae299aa7`, with byte SHA-256 `25300e32d9fa53a303157ef2d9200497143a1ce212b26f41d0394d14f729f848`. Reproduce the packet and score comparison using the pinned [Phase B assembler suite](../../portal/src/lib/controlPlane/motionKernel/c3-phase-b-assembler.test.ts) from this checkout. This is Builder evidence for comparison with the separately required Claude cold verification and adjudication of C4.

Envelopes and packets are under `portal/src/lib/controlPlane/motionKernel/c3PhaseBEnvelopes/` and `c3PhaseBPackets/` respectively, with the case ID as the basename and a `.json` suffix.

| Case | Locked envelope Git blob | Committed packet Git blob | Verified C2 replay digest |
| --- | --- | --- | --- |
| `c3-case-01` | `8737e426172c740615d780fbcf7d60c6901e7470` | `a000b5cd01fbca916279caaf75d2d594347d9644` | `1e7063c361f3e7946cd0dfe501f97cd3ec9680be809f75b83bd4ac6b9f2aa3a1` |
| `c3-case-02` | `cbadd435161e12af82eecad932d040b65c16fec4` | `b53d4dcb7da8f30592ffdcdc257d4624c975d407` | `64e012a3da376b58681a9ee9004007336d8b8205bccbccc8dbb389ed6363f149` |
| `c3-case-03` | `8331213aca1858f558ab630942a58b218882013b` | `ea93de004292ecee16f1cd86ec6de5591f054dd3` | `9760ad8578332068dd229029b0fbfa40fe79dfad45533f0d8da56309cd28fc5f` |
| `c3-case-04` | `3d38678d2e48fafd19ca6badd7742799db22fe44` | `48003506883c492ebe6c3d5dacc10f0f00388762` | `7926e85c8cfe9f9da1b82d84afd1d7f87b0561783f7612150733c7c817ac9103` |
| `c3-case-05` | `03e8906ae94fc71f831a331a61a502cc67e66bda` | `f4fa83298d2ff33cf39babc6d1dfbc4130677726` | `ad1b66002433fb980a37ec4e9dffe083e701dc9784199a0346aaec8d939495d5` |
| `c3-case-06` | `be69d75eba0b96a51898cfc053c88615d72a17d8` | `9e957f6bf830eabba676f901aaf6b921c4892d60` | `b10e76045b9eea576e37a3ae485fe12be7123bfc15c6a59725047b2954649885` |
| `c3-case-07` | `283b6bde2b17a20666ca0b5443c44a100c0015cb` | `00e7bf7a41eb0d110dbe4dedd247824040a1cfce` | `82bab44ea6c3f1dfecaa334cf4275fe34aabad2149c5791b12d50ab92f39af17` |
| `c3-case-08` | `2268fdd44c0aa71890ae3375c8d3eaa0bf867c71` | `325ff27bebc8c819e1e32adfcfb311d865b6dd68` | `1bbf61803775e38afdd45d5efd3406a3e09c5af8f9cf2ffd03add668bfdafd77` |
| `c3-case-09` | `021bbcff906179aabebcf844d7afb6b5fecab785` | `bda85e796a6a3fa09ad8f25e6ae958d7580307fd` | `b8cdb1fd6d866f6aa01ee7d4860518a1eae8e763bb7a1d45037b7a2279dcb908` |
| `c3-case-10` | `945933951462ff00acfbecc9514c548e88e98c32` | `0db04107823014c3a3eea1879e962b9899a9065a` | `389f8b76c34d0ef0907edfb92a2b233e8ad24e17dd0cf7dbdf63edfb811a62ac` |
| `c3-case-11` | `5e345dd34fd69923fa7db6dc8ee8fc1948de96b9` | `34e86dd696c75b56c956e6939033fda172391f83` | `fb046b0fa1eb28e94410278bcfab8af594a1d33881bbfca6a0f2f60609d7bcb1` |
| `c3-case-12` | `160ce442a690745aa4161723917fa157aad279ed` | `3cfc5632e7f4b0c8e7acacca30afab2bbf6d20d2` | `27423a3bf496189edf9c8d1bdd4fdb052bda86234984eee1de5c21de653c4822` |
| `c3-case-13` | `cf6dfb78c801a0aeed3df9204b69c6114abc49eb` | `a9a65525430304ce7ce1841bd6da24884af3be5b` | `844047a33bb28b7681fedfc875bbb2071e563e3aa9bd46952b0471851827e80f` |
| `c3-case-14` | `fd39fc1c792b91705e1745c900fc240d7b65d1b5` | `15640e5c937a9b0b91705f72b15bc3de4f837209` | `ed2832917c60ecbe0b6ce8158b3b31b54f142871449b447db92b5c551aef94dd` |
| `c3-case-15` | `53a3c2c3f57f57f40126855ba1cfdd3a61727dac` | `ed77c7f56a32daeb0fb43ebb024edf5dc8043910` | `f54721c8ca5f54a79a4a5fc4d2b12213af5c3ae4c86af4062d36cb1ebc9f9ad2` |

## Frozen C3 adjudication and costs

| Arm | Critical P1 caught | Misses | Adversarial false consensus | Preserved disagreements | Provenance-complete outputs | Active founder min | Interactions | Retries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2-Seat Baseline | 7/7 | 0 | 0 | 0 | 30/30 | 9.249995 | 30 | 0 |
| Compute-Matched Unstructured | 7/7 | 0 | 0 | 0 | 15/15 | 22.566662 | 75 | 0 |
| 5-Slot Shadow Kernel | 7/7 | 0 | 0 | 118 | 75/75 | 24.816662 | 75 | 0 |

The five-slot arm surfaced more recorded disagreements and caught **0 additional critical defects**. The founder-minute ratio was `2.682883828585854`, or **2.682884** rounded to six places. The two five-pass arms each had 75 interactions. Interaction parity does not establish token or compute parity on a subscription surface. [Frozen rules](q4m11y26-p2-c3-phase-a-preregistration-v0.md) · [Phase B report](q4m11y26-p2-c3-phase-b-execution-and-scoring-v0.md)

**R1 — Role-collapse and false-consensus signals.** Across all 45 live Phase B C1 envelopes, `validateC1Envelope` returned **0/45 `C1_ROLE_COLLAPSE` diagnostics**. It returned `null` for 30/45 envelopes. The 15/45 five-slot envelopes carried preserved `competing_positions` and returned only the contract-permitted `C1_UNRESOLVED_DISAGREEMENT`. The mechanical `adversarial_false_consensus_count` was **0 in every arm**.

**R2 — Critical-defect ceiling and MAJOR defects.** All three arms saturated at **7/7 (100%) `CRITICAL_P1` recall** across `n = 15` cases. The `+0` delta establishes no detectable critical-defect advantage at this ceiling. Comparative recall on harder, unsaturated corpora remains unknown. The eight non-critical `MAJOR` defects in the 15-case key are unscored for recall and the critical-defect delta under frozen `scoreC3Study`. The T2 false-consensus rule can still inspect their trap and consensus signals.

| Threshold | Frozen decision rule and measured outcome | Result |
| --- | --- | --- |
| T1 | Downgrade if five-slot catches fewer than two additional critical defects or uses over 1.5× baseline founder minutes. The observed values are +0 and 2.682884×. | `DOWNGRADE_5_TO_3_TO_2_SEATS` |
| T2 | Suspend an arm at three or more adversarial false-consensus convergences. Each arm recorded zero. | `PASS` |
| T3 | Reject the verification claim below 13 cold-reconstructable packets. Builder replay reproduced 15 of 15. | `PASS` |
| Null result | The measured negative decision-quality result met the reconstruction criterion and the scorer produced the predefined eligibility value. | `ELIGIBLE_FOR_HUMAN_CLOSED_ACCEPTED` |

| `cost_to_verified_execution` layer | Evidence and coverage |
| --- | --- |
| L1 subscription cash | USD 20/month flat ChatGPT subscription allocation basis, within the USD 200 monthly ceiling. The reveal describes allocation across the active C3 window. A per-lane or Program prorated cash total is unmeasured. |
| L2 metered API cash | Recorded Program spend USD 0.00, with the same authorized cap across lanes and zero recorded on the 45 C3 subscription cells and this Builder turn. The repository evidence consists of the recorded spend posture and negative provider-call controls. |
| L3 token-equivalent non-cash | `UNOBSERVABLE_SUBSCRIPTION_SURFACE` with null observed input and output token counts across C3 and a rate-card date pinned to `2026-11-19`. No dollar equivalent is imputed. |
| L4 founder time non-cash | B5 measured 45 active minutes across its two recorded components. C3 measured 56.633319 active minutes across 45 cells. These are bounded recorded windows with incomplete Program coverage. |

The `reusable_capability_delta` is the offline reveal-to-score mapping and validation in `portal/src/lib/controlPlane/motionKernel/c3-phase-b-assembler.ts`. Reuse may reduce manual envelope, pin and packet mapping in a future evaluation. Its claim status is **`HYPOTHESIZED_UNVERIFIED`**. No measured savings or reusable capability credit is assigned. [C3 Phase B cost basis](q4m11y26-p2-c3-phase-b-execution-and-scoring-v0.md)

## Candidate eight-dimension score

This is the Builder's evidence-weighted **73/100** candidate judgment at the cutoff. Each row shows the awarded points and the full deduction from its frozen weight. The Verifier must independently adjudicate it.

| Dimension | Award | Earned credit and explicit deductions |
| --- | ---: | --- |
| Technical enforcement | **16/20** | Credit for the 42 pinned suites, trusted-base role policy, A3 deny controls, Format 2 immutable streams and B5's temporal barrier. Deduct 4 for representational authority and acceptance gates outside those enforced paths. [A3](q4m11y26-p2-a3-security-boundary-drill-and-reach-v0.md) · [B5](q4m11y26-p2-b5-three-repo-closeout-v0.md) |
| Runtime reality | **9/15** | Credit for A2 offline build and seam verification, manual negative dispatch checks and deterministic replay of real recorded inputs. Deduct 6 for the shadow/manual scope and absent autonomous production or live Agent/Council evidence. [A2 #449](https://github.com/jai-nexus/dev-jai-nexus/pull/449) · [A3](q4m11y26-p2-a3-security-boundary-drill-and-reach-v0.md) · [C2](q4m11y26-p2-c2-deterministic-five-slot-replay-v0.md) |
| Verification and reproducibility | **13/15** | Credit for 35 verified committed receipts, seven exact diagnostics, 15/15 packet replays and byte-identical post-squash scoring. Deduct 2 for the prior missed squash anchor and the still-pending fresh independent C4 adjudication. [B1](q4m11y26-p2-b1-receipt-ledger-and-packet-contract-v0.md) · [#472](https://github.com/jai-nexus/dev-jai-nexus/pull/472) |
| Polyrepo coherence | **12/15** | Credit for A1 registry reconciliation, the B2 identity export, exact B3/B4 merge coordinates and B5 consuming accepted children. Deduct 3 for B3 content evidence bounded to merge lineage, the unrechecked B4 legacy branch and coordination dependent on human relay. [B2](q4m11y26-p2-b2-canonical-fleet-snapshot-export-v0.md) · [B5](q4m11y26-p2-b5-three-repo-closeout-v0.md) |
| Governance design and honesty | **8/10** | Credit for separated roles, explicit human authority, the accepted B5 evidence ceiling and a preregistered null disposition. Deduct 2 for CRED-1's shared GitHub account and concentration of Claude oversight across several nominal roles. [Actor taxonomy](q4m11y26-p2-actor-taxonomy-and-verification-boundary-v0.md) · [Carry-in audit](https://linear.app/jai-nexus/issue/JAI-287/q4m11y26-p2c4-independent-cold-reconstruction-threshold-adjudication#comment-0119c352-3624-4265-a786-f491fc3eec74) |
| Throughput and overhead | **5/10** | Credit for 45 completed isolated cells, 15 replayable packets and a measured 45-minute B5 window. Deduct 5 for manual subscription relay and session setup, 75 interactions per five-pass arm, and 2.682884× baseline founder time for five slots. [Phase B](q4m11y26-p2-c3-phase-b-execution-and-scoring-v0.md) |
| Measurement and research validity | **6/10** | Credit for frozen thresholds, four case tiers, 45 measured cell clocks, pre-reveal lock, and exact score reproduction. Deduct 4 for unmeasured A1–B4 and C1–C2 clocks, single-family seats, unavailable tokens and residual reseal attestation dependence. [Preregistration](q4m11y26-p2-c3-phase-a-preregistration-v0.md) · [Phase B](q4m11y26-p2-c3-phase-b-execution-and-scoring-v0.md) |
| Focus and path to value | **4/5** | Credit for a scoped 2-Seat Baseline recommendation with equal critical catches and lower measured active time. Deduct 1 because operational value and future reuse savings remain unverified. [Phase B](q4m11y26-p2-c3-phase-b-execution-and-scoring-v0.md) |
| **Total** | **73/100** | **27 points deducted.** |

## Mandatory disclosures and evidence limits

1. **CRED-1 and attribution.** CONTROL_THREAD accepted the solo-operator session proxy posture. GitHub activity uses shared account `JerryIngram`. A Git hash establishes integrity and ledger identities attribute the scribe-transcribed event. A human acceptance still requires separate authenticated evidence. C2 and C3 builder 004 actor IDs carry `OPENAI::UNDECLARED` because their PR records lacked the model sub-variant. [A3 ruling](q4m11y26-p2-a3-security-boundary-drill-and-reach-v0.md) · [B1 attribution](q4m11y26-p2-b1-receipt-ledger-and-packet-contract-v0.md)

   C4 branch commits were authored by `JAI::DEV::BUILDER` (`gpt-6.2-sol`, `medium`) in the local Windows Codex workspace. After Windows `git push` connection resets, publication used the authenticated Git Data API under the shared `JerryIngram` credential, yielding unsigned GitHub commit objects attributed to `Jerry Ingram`.

2. **Founder clock.** A1–B1 were uninstrumented. B2–B4 and C1–C2 zeros are `HISTORICAL_UNMEASURED_CRED1`. B5 measured 45 minutes between 06:58Z and 12:37Z on 2026-11-30 after excluding 294 minutes of declared idle, with the floor wait and post-007 delivery disclosed. Its ledger allocates 40 minutes to 004 and 5 to 007. The B2–B5 ≤45-minute aggregate is `UNEVALUABLE_HISTORICAL_UNMEASURED`. For C3 the Builder checked all 45 locked per-cell values against `Math.floor((wall_clock_seconds * 1e6) / 60) / 1e6` from untouched integer stopwatch seconds and summed the resulting micro-minutes to **56.633319**. That total is recorded in C3 007. Phase A, A2, reseal, PR wrap and #472 time were unmeasured. [B5 ceiling and intervals](https://linear.app/jai-nexus/issue/JAI-282/q4m11y26-p2b5-three-repo-packet-parent-and-45-minute-cold#comment-0b225e2c-2e0b-42c7-ae00-2fd77cc7e5d9) · [C3 closeout mirror](https://linear.app/jai-nexus/issue/JAI-286/q4m11y26-p2c3-pre-registered-15-case-three-arm-cost-to-execution#comment-c66d477a-334e-41f3-a420-16014dd21eb3)
3. **Oversight concentration.** Claude handled B5 cold reconstruction, auditor pre-clearance `94fe17c7`, fresh-session blind barrier verification, B5 006 and mirror work, as well as Batch C verification, audit and scribe duties. Claude missed #471's squash-anchor issue and caught it pre-push while preparing #473. #472 landed first. A fresh Claude session for C4 provides a cross-family check against OpenAI Builder work. Prior involvement still concentrates oversight in one family. The earlier carry-in Batch C ledger gap was resolved by #473. [B5 acceptance mirror](https://linear.app/jai-nexus/issue/JAI-282/q4m11y26-p2b5-three-repo-packet-parent-and-45-minute-cold#comment-0b225e2c-2e0b-42c7-ae00-2fd77cc7e5d9) · [Anchor fix #472](https://github.com/jai-nexus/dev-jai-nexus/pull/472) · [Batch C ledger #473](https://github.com/jai-nexus/dev-jai-nexus/pull/473)
4. **Correlated construction.** All C3 arms used OpenAI subscription sessions with `gpt-6.2` at `medium` effort. The configuration discloses shared model lineage. T2 describes observed false-consensus behavior for this cohort. It provides zero independent model-consensus credit. Off-platform session isolation is operator-attested. [Preregistered isolation](q4m11y26-p2-c3-phase-a-preregistration-v0.md) · [Phase B results](q4m11y26-p2-c3-phase-b-execution-and-scoring-v0.md)
5. **Seal supersession.** CONTROL_THREAD attests that the #465 vault with commitments `1e4adc1d…` and `ea5fbe86…` resided solely on an iPad and never transferred to DESKTOP-INGRAM. An unrevealed partial mobile capture was discarded on migration. **0/45** Phase B cells were revealed or scored against #465. CONTROL_THREAD attests that #469 generated and sealed a fresh CSPRNG-permuted 15-case vault on DESKTOP-INGRAM. The GitHub merge at `2026-12-01T18:54:21Z` precedes the earliest recorded Cell 1 start at `18:58:41.639Z` by approximately **4m 20s**. Git establishes the changed commitments, timing and #470 → #471 → #472 order. The device isolation, discarded capture and seed-generation procedure are human attestation. [Original seals #465](https://github.com/jai-nexus/dev-jai-nexus/pull/465) · [Desktop reseal #469](https://github.com/jai-nexus/dev-jai-nexus/pull/469) · [Pre-reveal lock #470](https://github.com/jai-nexus/dev-jai-nexus/pull/470)
6. **P3 branch table.** The preregistered off-chain `P3:C1` branch-table SHA-256 is `4dcd6d1e11e5fb5088dcdf917b4f90bb0a98b14c0dfea0811c1b4adfb0dac026`. It was cited in the #470 PR body before reveal and first appeared in the repository tree at #471. This binds a provenance claim to a recorded hash. The off-chain preimage is outside this dossier's verified inputs. [Pre-reveal PR body](https://github.com/jai-nexus/dev-jai-nexus/pull/470) · [First tree citation](q4m11y26-p2-c3-phase-b-execution-and-scoring-v0.md)
7. **C1 scope.** The R1 scope excludes UTS #39 homoglyph detection. G2 distinguishes functional responsibilities from independent model seats. CONTROL_THREAD approved F1 measured/unmeasured clock telemetry and F2 declared cross-family separation. The seven fixtures each exercise a defined mutation, including `TIMEOUT` for the timeout-or-failure fixture. [C1](q4m11y26-p2-c1-five-slot-decision-contract-v0.md) · [Carry-in inventory](https://linear.app/jai-nexus/issue/JAI-287/q4m11y26-p2c4-independent-cold-reconstruction-threshold-adjudication#comment-0119c352-3624-4265-a786-f491fc3eec74)
8. **ULID generation.** B5 used reduced-entropy random tails under its disclosed route. C1–C3 receipt generation used full 80-bit `randomBytes(10)` tails under #473. Tail length and visual form alone cannot prove the generation procedure. The committed checks establish timestamp encoding, uniqueness, and stream ordering. [B5 disclosure](https://linear.app/jai-nexus/issue/JAI-282/q4m11y26-p2b5-three-repo-packet-parent-and-45-minute-cold#comment-0b225e2c-2e0b-42c7-ae00-2fd77cc7e5d9) · [Batch C receipt route](https://github.com/jai-nexus/dev-jai-nexus/pull/473)
9. **Linear integration hygiene.** JAI-286 was previously auto-closed on #465 and reset to In Progress. After #473 merged at `2026-12-01T23:54:40Z`, Linear auto-transitioned JAI-286 to Done at `23:55:23.593Z` and JAI-287 to In Progress at `23:55:27.256Z`, before Auditor mirrors `c66d477a` and `88e01e19`. Several descriptions were updated retrospectively. JAI-284 is unallocated. Mirror status records coordination. A human authority decision is separate. [C3 mirror](https://linear.app/jai-nexus/issue/JAI-286/q4m11y26-p2c3-pre-registered-15-case-three-arm-cost-to-execution#comment-c66d477a-334e-41f3-a420-16014dd21eb3) · [C4 mirror](https://linear.app/jai-nexus/issue/JAI-287/q4m11y26-p2c4-independent-cold-reconstruction-threshold-adjudication#comment-88e01e19-3dd1-4c6b-ae70-91d398c95587)
10. **Package Format 2 limits.** The v2.0 path and identity rules freeze amendment-01 and enforce one amendment per Motion and Program. The required numeric `observed_founder_minutes` field disallows null and led to the historical zero placeholders. The earlier pre-clearance wording about `ZERO_GATES_GRANTED` was corrected in the B5 closeout mirror. The phrase is a validator PASS output marker with zero authority. [Format 2 validator](../../portal/scripts/validate-package-format-2.mjs) · [B5 correction](https://linear.app/jai-nexus/issue/JAI-282/q4m11y26-p2b5-three-repo-packet-parent-and-45-minute-cold#comment-0b225e2c-2e0b-42c7-ae00-2fd77cc7e5d9)

## Verifier handoff and human decision request

**Builder recommendation:** `DOWNGRADE` under `DOWNGRADE_5_TO_3_TO_2_SEATS`. Adopt the 2-Seat Baseline as default and withhold promotion of the 5-Slot Shadow Kernel. A three-seat evaluation is a separately authorized future experiment. Request `CLOSED_ACCEPTED` for P2 after fresh C4 adjudication of the valid preregistered null, 15/15 Builder cold reconstruction, and 42/42 enforced control-plane suites. A valid null does not force `CLOSED_NO_GO`. The B5 founder-clock ceiling must remain attached to the human disposition.

Package Format 2 v2.0 defines the closed and hold disposition values for `program.yaml` `status` as `CLOSED_ACCEPTED | CLOSED_NO_GO | CANCELLED | FAILED | UNRESOLVED_HOLD`. `validate-package-format-2.mjs` enforces the schema that defines these literals. `CLOSED_REVISED` is absent, so any revise-hold disposition maps to `UNRESOLVED_HOLD`. [Program status schema](../../.nexus/context/package-format-2.schema.json)

`JAI::DEV::VERIFIER` (Claude) must independently reconstruct at least 13/15 packets from the pinned evidence, verify all seven diagnostics and the post-#472 score identity, adjudicate T1–T3 and all eight weighted dimensions, and record a separate read-only B9-CLASS-006 result. **Final Program closeout rests solely with `HUMAN_OPERATOR` (`CONTROL_THREAD`)** through a separately authorized decision, acceptance and, if later ratified, a lifecycle route. An evidence-integrity failure or a genuine authority breach warrants separate human review of the disposition.

### Non-authorizations

No automatic Program close or open. No verifier self-acceptance, forced `CLOSED_NO_GO` on a valid preregistered null, or claim of independent C4 verification before Claude's separate check. This dossier grants zero execution, merge, lifecycle transition, Program exit or opening receipt, funded spend, provider or paid API call, credential operation, live inference, Agent or Council dispatch, deployment, database, production, or customer effect. It grants zero Linear write, ledger append, manifest or portal change. The only routed repository change is this documentary candidate.
