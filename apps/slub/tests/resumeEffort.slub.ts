import { OrchestrationV2TurnItemJson, ProviderInstanceId } from "@t3tools/contracts";
import { notificationTurnItem } from "../../../packages/provider-core/src/server/notification.ts";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import {
  modelSwitchAnchorId,
  modelSwitchSince,
} from "../../server/src/orchestration-v2/modelSwitch.ts";

const decodeItem = Schema.decodeUnknownSync(OrchestrationV2TurnItemJson);
const encodeItem = Schema.encodeSync(OrchestrationV2TurnItemJson);
const notice = {
  notification: { source: { kind: "system" }, outcome: "updated", summary: "Resumed thread" },
} as const;
const prompt = decodeItem({
  id: "item:resume",
  threadId: "thread:work",
  runId: "run:resume",
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 2,
  status: "completed",
  title: null,
  startedAt: null,
  completedAt: null,
  updatedAt: "2026-12-09T19:06:20.400Z",
  type: "user_message",
  createdBy: "user",
  creationSource: "web",
  messageId: "message:resume",
  inputIntent: "turn_start",
  text: "",
  attachments: [],
});

const selection = (value: string) => ({
  instanceId: ProviderInstanceId.make("codex"),
  model: "test-model",
  options: [{ id: "reasoningEffort", value }],
});

it("keeps a manual resume effort change on the persisted notification", () => {
  const high = selection("high");
  const max = selection("max");
  const original = {
    ...high,
    options: [...high.options, { id: "effortAuto", value: true }],
  };
  const switchFields = modelSwitchSince({ runs: [], turnItems: [] }, max, original);
  const resumed = decodeItem(
    encodeItem(notificationTurnItem({ ...prompt, ...switchFields }, notice, [], true)),
  );
  expect(resumed).toMatchObject({
    type: "notification",
    summary: "Resumed thread",
    modelSwitch: { from: high, to: max },
  });
  expect(modelSwitchAnchorId(resumed)).toBe(prompt.runId);
});

it("omits the divider for a resume at the same effort and for automatic notifications", () => {
  const high = selection("high");
  const unchanged = modelSwitchSince({ runs: [], turnItems: [] }, high, high);
  expect(notificationTurnItem({ ...prompt, ...unchanged }, notice, [], true)).not.toHaveProperty(
    "modelSwitch",
  );
  expect(
    notificationTurnItem(
      { ...prompt, modelSwitch: { from: high, to: selection("max") } },
      notice,
      [],
    ),
  ).not.toHaveProperty("modelSwitch");
});
