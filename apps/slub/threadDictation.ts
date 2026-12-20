import type {
  EnvironmentId,
  ProjectId,
  ScopedThreadRef,
  SpeechCustomWords,
} from "@t3tools/contracts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { readFreshSessionArm } from "~/components/chat/freshSessionArms";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject, readThreadShell } from "~/state/entities";
import { environmentThreadDetails } from "~/state/threads";
import { prepareDictation } from "./dictationContextContract";

/** Read the editor's loaded timeline once, including the assistant's streaming text.
 * Never consult global navigation — multiple threads can be mounted simultaneously. */
export function readThreadDictation(
  ref: ScopedThreadRef | null,
  environmentId: EnvironmentId,
  projectId: ProjectId | null | undefined,
  focus: readonly string[],
  vocabulary: SpeechCustomWords,
) {
  if (
    !ref ||
    ref.environmentId !== environmentId ||
    readFreshSessionArm(scopedThreadKey(ref)) !== undefined
  )
    return;
  const thread = readThreadShell(ref);
  if (!thread || thread.projectId !== projectId || thread.id !== ref.threadId) return;
  return prepareDictation({
    threadId: ref.threadId,
    rows: appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref)),
    title: thread.title,
    project: projectId ? readProject({ environmentId, projectId })?.title : null,
    focus,
    vocabulary,
  });
}
