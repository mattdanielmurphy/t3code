import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../web/test/render";
import { SettlementEditorButton } from "../SettlementLines";
import "../../web/src/index.css";

const save = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../useSaveSettlement", () => ({ useSaveSettlement: () => save }));

it.each(["Meta", "Control"])(
  "adds lines with Enter and saves the note with %s+Enter",
  async (key) => {
    save.mockClear();
    const attachments = [
      {
        type: "image" as const,
        id: "pending-0b8f1c2e-1111-4222-8333-444455556666",
        name: "screenshot.png",
        mimeType: "image/png",
        sizeBytes: 1234,
      },
    ];
    await using screen = await render(
      <SettlementEditorButton
        environmentId={EnvironmentId.make("fixture")}
        threadId={ThreadId.make("settlement")}
        label="Edit note"
        initial={{
          settledAt: "2026-12-01T10:00:00Z",
          note: "First",
          outcome: "worked",
          attachments,
        }}
      />,
    );
    await userEvent.click(screen.getByText("Edit note"));
    const note = page.getByRole("textbox", { name: "Note" });
    await expect.element(note).toHaveFocus();
    await userEvent.keyboard("{Enter}Next -> step");
    expect(save).not.toHaveBeenCalled();
    await userEvent.keyboard(`{${key}>}{Enter}{/${key}}`);
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledWith({
      note: "First\nNext → step",
      outcome: "worked",
      attachments,
    });
    await expect.element(note).not.toBeInTheDocument();
  },
);
