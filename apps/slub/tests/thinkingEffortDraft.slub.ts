import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type ProviderOptionSelection,
} from "@t3tools/contracts";
import { beforeEach, expect, it } from "vite-plus/test";

import { useComposerDraftStore } from "../../web/src/composerDraftStore";
import { releaseOneShotEffort } from "../thinkingEffortDraft.ts";

const ENVIRONMENT = EnvironmentId.make("environment-local");
const CODEX = ProviderInstanceId.make("codex");
const CODEX_DRIVER = ProviderDriverKind.make("codex");
const ref = (id: string) => scopeThreadRef(ENVIRONMENT, ThreadId.make(id));
const options = (...pairs: Array<[string, string | boolean]>): ProviderOptionSelection[] =>
  pairs.map(([id, value]) => ({ id, value }));

beforeEach(() => {
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    stickyModelSelectionByProvider: {},
    stickyOptionsByModelByProvider: {},
    stickyActiveProvider: null,
  });
});

const pick = (target: ReturnType<typeof ref>, value: ProviderOptionSelection[]) =>
  useComposerDraftStore.getState().setProviderModelOptions(target, CODEX_DRIVER, value, {
    instanceId: CODEX,
    model: "gpt-5.5",
    persistSticky: true,
  });

it("does not remember a one-shot effort pick for the next new thread", () => {
  pick(ref("thread-a"), options(["reasoningEffort", "low"]));
  // This prompt still uses the pick.
  const draft = useComposerDraftStore.getState().draftsByThreadKey["environment-local:thread-a"];
  expect(draft?.modelSelectionByProvider[CODEX]?.options).toEqual(
    options(["reasoningEffort", "low"]),
  );

  useComposerDraftStore.getState().applyStickyState(ref("thread-b"));
  const next = useComposerDraftStore.getState().draftsByThreadKey["environment-local:thread-b"];
  expect(next?.modelSelectionByProvider[CODEX]?.options ?? []).toEqual([]);
  expect(useComposerDraftStore.getState().stickyOptionsByModelByProvider[CODEX]).toEqual({});
});

it("still remembers other traits chosen with the effort pick", () => {
  pick(ref("thread-a"), options(["reasoningEffort", "low"], ["fastMode", true]));
  useComposerDraftStore.getState().applyStickyState(ref("thread-b"));
  const next = useComposerDraftStore.getState().draftsByThreadKey["environment-local:thread-b"];
  expect(next?.modelSelectionByProvider[CODEX]?.options).toEqual(options(["fastMode", true]));
});

it("clears effort a previous version left in the sticky state once the prompt is sent", () => {
  useComposerDraftStore.setState({
    stickyModelSelectionByProvider: {
      [CODEX]: {
        instanceId: CODEX,
        model: "gpt-5.5",
        options: options(["reasoningEffort", "low"]),
      },
    },
    stickyOptionsByModelByProvider: { [CODEX]: { "gpt-5.5": options(["reasoningEffort", "low"]) } },
    stickyActiveProvider: CODEX,
  });
  pick(ref("thread-a"), options(["reasoningEffort", "high"]));
  releaseOneShotEffort(ref("thread-a"), "codex");
  const state = useComposerDraftStore.getState();
  expect(state.stickyModelSelectionByProvider[CODEX]?.options).toBeUndefined();
  expect(state.stickyOptionsByModelByProvider[CODEX]).toEqual({});
  expect(state.draftsByThreadKey["environment-local:thread-a"]).toBeUndefined();
});
