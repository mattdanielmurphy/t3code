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
  const result = await runAtomCommand(appAtomRegistry, commands.slubNewThread, input, {
    reportFailure: false,
  });
  if (result._tag !== "Success") {
    toastManager.add(
      stackedThreadToast({ type: "error", title: m(msg("Could not start a fresh session")) }),
    );
    return null;
  }
  if (result.value.path === "history")
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: m(msg("Your next message will start a fresh session from saved history.")),
      }),
    );
  return { ...result.value, threadId: ThreadId.make(result.value.threadId) };
}
