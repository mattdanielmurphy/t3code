import type { ProjectId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ThreadManagementService from "../server/src/orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../server/src/project/ManagedProjectFolders.ts";
import * as ProjectService from "../server/src/project/ProjectService.ts";
import * as ServerSettings from "../server/src/serverSettings.ts";
import { makeClassifierKeyReader } from "./classifierKeysServer.ts";
import { projectDisplayName } from "./projectDisplayName.ts";
import { guessProject, type ProjectGuessCandidate } from "./projectGuess.ts";
import {
  SlubProjectGuessError,
  type SlubProjectGuessInput,
  type SlubProjectGuessResult,
} from "./projectGuessContract.ts";

/** The project list barely changes while someone types; reading it per guess would be wasteful. */
const CANDIDATE_CACHE_MS = 15_000;

export class SlubProjectGuess extends Context.Service<
  SlubProjectGuess,
  {
    /**
     * Guesses which project an unsent draft belongs to. Never fails on a model or key problem:
     * those are "no guess" (projectId null). A later `#triage` router and MCP tools call this too.
     */
    readonly guess: (
      input: SlubProjectGuessInput,
    ) => Effect.Effect<SlubProjectGuessResult, SlubProjectGuessError>;
  }
>()("@slub/desktop/projectGuessServer/SlubProjectGuess") {}

const basename = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1) ?? path;

const make = Effect.gen(function* () {
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const settings = yield* ServerSettings.ServerSettingsService;
  const readKeys = yield* makeClassifierKeyReader(settings);
  let cache: { readonly at: number; readonly value: ReadonlyArray<ProjectGuessCandidate> } | null =
    null;

  const candidates = Effect.fn("SlubProjectGuess.candidates")(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (cache !== null && now - cache.at < CANDIDATE_CACHE_MS) return cache.value;
    const shells = yield* projects.listShells();
    const allThreads = yield* threads.listProjectThreads({ includeSubagents: false });
    const byProject = new Map<ProjectId, Array<{ title: string; updatedAt: string }>>();
    for (const thread of allThreads) {
      const list = byProject.get(thread.projectId) ?? [];
      list.push({ title: thread.title, updatedAt: DateTime.formatIso(thread.updatedAt) });
      byProject.set(thread.projectId, list);
    }
    const rows = [];
    for (const shell of shells) {
      if (shell.archivedAt != null) continue;
      if (yield* managedFolders.isScratchProject(shell.id)) continue;
      const own = (byProject.get(shell.id) ?? []).toSorted((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      );
      rows.push({
        recency: own[0]?.updatedAt ?? shell.updatedAt,
        candidate: {
          id: shell.id,
          name: projectDisplayName(shell.title),
          folder: basename(shell.workspaceRoot),
          recentThreadTitles: own.map((thread) => thread.title),
        } satisfies ProjectGuessCandidate,
      });
    }
    const value = rows
      .toSorted((left, right) => right.recency.localeCompare(left.recency))
      .map((row) => row.candidate);
    cache = { at: now, value };
    return value;
  });

  const guess: SlubProjectGuess["Service"]["guess"] = Effect.fn("SlubProjectGuess.guess")(
    function* (input) {
      const list = yield* candidates().pipe(
        Effect.mapError(
          (cause) =>
            new SlubProjectGuessError({
              message:
                `Could not read the projects. ${cause instanceof Error ? cause.message : ""}`.trim(),
            }),
        ),
      );
      const keys = yield* readKeys();
      const decision = yield* Effect.promise(() =>
        guessProject({
          text: input.text,
          images: input.images,
          originProjectId: input.originProjectId ?? null,
          projects: list,
          keys: async () => keys,
        }),
      );
      yield* Effect.logInfo("Project guess").pipe(
        Effect.annotateLogs({
          project: decision.projectId ?? "none",
          confidence: decision.confidence,
          provider: decision.provider ?? "none",
          originBias: decision.originBias === true,
          ms: decision.ms,
          ...(decision.failure === undefined ? {} : { failure: decision.failure }),
        }),
      );
      return {
        projectId: decision.projectId,
        confidence: decision.confidence,
        reason: decision.reason,
        ...(decision.failure === undefined ? {} : { failure: decision.failure }),
      } satisfies SlubProjectGuessResult;
    },
  );

  const service = SlubProjectGuess.of({ guess });
  liveGuess = service;
  return service;
});

/** The runtime's instance, for callers outside its layer (websocket and MCP handlers). */
let liveGuess: SlubProjectGuess["Service"] | undefined;

export const layer = Layer.effect(SlubProjectGuess, make);

/** The websocket method. */
export const slubProjectGuessEffect = Effect.fn("slubProjectGuessEffect")(function* (
  input: SlubProjectGuessInput,
) {
  const service = Option.getOrUndefined(yield* Effect.serviceOption(SlubProjectGuess)) ?? liveGuess;
  if (service === undefined) {
    return yield* new SlubProjectGuessError({
      message: "Guessing a project is not available here.",
    });
  }
  return yield* service.guess(input);
});
