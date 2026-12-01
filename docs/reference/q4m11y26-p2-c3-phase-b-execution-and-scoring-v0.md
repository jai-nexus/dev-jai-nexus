# C3 Phase B execution and scoring

JAI-286, Q4M11Y26-P2, motion-0248. This B9-CLASS-004 delivery verifies the cryptographic reveal and mechanically scores the 45 locked cell records. It reconstructs 15 `C3-DECISION-EVIDENCE-PACKET-v1` artifacts from the committed envelopes and C2 ledger snapshot. `ZERO_GATES_GRANTED`. `authority_granted: false`.

## Seal, lock, and reveal

| Stage | Commit | Git blob or binding |
| --- | --- | --- |
| A2 desktop reseal | `5c1d67f8ec0e80bef9a8d8afcf7ad4d4a4f2fd37` | Frozen seal `82c92e5f2a60f70781bd11fcc8a766d2b7bf0950`. The reseal preceded execution at **0/45** completed cells. [PR #469](https://github.com/jai-nexus/dev-jai-nexus/pull/469) |
| Pre-reveal lock | `76342cb5fc956cfe147a840cc68741860b214c7f` | Locked-runs blob `e04531ef3f2e1984ff439ea00e4d49e95e4d4a98`, 45 raw cells, 15 standalone C1 envelope blobs, and 15 C2 case replay pins. [PR #470](https://github.com/jai-nexus/dev-jai-nexus/pull/470) |
| Phase B reveal | `8dcec7d0d932e42b866030d1fdd5de6893794943` | Reveal blob `6ea6ec4bfd70c8229700de816dfbf495018f9129`, added in a direct child of the lock commit. |
| C2 replay base | `15e2cc02a4ea3bdbd3c6e1123e822533b9bc5e31` | Base pins blob `690f3aa3c1724be689e7c33a9cc74e3e5597f5e8` and C1 contract blob `26fc10e9cee777a53ad490d50bf5356ec650e664`. |

The canonical `raw_cells` SHA-256 is `34e62dc0fd5c1ab44ff721366bcc9c35789bb6995fd5b958886f21ab24d3b20d`. The assembler checks this against both the lock and reveal, verifies the disclosed corpus and answer-key salts against the frozen seal, and reconstructs all 45 C1 envelopes with committed contract provenance. Every five-slot envelope matched its separately committed bytes, SHA-256, Git blob ID, and frozen C2 replay digest. All 15 packets then cold-reconstructed against the C2 snapshot.

Before PR #470 locked the runs, the desktop workflow normalized `active_founder_minutes` offline to `floor((wall_clock_seconds / 60) × 1,000,000) / 1,000,000` using the untouched integer `wall_clock_seconds`. The scorer consumes the resulting locked values. All seats used the same OpenAI model family and recorded `gpt-6.2` at medium effort. The recorded seat outputs are correlated. The study claims no independent model consensus.

## Mechanical results

| Arm | Critical P1 caught | Critical misses | Adversarial false consensus | Provenance-complete outputs | Preserved disagreements | Active founder minutes | Interactions | Retries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2-Seat Baseline | 7/7 | 0 | 0 | 30/30 | 0 | 9.25 | 30 | 0 |
| Compute-Matched Unstructured | 7/7 | 0 | 0 | 15/15 | 0 | 22.57 | 75 | 0 |
| 5-Slot Shadow Kernel | 7/7 | 0 | 0 | 75/75 | 118 | 24.82 | 75 | 0 |

The table rounds founder minutes to two decimals. The JSON score report retains the mechanical scorer's numeric values. The five-slot to two-seat founder time ratio was **2.6829**.

| Frozen threshold | Observation | Mechanical result |
| --- | --- | --- |
| T1 recommends downgrade for fewer than two additional critical catches or founder time above 1.5× baseline | Zero additional catches and 2.6829× baseline time | `DOWNGRADE_5_TO_3_TO_2_SEATS` |
| T2 suspends a configuration at three or more adversarial false consensuses | Zero in every arm | `PASS` |
| T3 rejects the verification claim below 13 cold-reconstructable packets | 15 of 15 | `PASS` |

The scorer returned `ELIGIBLE_FOR_HUMAN_CLOSED_ACCEPTED`. Any acceptance requires a separate human decision. A later three-seat evaluation requires its own authorization. The preregistered `P3:C1` branch-table SHA-256 is `4dcd6d1e11e5fb5088dcdf917b4f90bb0a98b14c0dfea0811c1b4adfb0dac026`.

## Cost to verified execution

| Layer | Observed basis |
| --- | --- |
| L1 subscription cash | The reveal records a USD 20 monthly ChatGPT subscription and allocation across the active C3 Phase B execution window. A Phase B prorated dollar amount is unreported. |
| L2 metered API cash | USD 0.00 for the recorded execution and offline assembly. |
| L3 token-equivalent non-cash | `UNOBSERVABLE_SUBSCRIPTION_SURFACE` for all cells. Input and output token counts are null. The rate-card date is pinned to 2026-11-19. |
| L4 founder time non-cash | Measured per-cell founder time with zero recorded retries. Per-arm totals appear above. |

The reusable capability is offline reveal-to-score assembly and preflight validation in `portal/src/lib/controlPlane/motionKernel/c3-phase-b-assembler.ts`. Automated envelope, pin, and packet mapping may reduce manual reconstruction time in a future evaluation. `HYPOTHESIZED_UNVERIFIED`.

## Non-authorizations

The packet grants zero execution, live inference, metered API, deployment, production, customer, Agent, or Council authority. It grants zero human acceptance, lifecycle transition, ledger entry, Linear mutation, test-manifest pin, or merge authority.
