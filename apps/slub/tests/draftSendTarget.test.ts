import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const moveDraftToProject = vi.fn((_draftId: string, _project: unknown) => true);
let session: { environmentId: string; projectId: string } | null;
const projects = [
  { environmentId: "env-1", id: "proj-a", title: "A" },
  { environmentId: "env-1", id: "proj-b", title: "B" },
];

vi.mock("../../web/src/composerDraftStore", () => ({
  useComposerDraftStore: { getState: () => ({ getDraftSession: () => session }) },
}));
vi.mock("../../web/src/lib/moveDraftToProject", () => ({
  moveDraftToProject: (draftId: string, project: unknown) => moveDraftToProject(draftId, project),
}));
vi.mock("../../web/src/rpc/atomRegistry", () => ({ appAtomRegistry: {} }));
vi.mock("../../web/src/state/entities", () => ({ readProjects: () => projects }));
vi.mock("../../web/src/state/server", () => ({ serverEnvironment: {} }));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({ runAtomCommand: vi.fn() }));
vi.mock("@t3tools/client-runtime/state/projects", () => ({ isScratchProject: () => false }));
vi.mock("react", () => ({ useSyncExternalStore: () => null }));

const { chooseProjectForDraft, retargetDraftToChoice } = await import("../draftSendTarget.ts");
const draftId = "draft-1" as never;

beforeEach(() => {
  moveDraftToProject.mockClear();
  session = { environmentId: "env-1", projectId: "scratch" };
  chooseProjectForDraft(draftId, { kind: "auto" });
});

it("moves the draft into the project the user picked, before it is sent", () => {
  chooseProjectForDraft(draftId, {
    kind: "project",
    project: { environmentId: EnvironmentId.make("env-1"), projectId: ProjectId.make("proj-b") },
  });
  expect(retargetDraftToChoice(draftId)).toBe(true);
  expect(moveDraftToProject).toHaveBeenCalledWith(draftId, projects[1]);
});

it("moves it only once: the spent choice is cleared", () => {
  chooseProjectForDraft(draftId, {
    kind: "project",
    project: { environmentId: EnvironmentId.make("env-1"), projectId: ProjectId.make("proj-a") },
  });
  expect(retargetDraftToChoice(draftId)).toBe(true);
  expect(retargetDraftToChoice(draftId)).toBe(false);
  expect(moveDraftToProject).toHaveBeenCalledTimes(1);
});

it("leaves the draft projectless when the user picked No project or the target is Auto", () => {
  expect(retargetDraftToChoice(draftId)).toBe(false);
  chooseProjectForDraft(draftId, { kind: "none" });
  expect(retargetDraftToChoice(draftId)).toBe(false);
  expect(moveDraftToProject).not.toHaveBeenCalled();
});

it("does nothing when the draft is already in that project or the project is gone", () => {
  session = { environmentId: "env-1", projectId: "proj-a" };
  chooseProjectForDraft(draftId, {
    kind: "project",
    project: { environmentId: EnvironmentId.make("env-1"), projectId: ProjectId.make("proj-a") },
  });
  expect(retargetDraftToChoice(draftId)).toBe(false);
  chooseProjectForDraft(draftId, {
    kind: "project",
    project: { environmentId: EnvironmentId.make("env-1"), projectId: ProjectId.make("deleted") },
  });
  expect(retargetDraftToChoice(draftId)).toBe(false);
  expect(moveDraftToProject).not.toHaveBeenCalled();
});
