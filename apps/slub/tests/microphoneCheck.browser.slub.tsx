import "../../web/src/index.css";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { afterEach, beforeAll, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { ComposerSpeechRecordingPill } from "../../web/src/components/chat/ComposerSpeechButton";
import { __setClientSettingsForTests, getClientSettings } from "../../web/src/hooks/useSettings";
import { render } from "../../web/test/render";
import { microphoneCheckStore } from "../microphoneCheck";
import { MicrophoneCheckStatus } from "../MicrophoneCheckPill";
import { microphoneRows } from "../MicrophonePicker";
import { createBrowserPcmCapture } from "../overrides/browserPcmCapture";
import { voiceRecordings } from "../voiceRecordingStore";

const NativeAudioContext = globalThis.AudioContext;

const DEVICES = [
  { deviceId: "default", label: "Default - MacBook Pro Microphone (Built-in)" },
  { deviceId: "built-in", label: "MacBook Pro Microphone (Built-in)" },
  { deviceId: "usb-mic", label: "Yeti USB Microphone" },
];

/**
 * Fake inputs: "usb-mic" plays a tone; everything else (the system default included) delivers
 * frames of exact zeros, like a muted or virtual input or a Bluetooth track Chromium keeps "live".
 */
function fakeMicrophones() {
  const contexts: AudioContext[] = [];
  const opened: string[] = [];
  const getUserMedia = vi.fn(async (constraints?: MediaStreamConstraints) => {
    const audio = constraints?.audio;
    const requested =
      typeof audio === "object" && audio !== null && typeof audio.deviceId === "object"
        ? String((audio.deviceId as { exact: string }).exact)
        : "";
    opened.push(requested);
    const context = new NativeAudioContext();
    contexts.push(context);
    await context.resume();
    const destination = context.createMediaStreamDestination();
    if (requested === "usb-mic") {
      const tone = context.createOscillator();
      tone.connect(destination);
      tone.start();
    } else {
      const flat = context.createConstantSource();
      flat.offset.value = 0;
      flat.connect(destination);
      flat.start();
    }
    const track = destination.stream.getAudioTracks()[0]!;
    const device = DEVICES.find((entry) => entry.deviceId === (requested || "default"))!;
    Object.defineProperty(track, "label", { value: device.label });
    Object.defineProperty(track, "getSettings", {
      value: () => ({ deviceId: device.deviceId }),
    });
    return destination.stream;
  });
  return {
    getUserMedia,
    opened,
    close: () => Promise.all(contexts.map((context) => context.close())),
  };
}

const enumerateDevices = async () =>
  DEVICES.map(
    (device) =>
      ({
        ...device,
        kind: "audioinput",
        groupId: device.deviceId,
        toJSON: () => device,
      }) as MediaDeviceInfo,
  );

// Audio contexts only start after a user gesture.
beforeAll(async () => {
  await userEvent.click(document.body);
});

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

const waitFor = async (check: () => boolean, ms = 12_000) => {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > ms) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

async function startCapture(microphoneId: string) {
  const onError = vi.fn();
  const capture = createBrowserPcmCapture(
    { getMicrophoneId: () => microphoneId, onLevel: () => {}, onDurationLimit: () => {}, onError },
    async () => ({ locale: "en", transcribe: async () => "words" }),
  );
  const controller = new AbortController();
  await capture.transcriber.prepare({ signal: controller.signal });
  await capture.recorder.prepareToRecordAsync();
  capture.recorder.record({ forDuration: 300 });
  return {
    capture,
    onError,
    id: capture.recordingId!,
    samples: () => voiceRecordings.get(capture.recordingId!)?.samples ?? 0,
    [Symbol.asyncDispose]: async () => {
      await capture.recorder.stop();
      controller.abort();
      capture.updateRecording({ status: "done", lastError: null });
    },
  };
}

it("restarts a flat microphone, then asks for one and keeps recording on the pick", async () => {
  const microphones = fakeMicrophones();
  using _media = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockImplementation(microphones.getUserMedia);
  try {
    await using recording = await startCapture("");
    const states: string[] = [];
    using _watch = {
      [Symbol.dispose]: microphoneCheckStore.subscribe(() => {
        const state = microphoneCheckStore.get().check?.state ?? "ok";
        if (states.at(-1) !== state) states.push(state);
      }),
    };
    await waitFor(() => microphoneCheckStore.get().check?.state === "silent");
    // One automatic restart on the same (system default) microphone came first.
    expect(microphones.opened).toEqual(["", ""]);
    expect(states).toEqual(["fixing", "ok", "silent"]);
    expect(microphoneCheckStore.get().device).toEqual({
      deviceId: "",
      label: "MacBook Pro Microphone (Built-in)",
    });
    const beforeSwitch = recording.samples();
    expect(beforeSwitch).toBeGreaterThan(0);

    microphoneCheckStore.get().switchTo!("usb-mic");
    await waitFor(() => microphones.opened.length === 3);
    expect(microphones.opened[2]).toBe("usb-mic");
    await waitFor(() => recording.samples() >= beforeSwitch + 32_000);
    // Same recording, nothing dropped, and the tone keeps the check quiet.
    expect(recording.capture.recordingId).toBe(recording.id);
    expect(microphoneCheckStore.get().check).toBeNull();
    expect(microphoneCheckStore.get().device?.deviceId).toBe("usb-mic");
    expect(recording.onError).not.toHaveBeenCalled();
  } finally {
    await microphones.close();
  }
}, 40_000);

it("leaves a microphone with sound alone", async () => {
  const microphones = fakeMicrophones();
  using _media = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockImplementation(microphones.getUserMedia);
  try {
    await using recording = await startCapture("usb-mic");
    await waitFor(() => recording.samples() >= 16_000 * 4.5);
    expect(microphones.opened).toEqual(["usb-mic"]);
    expect(microphoneCheckStore.get().check).toBeNull();
  } finally {
    await microphones.close();
  }
}, 30_000);

const RECORDING: VoiceInputState = { phase: "recording", error: null, errorAction: null };
const NO_SPEECH: VoiceInputState = {
  phase: "error",
  error: "No speech was detected.",
  errorAction: "retry",
  errorCode: "no-speech",
};

function Pill(props: { state: VoiceInputState; onStart?: () => void }) {
  return (
    // The app's own background, so dark mode screenshots read as they do in the app.
    // Tailwind does not read test files, so sizes are inline styles. The composer sits at the
    // bottom of the window, so the list opens upwards as it does there.
    <div
      className="flex flex-col justify-end bg-background p-2 text-foreground"
      style={{ position: "fixed", inset: 0 }}
    >
      <div className="flex items-center gap-1.5" style={{ width: 310 }}>
        <ComposerSpeechRecordingPill
          state={props.state}
          progress={null}
          level={0}
          recordingStartedAt={null}
          cancelShortcutLabel="Esc"
          onStart={props.onStart ?? (() => {})}
          onCancel={() => {}}
          onStop={() => {}}
          onSkipPostProcessing={() => {}}
        />
      </div>
    </div>
  );
}

it.each(["light", "dark"] as const)(
  "asks which microphone to use while recording on a silent one (%s)",
  async (theme) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS });
    using _devices = vi
      .spyOn(navigator.mediaDevices, "enumerateDevices")
      .mockImplementation(enumerateDevices);
    const switchTo = vi.fn();
    microphoneCheckStore.begin(`ui-${theme}`, switchTo);
    microphoneCheckStore.device(`ui-${theme}`, {
      deviceId: "",
      label: "MacBook Pro Microphone (Built-in)",
    });
    microphoneCheckStore.update(`ui-${theme}`, { state: "silent", device: null });
    await using _pill = await render(<Pill state={RECORDING} />);
    await expect.element(page.getByText("No sound is coming in")).toBeVisible();
    await expect
      .element(page.getByText(/Nothing is coming in from MacBook Pro Microphone \(Built-in\)/))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: /Yeti USB Microphone/ })).toBeVisible();
    await expect.element(page.getByText("Silent", { exact: true })).toBeVisible();
    await page.screenshot({ path: `../../slub/tmp/microphone-check-recording-${theme}.png` });
    // Required: an outside click does not close it.
    await userEvent.click(document.body, { position: { x: 5, y: 400 } });
    await expect.element(page.getByText("No sound is coming in")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: /Yeti USB Microphone/ }));
    expect(switchTo).toHaveBeenCalledWith("usb-mic");
    expect(getClientSettings().voiceMicrophones[0]).toEqual({
      kind: "device",
      deviceId: "usb-mic",
      label: "Yeti USB Microphone",
    });
    microphoneCheckStore.update(`ui-${theme}`, {
      state: "fixing",
      device: { deviceId: "usb-mic", label: "" },
    });
    await expect.element(page.getByText("Switching microphone…")).toBeVisible();
    microphoneCheckStore.update(`ui-${theme}`, null);
    await expect.element(page.getByText("No sound is coming in")).not.toBeInTheDocument();
    microphoneCheckStore.end(`ui-${theme}`);
  },
  20_000,
);

it.each(["light", "dark"] as const)(
  "offers the microphones after No speech, readable in a narrow pill (%s)",
  async (theme) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS });
    using _devices = vi
      .spyOn(navigator.mediaDevices, "enumerateDevices")
      .mockImplementation(enumerateDevices);
    microphoneCheckStore.begin(`ended-${theme}`, () => {});
    microphoneCheckStore.device(`ended-${theme}`, {
      deviceId: "built-in",
      label: "MacBook Pro Microphone (Built-in)",
    });
    microphoneCheckStore.end(`ended-${theme}`);
    const onStart = vi.fn();
    await using pill = await render(<Pill state={NO_SPEECH} onStart={onStart} />);
    const label = page.getByText("No speech heard");
    await expect.element(label).toBeVisible();
    const element = label.element() as HTMLElement;
    const capsule = pill.container.querySelector<HTMLElement>("[data-slot=voice-input-pill]")!;
    // Neither the error nor "Record again" is cut off in a 310px pill, the width in the report.
    const unclipped = (item: Element) => (item as HTMLElement).offsetWidth >= item.scrollWidth;
    const status = element.closest("[role=status]")!;
    const trigger = page.getByRole("button", { name: /Record again/ }).element();
    expect([unclipped(status), unclipped(trigger)]).toEqual([true, true]);
    expect(capsule.scrollWidth).toBeLessThanOrEqual(capsule.clientWidth);
    await expect.element(page.getByText("No speech was detected")).toBeVisible();
    await expect.element(page.getByText("Nothing heard", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Yeti USB Microphone/ })).toBeVisible();
    await page.screenshot({ path: `../../slub/tmp/microphone-check-no-speech-${theme}.png` });

    await userEvent.click(page.getByRole("button", { name: /System default/ }));
    expect(onStart).toHaveBeenCalledOnce();
    expect(getClientSettings().voiceMicrophones[0]).toEqual({ kind: "default" });
  },
  20_000,
);

it("lists System default with its device, then saved favourites first", () => {
  const rows = microphoneRows(
    DEVICES.map((device) => ({ ...device })),
    ["usb-mic"],
    "System default",
  );
  expect(rows).toEqual([
    { deviceId: "", name: "System default", detail: "MacBook Pro Microphone (Built-in)" },
    { deviceId: "usb-mic", name: "Yeti USB Microphone", detail: null },
    { deviceId: "built-in", name: "MacBook Pro Microphone (Built-in)", detail: null },
  ]);
});

it("shows the timer and waveform untouched while sound comes in", async () => {
  microphoneCheckStore.begin("plain", () => {});
  microphoneCheckStore.update("plain", { state: "silent", device: null });
  // A problem only shows on a recording pill; other phases keep their content.
  await using screen = await render(
    <MicrophoneCheckStatus recording={false} compact={false}>
      <span>0:04</span>
    </MicrophoneCheckStatus>,
  );
  await expect.element(screen.getByText("0:04")).toBeVisible();
  expect(page.getByText("No sound is coming in").elements()).toHaveLength(0);
  microphoneCheckStore.end("plain");
});
