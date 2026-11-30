import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { msg } from "gt-react";
import { stackedThreadToast, toastManager } from "../web/src/components/ui/toast";
import { m } from "../web/src/i18n/messages";
import { threadEnvironment } from "../web/src/state/threads";
import {
  threadTriagePermitted,
  useOrchestrationCommand,
} from "../web/src/state/use-orchestration-command";
import { cleanSettlementInput, type ThreadSettlementInput } from "./settlement";

// An override adds this command to the thread commands, and the overlay's own typecheck runs
// against upstream alone, so it is reached by name here. It takes the same input as `settle`.
const settleWithSettlement = (
  threadEnvironment as unknown as { readonly settleWithSettlement: typeof threadEnvironment.settle }
).settleWithSettlement;

/**
 * Settles the thread with a note and outcome. Settling an already settled thread keeps its settle
 * time and replaces its Settlement, so the same call adds a note afterwards. Resolves true when the
 * server accepted it; a failure is toasted here.
 */
export function useSaveSettlement(environmentId: EnvironmentId, threadId: ThreadId) {
  const settle = useOrchestrationCommand(
    settleWithSettlement,
    { reportFailure: false },
    threadTriagePermitted,
  );
  return async (input: ThreadSettlementInput): Promise<boolean> => {
    const settlement = cleanSettlementInput(input);
    if (settlement === undefined) return false;
    const command = { threadId, settlement };
    const result = await settle({ environmentId, input: command });
    if (result._tag !== "Failure") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Failed to save settlement")),
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
        }),
      );
    }
    return false;
  };
}
