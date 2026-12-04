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
  toastManager.add(
    stackedThreadToast({ type: "info", title: m(msg("Preparing thread handoff…")) }),
  );
  const result = await runAtomCommand(appAtomRegistry, commands.slubNewThread, input, {
    reportFailure: false,
  });
  if (result._tag !== "Success") {
    toastManager.add(
      stackedThreadToast({ type: "error", title: m(msg("Could not start a new thread")) }),
    );
    return null;
  }
  toastManager.add(
    stackedThreadToast({
      type: "success",
      title:
        result.value.path === "agent"
          ? m(msg("New thread started with an agent brief"))
          : m(msg("New thread started with saved history")),
    }),
  );
  return { ...result.value, threadId: ThreadId.make(result.value.threadId) };
}
