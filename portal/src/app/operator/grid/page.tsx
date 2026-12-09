import { headers } from "next/headers";
import { getServerAuthSession } from "@/auth";
import { writablePath } from "@/lib/controlPlane/grid/containedFiles";
import { gridAccess, localDevelopment } from "@/lib/controlPlane/grid/localAccess";
import { assertWorktree, branch, registration } from "@/lib/controlPlane/grid/worktree";
import { loadGridConfig } from "@/lib/grid/gridConfig";
import { GridView } from "./GridView";
import { LocalWorktree } from "./LocalWorktree";

export const runtime = "nodejs";
export const revalidate = 0;

async function WorktreePanel() {
  if (!localDevelopment(process.env) ||
      await gridAccess(process.env, await headers(), "page", getServerAuthSession) !== 200) return null;

  let config;
  let files;
  try {
    config = registration(process.env);
    assertWorktree(config.worktree);
    files = config.files.map(({ path }) => ({ path, writable: writablePath(path) }));
  } catch {
    return <p role="status" className="mx-auto my-6 max-w-6xl text-sm text-amber-300">The registered B4 worktree is unavailable.</p>;
  }
  return <LocalWorktree branch={branch} head={config.head} files={files} spool={config.spool} />;
}

export default function GridPage() {
  return <><WorktreePanel /><GridView config={loadGridConfig()} /></>;
}
