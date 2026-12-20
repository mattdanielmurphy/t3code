import "../../web/src/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../web/test/render";
import { toastManager } from "../../web/src/components/ui/toast";
import { RecentVoiceRecordings } from "../RecentVoiceRecordings";
import { useVoiceRecordingRecovery } from "../useVoiceRecordingRecovery";
import { VoiceRecordingStore, voiceRecordings } from "../voiceRecordingStore";

const transcribe = vi.hoisted(() =>
  vi.fn(async (_input: { pcm: Uint8Array }) => "The last sentence."),
);
vi.mock("../overrides/browserVoiceInput", () => ({ transcribeSavedAudio: transcribe }));
vi.mock("../../web/src/speech/useEnvironmentSpeechInput", () => ({
  useVoiceTranscriptionDestination: () => ({ onDevice: true, prepared: null }),
}));

function History() {
  useVoiceRecordingRecovery();
  return (
    <div className="bg-background p-3 text-foreground" style={{ width: 375 }}>
      <RecentVoiceRecordings />
    </div>
  );
}

it("offers interrupted audio, retries only missing audio and leaves copying to the user", async () => {
  using notice = vi.spyOn(toastManager, "add");
  using copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await using screen = await render(<History />);
  await voiceRecordings.initialize();
  const first = "Saved words. ".repeat(60).trim();
  let id = "";
  await act(async () => {
    id = voiceRecordings.create({
      ownerKey: "test",
      label: "Test recording",
      destination: "On device",
    });
    voiceRecordings.append(id, new Float32Array(480000).fill(0.1));
    voiceRecordings.append(id, new Float32Array(3200).fill(0.2));
    voiceRecordings.update(id, {
      status: "interrupted",
      transcript: first,
      segments: [{ start: 0, end: 480000, text: first }],
    });
    voiceRecordings.release(id);
    await voiceRecordings.flush();
  });
  try {
    expect(notice).toHaveBeenCalledOnce();
    expect(notice.mock.calls[0]?.[0].actionProps?.children).toBe("Open recordings");
    expect(transcribe).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    const retry = screen.getByRole("button", { name: "Retry transcription" });
    await expect.element(retry).toBeEnabled();
    const article = screen.container.querySelector("article")!;
    expect(article.scrollWidth).toBeLessThanOrEqual(article.clientWidth);
    await page.screenshot({ path: "../../slub/tmp/recovery-before.png" });
    await userEvent.click(retry);
    await expect.element(screen.getByText(/The last sentence\./)).toBeInTheDocument();
    const text = screen.getByText(/The last sentence\./).element();
    expect(text.scrollHeight).toBeGreaterThan(text.clientHeight);
    text.scrollTop = text.scrollHeight;
    await page.screenshot({ path: "../../slub/tmp/recovery-after.png" });
    expect(transcribe).toHaveBeenCalledOnce();
    expect(transcribe.mock.calls[0]?.[0].pcm.byteLength).toBe(3200 * 4);
    expect(copy).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Copy transcript" }));
    expect(copy).toHaveBeenCalledWith(first + " The last sentence.");
    await voiceRecordings.flush();
    const reopened = new VoiceRecordingStore();
    await reopened.initialize();
    expect(reopened.get(id)).toMatchObject({
      status: "done",
      transcript: first + " The last sentence.",
    });
    const tail = await reopened.read(id, 480000, 483200);
    expect(new Float32Array(await tail!.arrayBuffer())).toEqual(new Float32Array(3200).fill(0.2));
  } finally {
    voiceRecordings.delete(id);
    await voiceRecordings.flush();
  }
});
