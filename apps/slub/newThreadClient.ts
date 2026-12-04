import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { m } from "../web/src/i18n/messages";
import { appAtomRegistry } from "../web/src/rpc/atomRegistry";
import { serverEnvironment } from "../web/src/state/server";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import type { SlubNewThreadInput, SlubNewThreadResult } from "./newThreadContract.ts";

// The command is added by the overlay; upstream's untransformed types do not include it.
const commands = serverEnvironment as unknown as {
  slubNewThread: AtomCommand<
    { environmentId: EnvironmentId; input: SlubNewThreadInput },
    SlubNewThreadResult,
    unknown
  >;
};

export async function requestNewThread(input: {
  environmentId: EnvironmentId;
  input: SlubNewThreadInput;
}) {
  const progress = toastManager.add(
    stackedThreadToast({
      type: "loading",
      title: m(msg("Writing a handoff for a fresh session…")),
      timeout: 0,
    }),
  );
  const result = await runAtomCommand(appAtomRegistry, commands.slubNewThread, input, {
    reportFailure: false,
  });
  toastManager.close(progress);
  if (result._tag !== "Success") {
    toastManager.add(
      stackedThreadToast({ type: "error", title: m(msg("Could not start a fresh session")) }),
    );
    return null;
  }
  toastManager.add(
    stackedThreadToast({
      type: "success",
      title: m(msg("Handoff ready")),
      description:
        result.value.path === "agent"
          ? m(msg("Your next message starts a fresh session from the brief."))
          : m(msg("Your next message starts a fresh session from saved history.")),
    }),
  );
  return { ...result.value, threadId: ThreadId.make(result.value.threadId) };
}
