// @effect-diagnostics nodeBuiltinImport:off -- Also read synchronously by the startup attachment sweep.
// @effect-diagnostics globalDate:off -- Called by a synchronous filesystem sweep outside Effect.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const manifestName = ".slub-draft-attachments.json";

export function draftAttachmentProtected(directory: string, id: string, now = Date.now()): boolean {
  try {
    const saved = JSON.parse(NodeFS.readFileSync(NodePath.join(directory, manifestName), "utf8")) as Record<
      string,
      number
    >;
    return (saved[id] ?? 0) > now;
  } catch (error) {
    // An unreadable manifest must not turn a temporary filesystem error into lost draft files.
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

export function protectDraftAttachments(
  directory: string,
  attachments: Record<string, number>,
): void {
  NodeFS.mkdirSync(directory, { recursive: true });
  const destination = NodePath.join(directory, manifestName);
  const staging = `${destination}.next`;
  NodeFS.writeFileSync(staging, JSON.stringify(attachments), { mode: 0o600 });
  NodeFS.renameSync(staging, destination);
}
