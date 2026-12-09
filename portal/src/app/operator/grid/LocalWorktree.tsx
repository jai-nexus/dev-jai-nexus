"use client";

import { useState } from "react";
import type { Registration } from "@/lib/controlPlane/grid/worktree";

type Snapshot = { text: string; version: string; diff: string };
type Operation = "read" | "save" | "launch";
const operationFailed = "Worktree operation failed.";

export function LocalWorktree({
  branch, head, files, spool,
}: {
  branch: string;
  head: string;
  files: { path: string; writable: boolean }[];
  spool?: Registration["spool"];
}) {
  const [path, setPath] = useState(files[0]?.path ?? "");
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [draft, setDraft] = useState("");
  const [command, setCommand] = useState("");
  const [status, setStatus] = useState<{ message: string; error?: true }>();
  const [pending, setPending] = useState(false);
  const writable = files.find(file => file.path === path)?.writable;
  const dirty = snapshot !== undefined && snapshot.text !== draft;

  async function operate(operation: Operation) {
    setPending(true);
    setStatus(undefined);
    try {
      const data = operation === "launch" ? { operation } : operation === "read" ?
        { operation, path } : { operation, path, draft, version: snapshot?.version };
      const response = await fetch("/operator/grid/worktree", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        cache: "no-store",
      });
      const result = await response.json().catch(() => null) as Partial<Snapshot & { command: string; error: string }> | null;
      if (!response.ok || !result || typeof result.error === "string") throw new Error(result?.error || operationFailed);
      if (operation === "launch") {
        if (typeof result.command !== "string") throw new Error(operationFailed);
        setCommand(result.command);
      } else {
        const { text, version, diff } = result;
        if (typeof text !== "string" || typeof version !== "string" || typeof diff !== "string") throw new Error(operationFailed);
        setSnapshot({ text, version, diff });
        setDraft(text);
        setStatus({ message: operation === "save" ? "Saved to the worktree." : "File loaded." });
      }
    } catch (error) {
      setStatus({ message: error instanceof Error ? error.message : operationFailed, error: true });
    } finally {
      setPending(false);
    }
  }

  const button = "rounded border border-slate-600 px-3 py-1.5 text-sm hover:bg-slate-800 disabled:opacity-50";
  return (
    <section className="mx-auto my-6 max-w-6xl space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 text-slate-100"
      aria-labelledby="b4-worktree-title">
      <h2 id="b4-worktree-title" className="text-lg font-semibold">Local branch worktree</h2>
      <p className="break-all text-sm text-slate-300">
        <code>{branch}</code> · Diff base <code title={head}>{head.slice(0, 12)}</code>
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Branch file
          <select value={path} disabled={pending || dirty} className="max-w-full rounded border border-slate-700 bg-slate-950 p-2"
            onChange={event => {
              setPath(event.target.value);
              setSnapshot(undefined);
              setDraft("");
              setStatus(undefined);
            }}>
            {files.map(file => <option key={file.path} value={file.path}>{file.path}</option>)}
          </select>
        </label>
        <button type="button" className={button} disabled={!path || pending || dirty} onClick={() => void operate("read")}>
          Load file
        </button>
      </div>
      {snapshot && (
        <div className="space-y-3">
          <label className="grid gap-1 text-sm">
            {writable ? "Draft" : "Read-only file"}
            <textarea rows={12} value={draft} readOnly={!writable} disabled={pending} maxLength={65536} spellCheck={false}
              onChange={event => setDraft(event.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-950 p-3 font-mono text-sm" />
          </label>
          {writable && (
            <div className="flex gap-2">
              <button type="button" className={button} disabled={pending || !dirty} onClick={() => void operate("save")}>
                Save draft
              </button>
              <button type="button" className={button} disabled={pending || !dirty} onClick={() => setDraft(snapshot.text)}>
                Discard changes
              </button>
            </div>
          )}
          <details open>
            <summary className="cursor-pointer text-sm">Saved worktree diff</summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded bg-slate-950 p-3 text-xs">{snapshot.diff || "No changes from the diff base."}</pre>
          </details>
        </div>
      )}
      <div className="space-y-2">
        <button type="button" className={button} disabled={pending} onClick={() => void operate("launch")}>
          Prepare JAI-IDE launch
        </button>
        {command && (
          <label className="grid gap-1 text-sm">
            Run in a local terminal
            <input readOnly value={command} onFocus={event => event.target.select()}
              className="rounded border border-slate-700 bg-slate-950 p-2 font-mono text-xs" />
          </label>
        )}
      </div>
      {status?.error ? <p role="alert" className="text-sm text-amber-300">{status.message}</p> :
        <p role="status" className="text-sm text-slate-300">{pending ? "Working…" : status?.message}</p>}
      {spool && (
        <details>
          <summary className="cursor-pointer text-sm">B1 mailbox at Grid startup · {spool.count} events</summary>
          <p className="mt-2 break-all font-mono text-xs">Journal head {spool.head ?? "empty"}</p>
          <ul className="mt-2 space-y-1 text-sm">
            {spool.entries.map(entry => <li key={entry.packetId}><code>{entry.packetId}</code> · {entry.disposition}</li>)}
          </ul>
        </details>
      )}
      <p className="text-sm text-slate-400">CONTROL_THREAD approvals use the B3 terminal gate.</p>
    </section>
  );
}
