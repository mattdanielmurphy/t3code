import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  MessageId,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  ThreadId,
  type EnvironmentId,
  type ModelSelection,
  type ProjectId,
  type ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
} from "../lib/modelOptions";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentProjects } from "../state/projects";
import type { QueuedThreadMessage } from "../state/thread-outbox-model";
import { planSend, projectTagTokens, type SendComponent } from "./projectTags";

export function mobileProjectTagPlan(
  text: string,
  projectId: ProjectId,
  modelSelection: ModelSelection,
) {
  return projectTagTokens(text).length
    ? planSend({ text, projectId, modelSelection, thinkingLevel: null })
    : null;
}

export function resolveMobileProjectRoutes(
  plan: ReadonlyArray<SendComponent>,
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
  serverConfig: T3ServerConfig | null | undefined,
) {
  return plan.flatMap((component) => {
    if (component.target !== "new") return [];
    const project = projects.find(
      (candidate) =>
        candidate.environmentId === environmentId &&
        candidate.id === component.projectId &&
        candidate.archivedAt == null &&
        !candidate.isScratch,
    );
    if (!project)
      throw new Error(
        m(msg("A tagged project is no longer available. Remove its tag and try again.")),
      );
    if (
      serverConfig &&
      isModelSelectionUnavailable(serverConfig, component.modelSelection, project.id)
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        serverConfig,
        component.modelSelection,
        project.id,
      );
      throw new Error(`${title}. ${detail}`);
    }
    return [{ component, project }];
  });
}

export function readMobileProjectRoutes(
  plan: ReadonlyArray<SendComponent>,
  environmentId: EnvironmentId,
  serverConfig: T3ServerConfig | null | undefined,
) {
  if (plan.some((component) => component.text.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS))
    throw new Error(m(msg("The routed message is too long. Shorten the draft and try again.")));
  return resolveMobileProjectRoutes(
    plan,
    appAtomRegistry.get(environmentProjects.projectsAtom),
    environmentId,
    serverConfig,
  );
}

/** Only explicitly referenced files are copied into the destination's message. */
export function mobileProjectRouteMessages(
  routes: ReturnType<typeof resolveMobileProjectRoutes>,
  source: Pick<QueuedThreadMessage, "context" | "attachments" | "runtimeMode" | "createdAt">,
  newId: () => string,
): QueuedThreadMessage[] {
  return routes.map(({ component, project }) => {
    const referenced = new Set(
      collectComposerContextReferences(component.text).map((ref) => ref.contextId),
    );
    const records = (source.context?.records ?? []).flatMap((record) =>
      (record.kind === "image" || record.kind === "file") &&
      "attachmentId" in record &&
      referenced.has(record.contextId)
        ? [record]
        : [],
    );
    const attachmentIds = new Set<string>(records.map((record) => record.attachmentId));
    return {
      environmentId: project.environmentId,
      threadId: ThreadId.make(newId()),
      messageId: MessageId.make(newId()),
      commandId: CommandId.make(newId()),
      text: component.text,
      attachments: source.attachments.filter((attachment) => attachmentIds.has(attachment.id)),
      ...(records.length ? { context: { version: 1, records } } : {}),
      modelSelection: component.modelSelection,
      runtimeMode: source.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      createdAt: source.createdAt,
      creation: {
        projectId: project.id,
        projectTitle: project.title,
        projectCwd: project.workspaceRoot,
        workspaceMode: "local",
        branch: null,
        worktreePath: null,
      },
    };
  });
}
