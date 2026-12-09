# Q4M12Y26-P3:B4 · Local Grid worktree

The B4 panel at `/operator/grid` opens registered UTF-8 branch files, shows their diff against branch HEAD at registration, and saves drafts atomically to the linked worktree. The Grid's existing topology and motion-draft tools retain their regular entry point.

## Local setup

Use Linux with Git at `/usr/bin/git`, a local Portal database, and the repository's existing NextAuth credentials. From the root of the checkout containing B4, create a separate linked worktree on the B2-style build ref.

```sh
git worktree add -b jai/Q4M12Y26-P3/B4/build -- /absolute/path/to/b4-worktree HEAD
```

Set these variables in the local terminal. Use the email of the existing CONTROL_THREAD account with an operator or admin role. The current Portal credential provider issues the admin role as `ADMIN`.

| Variable | Value |
| --- | --- |
| `NODE_ENV` | `development` |
| `JAI_LOCAL_DEV_ONLY` | `1` |
| `JAI_GRID_WORKTREE` | Absolute, canonical path to the linked worktree |
| `JAI_GRID_CONTROL_THREAD_EMAIL` | Email of the CONTROL_THREAD account |
| `NEXTAUTH_URL` | `http://127.0.0.1:3214` |
| `NEXTAUTH_SECRET` | Existing local NextAuth secret |
| `DATABASE_URL` or `DIRECT_URL` | Existing local Portal database connection |
| `JAI_GRID_IDE` | Absolute path to an installed `jai-ide` outside both checkouts, with owner execute permission and support for `-- <worktree>` |
| `JAI_GRID_SPOOL_ROOT` and `JAI_GRID_MAILBOX` | Optional pair for an existing B1 mailbox |

Register 1–32 tracked text files, each up to 64 KiB, and start the local Grid from the same terminal.

```sh
pnpm --dir portal exec tsx src/lib/controlPlane/grid/local.ts serve README.md portal/src/app/operator/grid/page.tsx
```

Open `http://127.0.0.1:3214/operator/grid` directly and sign in with the configured account. The entry point binds IPv4 loopback and validates the actual socket peer and fixed host. It stamps Grid requests with a process-local proof. The page and operation handler each require that proof, the local development opt-in, a nonblank NextAuth secret, the fixed NextAuth URL, and the configured authenticated account. Operations also require the fixed loopback origin. In production, Vercel, and ordinary Portal dev, the B4 panel is unavailable.

Select **Load file** to see the draft and its saved diff. **Save draft** applies the edit to the registered file if its content still matches the loaded version. Reload after a concurrent change. Restart local Grid to register different files or capture a new branch HEAD or mailbox view. **Prepare JAI-IDE launch** validates the worktree and presents a fixed terminal command. Run that command from the source checkout with the same environment to launch JAI-IDE. The terminal launcher verifies the worktree again.

## Boundaries

- The terminal entry point resolves the linked Git worktree, its common directory and exact B4 build ref. It reads Git blobs with fixed local commands and a scrubbed environment. The HTTP handler uses the pinned text snapshot and contained filesystem operations.
- File operations resolve every directory component, check the linked worktree's identity and symbolic HEAD, and accept bounded, single-link regular files. The editor treats all files under `.nexus/`, `config/`, `roles/` and `.github/` as read-only, regardless of case. Staging, commits, pushes and PR operations remain separate Git actions.
- The optional mailbox panel displays a bounded B1 startup snapshot. The B2 runner retains its separate preflight and two-seat terminal workflow. B3 signing and approval stay in the interactive terminal. CONTROL_THREAD retains approval authority and the human merge.
- B4 grants zero gates and has zero live provider calls and $0.00 Layer-2 spend. The council output gate stays `DORMANT_PRESERVED`. Q4M12Y26-P4 retains the three-arm `AI | JAI::AGENT::ATLAS | JAI::DEV::BUILDER` benchmark and the five-slot live runtime. Chamber A is excluded from B4 evidence.

## Verification

Run the repository's Format 2 validator, required control-plane test discovery and runner, TypeScript, ESLint and workspace build. B4 suites use in-process Request objects, disposable Git worktrees, and a fixture executable for the launcher. They cover the peer and session fences, operation payloads, linked worktree identity, file and draft checks, concurrency checks, B1 display input, and the terminal launch boundary. These checks use zero live TCP listeners.

The one-line direct-run guard, `if (isDirectExecution(process.argv[1])) await runGridMain(process)`, has an accepted gap in end-to-end server coverage. The B4 verification fence excludes spawning a live listening server process. The suites call `runGridMain` and `runGridServer` with injected server primitives to exercise CLI startup, request and upgrade filtering, and signal and exit cleanup.
