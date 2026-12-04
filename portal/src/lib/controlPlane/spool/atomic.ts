import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, openSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

// Node cannot open directory handles on Windows. Keep a short-lived native flush
// worker so a burst of writes does not launch a PowerShell process per packet.
const windowsWorker = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "using Microsoft.Win32.SafeHandles;",
  "public static class JaiSpoolDirectory {",
  "  [DllImport(\"kernel32.dll\", CharSet=CharSet.Unicode, SetLastError=true)]",
  "  static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);",
  "  [DllImport(\"kernel32.dll\", SetLastError=true)]",
  "  static extern bool FlushFileBuffers(SafeFileHandle handle);",
  "  public static int Flush(string path) {",
  "    using (var handle = CreateFile(path, 0x40000000, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {",
  "      if (handle.IsInvalid) return Marshal.GetLastWin32Error();",
  "      return FlushFileBuffers(handle) ? 0 : Marshal.GetLastWin32Error();",
  "    }",
  "  }",
  "}",
  "'@",
  "while ($null -ne ($line = [Console]::ReadLine())) {",
  "  $directory = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))",
  "  [Console]::WriteLine([JaiSpoolDirectory]::Flush($directory))",
  "}",
].join("\n");

type Flush = (directory: string) => Promise<void>;
let worker: Flush | undefined;

function startWorker(): Flush {
  const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
    Buffer.from(windowsWorker, "utf16le").toString("base64")],
  { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  type Request = { resolve: () => void; reject: (error: Error) => void };
  const requests: Request[] = [];
  let idle: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  child.stderr.resume();

  function stop(error: Error) {
    clearTimeout(idle);
    clearTimeout(deadline);
    if (worker === send) worker = undefined;
    for (const request of requests.splice(0)) request.reject(error);
    child.kill();
  }

  function watch() {
    clearTimeout(deadline);
    if (requests.length) deadline = setTimeout(() => stop(new Error("Windows directory flush timed out")), 15000);
  }

  function send(directory: string) {
    clearTimeout(idle);
    return new Promise<void>((resolve, reject) => {
      requests.push({ resolve, reject });
      child.stdin.write(Buffer.from(directory, "utf8").toString("base64") + "\n");
      if (requests.length === 1) watch();
    });
  }

  createInterface({ input: child.stdout }).on("line", (line: string) => {
    const request = requests.shift();
    if (!request) return stop(new Error("Unexpected Windows directory flush response"));
    if (line === "0") request.resolve();
    else request.reject(new Error("Windows directory flush failed: " + line));
    watch();
    if (!requests.length) {
      idle = setTimeout(() => {
        if (worker === send) worker = undefined;
        child.stdin.end();
      }, 250);
    }
  });
  child.once("error", stop);
  child.stdin.on("error", stop);
  child.once("close", () => stop(new Error("Windows directory flush worker closed")));
  return send;
}

export async function flushDirectory(directory: string) {
  if (process.platform === "win32") {
    await (worker ??= startWorker())(directory);
    return;
  }
  const fd = openSync(directory, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export type AtomicPhase = "temporary-written" | "file-flushed" | "renamed" | "directory-flushed";

export async function atomicWrite(directory: string, filename: string, bytes: string,
  checkpoint?: (phase: AtomicPhase) => void) {
  const temporary = join(directory, "." + randomUUID() + ".tmp");
  const fd = openSync(temporary, "wx", 0o600);
  let renamed = false;
  try {
    try {
      writeFileSync(fd, bytes, "utf8");
      checkpoint?.("temporary-written");
      fsyncSync(fd);
      checkpoint?.("file-flushed");
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, join(directory, filename));
    renamed = true;
    checkpoint?.("renamed");
    await flushDirectory(directory);
    checkpoint?.("directory-flushed");
  } finally {
    if (!renamed) unlinkSync(temporary);
  }
}
