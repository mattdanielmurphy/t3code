import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { archiveEnabled, createArchiveTransport } from "../../speech/DictationArchive.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const send = createArchiveTransport();

export const dictationArchiveEnabled = DesktopIpc.makeSyncIpcMethod({
  channel: IpcChannels.DICTATION_ARCHIVE_ENABLED_CHANNEL,
  result: Schema.Boolean,
  handler: () => Effect.sync(() => archiveEnabled()),
});

export const archiveDictation = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.ARCHIVE_DICTATION_CHANNEL,
  payload: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("begin"), metadata: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("audio"), pcm: Schema.Uint8Array }),
    Schema.Struct({ kind: Schema.Literals(["finish", "cancel"]) }),
  ]),
  result: Schema.Literals(["ok", "low", "error"]),
  handler: (packet, event) =>
    Effect.promise(async () => {
      if (!event) return "error" as const;
      return send(event.sender.id, packet).catch(() => "error" as const);
    }),
});
