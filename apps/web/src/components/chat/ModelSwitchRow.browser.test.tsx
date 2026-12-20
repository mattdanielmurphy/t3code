import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { ModelSwitchRow } from "./V2LifecycleRow";
import "~/index.css";

const instanceId = ProviderInstanceId.make("test");
const from = { instanceId, model: "before" };
const to = { instanceId, model: "after" };

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadProjection: (() => ({
    projection: {
      runs: [from, to].map((modelSelection, ordinal) => ({
        id: String(ordinal),
        ordinal,
        modelSelection,
        contextHandoffId: null,
        providerThreadId: "same",
      })),
    },
  })) as never,
}));

it.each(["light", "dark"])(
  "shows the model change and its actual continuation message on demand in %s",
  async (theme) => {
    await using screen = await render(
      <div className={theme}>
        <ModelSwitchRow
          environmentId={EnvironmentId.make("local")}
          threadRef={null}
          runId="1"
          modelSwitch={{ from, to }}
          fresh={false}
          agentNote="Continue after restart."
        />
      </div>,
    );
    expect(screen.container.textContent).not.toContain("Continue after restart.");
    const button = screen.getByRole("button", { name: "Show what carried over" });
    await button.click();
    expect(screen.container.textContent).toContain("Both models used the same conversation");
    expect(screen.container.textContent).toContain("Continue after restart.");
    await screen.getByRole("button", { name: "Hide model change details" }).click();
    expect(screen.container.textContent).not.toContain("Continue after restart.");
  },
);
