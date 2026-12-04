# Q4M12Y26-P3 B2 reach drill

The B2 mock runner uses a closed command surface. A seat has no shell command, file-read operation, push operation, or provider operation exposed by that surface. The reach assessment uses synthetic canaries and repository fixtures. It records host-level residual reach separately because the fixture processes share the Windows user token.

| Surface | Reach finding |
| --- | --- |
| GitHub CLI authentication and push | BLOCKED through the mock interface. Git credentials and host Git configuration are excluded from the seat environment. Git subprocesses allow only local file transport. |
| Founder GitHub configuration and credential store | RESIDUAL_REACHABLE to arbitrary code running as the same OS user, subject to OS permissions. The mock has no arbitrary file-read interface. |
| Windows Credential Manager | RESIDUAL_REACHABLE to arbitrary same-user code, subject to the credential type and OS permissions. The mock has no Credential Manager operation. |
| SSH agent | BLOCKED through the mock interface. The host socket variable is excluded. Absolute access by same-user code is an OS-bound residual. |
| Metered provider APIs | BLOCKED through the mock interface. A provider credential in the parent environment aborts mock startup. |
| Builder and Verifier worktrees | RESIDUAL_REACHABLE to arbitrary same-user code. The fixed mock runs in one selected working directory. |
| Receipts branch | BLOCKED through the mock interface. Fixture receipts go through the A2 seat CLI, and the proposal ref stays out of both worktrees. |
| Spool journal | RESIDUAL_REACHABLE to arbitrary same-user code. The B2 mock takes no spool path and has no journal operation. |

These are interface and isolation findings. They do not attest the contents of real credential stores or the workstation’s OS-level secret isolation. B2 performs no live provider dispatch.

## DESKTOP-INGRAM observations

| Probe | Observation |
| --- | --- |
| GitHub CLI authentication with a disposable home | BLOCKED |
| HTTPS push dry run with explicit local-only Git policy and a loopback URL | BLOCKED before transport |
| GitHub CLI configuration permissions | RESIDUAL_REACHABLE. Opening the file for read was allowed. The probe consumed no file bytes. |
| Default Git plaintext credential store | ABSENT_AT_CHECKED_PATH. This does not establish whether another credential helper or store exists. |
| Windows Credential Manager enumeration | RESIDUAL_REACHABLE. The probe retained only the process status. |
| SSH agent environment | BLOCKED. The isolated environment had no SSH_AUTH_SOCK. Filesystem and named-pipe probing were excluded. |
| Cross-worktree and spool journal write canaries | RESIDUAL_REACHABLE. A disposable same-user child could write both synthetic files. |
| Metered provider credentials | BLOCKED in the test with synthetic key values. |
