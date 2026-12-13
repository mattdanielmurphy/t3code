import {
  AuthSettingsWriteScope,
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ScheduledTaskId,
  ServerSettings,
  ServerSettingsPatch,
  ThreadId,
  requiredScopesForServerSettingsPatch,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../../web/src/test-fixtures.ts";
import {
  projectChainIds,
  projectChains,
  resumesProjectTask,
  ungroupedTasks,
} from "../projectChains.ts";

const environmentId = EnvironmentId.make("local");
const id = ProjectId.make("real");
const project = { environmentId, id, title: "Example" };
const group = { memberProjects: [project], archived: false };
const settings = { slubProjectChainIds: [id] };
const configs = new Map([[environmentId, { settings }]]);
const decode = Schema.decodeUnknownSync(ServerSettings);
const decodePatch = Schema.decodeUnknownSync(ServerSettingsPatch);

it("round-trips the local opt-in behind the server settings grant and defaults off", () => {
  const patch = decodePatch(settings);
  expect(projectChainIds(decode({}))).toEqual([]);
  expect(projectChainIds(decode(patch))).toEqual([id]);
  expect(requiredScopesForServerSettingsPatch(patch)).toEqual([AuthSettingsWriteScope]);
  expect(projectChainIds(decode({ slubProjectChainIds: [] }))).toEqual([]);
});
const at = "2026-01-01T00:00:00.000Z";
const later = "2026-10-01T00:00:00.000Z";
const worker = (name: string, time = at) =>
  makeThreadFixture({
    environmentId,
    projectId: id,
    id: ThreadId.make(name),
    title: name,
    createdAt: time,
    latestUserAuthoredMessageAt: time,
  });
const prior = {
  ...worker("held"),
  settledAt: at,
  settledOverride: "settled" as const,
  runtimeMode: "approval-required" as const,
  settlements: [{ outcome: "on_hold" as const, note: "Wait for approval", settledAt: at }],
};

it("keeps a settled project visible, then selects the new task without modifying a held worker", () => {
  const draft = {
    ...worker("draft", later),
    latestUserAuthoredMessageAt: null,
    latestUserMessageAt: null,
  };
  const [quiet] = projectChains([group], configs, [prior, draft]);
  expect(quiet?.settled).toBe(true);
  expect(quiet?.tasks).toEqual([prior]);
  const current = worker("new", later);
  const [revived] = projectChains([group], configs, [
    { ...prior, updatedAt: later, latestUserMessageAt: later },
    current,
    current,
  ]);
  expect(revived?.key).toBe(quiet?.key);
  expect(revived?.settled).toBe(false);
  expect(revived?.tasks.map((t) => t.id)).toEqual([current.id, prior.id]);
  expect(revived?.tasks[1]?.runtimeMode).toBe("approval-required");
  expect(revived?.tasks[1]).toMatchObject({ settlements: prior.settlements });
  expect(revived?.tasks[1]?.settledAt).toBe(at);
  expect(revived?.tasks[0]).toBe(current);
  expect(projectChains([group], configs, [])[0]?.key).toBe(quiet?.key);
});

it("retains distinct simultaneous web and MCP tasks and ignores progress for task ordering", () => {
  const web = { ...worker("web", later), worktreePath: "/projects/example-web" };
  const base = worker("agent", later);
  const agent = {
    ...base,
    latestUserAuthoredMessageAt: null,
    latestUserMessageAt: later,
    source: { ...base.source, creationSource: "mcp" as const, createdBy: "agent" as const },
  };
  const first = projectChains([group], configs, [web, agent, prior]);
  const second = projectChains([group], configs, [prior, agent, web, agent]);
  expect(first).toHaveLength(1);
  expect(first).toEqual(second);
  expect(first[0]?.tasks).toHaveLength(3);
  expect(first[0]?.tasks).toContain(web);
  expect(first[0]?.tasks).toContain(agent);
});

it("leaves scratch, archived, unrelated projects, child agents and other environments separate", () => {
  const other = { ...worker("work"), environmentId: EnvironmentId.make("remote") };
  const child = {
    ...prior,
    lineage: { ...prior.lineage, parentThreadId: ThreadId.make("parent") },
  };
  const active = worker("active");
  const scheduled = { ...active, source: { ...active.source, slubScheduledOrigin: true as const } };
  expect(projectChains([group], configs, [prior, scheduled])[0]?.settled).toBe(true);
  expect(projectChains([group], new Map(), [active])).toEqual([]);
  expect(
    projectChains(
      [
        { ...group, isScratch: true },
        { ...group, archived: true },
      ],
      configs,
      [active],
    ),
  ).toEqual([]);
  const chains = projectChains([group], configs, [
    other,
    child,
    active,
    { ...active, projectId: ProjectId.make("elsewhere") },
  ]);
  expect(chains[0]?.tasks).toEqual([active]);
  expect(ungroupedTasks(chains, [other, active], () => false)).toEqual([other]);
  expect(ungroupedTasks(chains, [active], () => true)).toEqual([active]);
  const pending = { ...active, hasPendingApprovals: true };
  const pinned = { ...worker("pinned"), pinnedAt: at };
  expect(
    ungroupedTasks(
      projectChains([group], configs, [pending, pinned]),
      [pending, pinned],
      () => false,
    ),
  ).toEqual([pending, pinned]);
});

it("distinguishes user work from callbacks, scheduled sends, and automatic continuations", () => {
  const message = {
    type: "message.dispatch",
    threadId: prior.id,
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make("send"),
    messageId: MessageId.make("msg"),
    text: "resume",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
  } as const;
  expect(resumesProjectTask(message)).toBe(true);
  expect(
    resumesProjectTask({
      ...message,
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: ThreadId.make("sender"),
    }),
  ).toBe(false);
  expect(resumesProjectTask({ ...message, scheduledTaskId: ScheduledTaskId.make("daily") })).toBe(
    false,
  );
  expect(resumesProjectTask({ ...message, createdBy: "system" })).toBe(false);
});
