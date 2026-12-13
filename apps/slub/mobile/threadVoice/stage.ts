// @effect-diagnostics nodeBuiltinImport:off -- Stage only the iPhone adapter, leaving upstream intact.
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { applyEdits } from "../../scripts/overlay.ts";
import { slub } from "../../scripts/paths.ts";

export function stageThreadVoice(target: string) {
  const here = path.join(slub, "mobile/threadVoice");
  const edit = (upstream: string, edits: { before: string; after: string }[], blob?: string) => {
    const file = path.join(target, upstream);
    const bytes = fs.readFileSync(file);
    // ThreadHeader and ThreadRouteScreen have already passed the manifest’s blob check.
    if (
      blob &&
      crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex") !==
        blob
    )
      throw new Error(`Review iPhone voice adapter for ${upstream}`);
    fs.writeFileSync(
      file,
      applyEdits(bytes.toString(), { upstream, edits, blob: blob ?? "", reason: "iPhone voice" }),
    );
  };
  const voice = path.join(target, "src/features/voice-input");
  fs.copyFileSync(path.join(here, "voiceDeadline.ts"), path.join(voice, "voiceDeadline.ts"));
  for (const file of ["threadVoice.ts", "threadVoiceReply.ts"])
    fs.copyFileSync(path.join(slub, file), path.join(voice, file));
  for (const file of [
    "phoneCall.ts",
    "ThreadVoiceSheet.tsx",
    "phoneCall.test.ts",
    "liveDictation.test.ts",
  ])
    fs.copyFileSync(path.join(here, file + ".template"), path.join(voice, file));
  const ios = "modules/t3-voice-transcription/ios";
  // The grant already names the only computer allowed to receive this audio.
  // Keep its local preview separate from a cloud provider's authoritative final.
  edit("src/features/voice-input/voiceDestination.ts", [
    { before: '...(connection && cloud?.provider === "deepgram"', after: "...(connection" },
    {
      before:
        '            url: (signal: AbortSignal) =>\n              runSpeech(getEnvironmentSpeechStreamUrl(connection, "deepgram"), signal, canSend),',
      after: `            previewOnly: !!cloud && cloud.provider !== "deepgram",
            url: async (signal: AbortSignal) => {
              if (cloud && cloud.provider !== "deepgram") {
                const status = await runSpeech(getEnvironmentSpeechStatus(connection), signal, canSend);
                if (!status.supported || status.state !== "ready" || !status.supportsStreaming)
                  throw new Error("Local preview unavailable");
              }
              return runSpeech(getEnvironmentSpeechStreamUrl(connection,
                cloud?.provider === "deepgram" ? "deepgram" : undefined), signal, canSend);
            },`,
    },
  ]);
  edit("src/features/voice-input/VoiceInputProvider.tsx", [
    {
      before: "live.transcriber(route.transcriber, route.live.url, route.live.canSend)",
      after:
        "live.transcriber(route.transcriber, route.live.url, route.live.canSend, route.live.previewOnly)",
    },
  ]);
  fs.copyFileSync(
    path.join(here, "ThreadVoiceIO.swift"),
    path.join(target, ios, "ThreadVoiceIO.swift"),
  );
  edit(
    ios + "/T3VoiceTranscriptionModule.swift",
    [
      {
        before: "  public func definition()",
        after: "  private let call = ThreadVoiceIO()\n\n  public func definition()",
      },
      {
        before: '    Name("T3VoiceTranscription")',
        after: `    Name("T3VoiceTranscription")
    Events("threadVoice")
    AsyncFunction("startThreadVoice") { (id: String) throws in
      try self.call.start(id) { [weak self] event in self?.sendEvent("threadVoice", event) }
    }.runOnQueue(.main)
    AsyncFunction("stopThreadVoice") { (id: String) in self.call.stop(id) }.runOnQueue(.main)
    AsyncFunction("sayThreadVoice") { (id: String, text: String, promise: Promise) in
      self.call.say(id, text) { ok in promise.resolve(ok) }
    }.runOnQueue(.main)
    AsyncFunction("quietThreadVoice") { (id: String) in self.call.quiet(id) }.runOnQueue(.main)
    OnDestroy { [call = self.call] in DispatchQueue.main.async { call.shutdown() } }`,
      },
    ],
    "f975854669dfc1547b974d4a2b3a27a19cdeb7dd",
  );
  edit(
    "src/lib/audioSession.ts",
    [
      {
        before: "export function acquireAudioSession(",
        after: `export function tryAcquireCallSession(cancel: () => void) {
  if (owner && !owner.released) return null;
  return acquireAudioSession("recording", cancel);
}

export function acquireAudioSession(`,
      },
    ],
    "5bbb4e3eb7ecc3b6b1c1ebe5bb6ddbc0ae862666",
  );
  edit("src/features/threads/ThreadRouteScreen.tsx", [
    {
      before: "<ThreadHeader\n              asanaProjectId",
      after: `<ThreadHeader
              voiceTarget={canOperateThread && selectedThreadDetail?.thread.id === selectedThread.id ? {
                environmentId: selectedThread.environmentId, threadId: selectedThread.id,
                runtimeMode: selectedThread.runtimeMode, interactionMode: selectedThread.interactionMode,
              } : null}
              asanaProjectId`,
    },
  ]);
  edit("src/features/threads/ThreadHeader.tsx", [
    {
      before: "export function ThreadHeader(props: {",
      after: `import { useThreadVoice, type VoiceTarget } from "../voice-input/ThreadVoiceSheet";

export function ThreadHeader(props: {
  readonly voiceTarget?: VoiceTarget | null;`,
    },
    {
      before: "  return (\n    <AppBar",
      after: `  const voice = useThreadVoice(props.voiceTarget, props.title);
  return (<>
    <AppBar`,
    },
    {
      before: "actions={[...actions, ...asanaActions]}",
      after: "actions={[...voice.actions, ...actions, ...asanaActions]}",
    },
    {
      before: "      hideBottomBorder\n    />",
      after: "      hideBottomBorder\n    />\n    {voice.sheet}\n    </>",
    },
  ]);
}
