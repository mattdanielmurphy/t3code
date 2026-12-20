import type { ScopedThreadRef } from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { readFreshSessionArm } from "~/components/chat/freshSessionArms";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadDetails } from "~/state/threads";

const spellingByRows = new WeakMap<object, { thread: string; words: Map<string, string> }>();

/** Exact names only. Never send the list to the spelling service or persistent dictionary. */
export function readThreadSpelling(ref: ScopedThreadRef | null) {
  if (!ref) return;
  const thread = scopedThreadKey(ref);
  if (readFreshSessionArm(thread) !== undefined) return;
  const rows = appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref));
  const cached = spellingByRows.get(rows);
  if (cached?.thread === thread) return cached;
  const words = new Map<string, string>();
  let messages = 0;
  for (const row of rows.slice(-80).reverse()) {
    if (row.visibility !== "local" || row.sourceThreadId !== ref.threadId) continue;
    const item = row.item;
    if (
      item.type !== "assistant_message" &&
      !(
        item.type === "user_message" &&
        item.createdBy === "user" &&
        !item.senderThreadId &&
        !item.scheduledTaskId
      )
    )
      continue;
    for (const line of item.text
      .slice(0, 2048)
      .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g, "")
      .split(/\r?\n/)) {
      if (
        /[/@=_\x60]|\w{24}|password|secret|token|api[ -]?key|bearer|credential|passphrase/i.test(
          line,
        )
      )
        continue;
      for (const [token] of line.matchAll(/\b[A-Z][a-zA-Z]{3,19}\b/g)) {
        // Uppercase in a message can just be emphasis. Infer only distinctive internal capitals.
        if (!/[a-z][A-Z]/.test(token)) continue;
        const lower = token.toLowerCase();
        if (!words.has(lower)) words.set(lower, token);
        if (words.size >= 64) break;
      }
      if (words.size >= 64) break;
    }
    if (words.size >= 64 || ++messages >= 10 || (item.type === "user_message" && item.freshContext))
      break;
  }
  const result = { thread, words };
  spellingByRows.set(rows, result);
  return result;
}
