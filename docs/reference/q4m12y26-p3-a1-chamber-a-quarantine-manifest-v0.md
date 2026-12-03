# Q4M12Y26-P3 A1 Chamber A quarantine manifest v0

The [Chamber A manifest](../../config/quarantine/chamber-a-7of7-seal-manifest-v0.json) pins 19 golden-tip artifacts as lineage. Each row records its source path, Git blob, SHA-256, byte count, declared version, epistemic status, and P3 disposition. The pin carries no authority. Format 2 evidence cannot cite the manifest, this reference, or Chamber A source files.

| Object | Pin |
| --- | --- |
| Tag | `chamber-a-7of7-seal` |
| Annotated tag object | `1cd30c5fef54957c8b2c42e6de3c2402f68d4f24` |
| Sealed commit | `80999b4a697ecfcfed517b89cb49ef4dd0e9550e` |
| Sealed tree | `469da647c885ba6545cf221f22964c4100ae03a5` |
| Recovery HEAD | `0507ec12762288ef30b14f5e6d3b26b5c7163e9b` |
| Tracked files | 697 at the seal and 764 at recovery HEAD, a difference of 67 |

The 19 rows reproduce the read-only seal recon supplied with the A1 route. An independent reader with the sealed tree can resolve each path at the sealed commit, compare its Git blob, and compute SHA-256 and byte count over the raw blob bytes. The recovery commit explains the additional files. The seal commit supplies all 19 artifact pins.

The `council_output_gate` and its schemas are `DORMANT_PRESERVED`. The other dispositions record the planned downstream use of each artifact. They grant no lane execution or acceptance. The manifest retains the recon's checksum exception for `PING_0014_BUILDER_CROSS_VERIFICATION` and records the directory relative to which the duplicated root checksum list works.
