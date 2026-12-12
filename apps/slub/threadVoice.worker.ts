import { synthesizeReply } from "./threadVoiceSynthesis";

self.onmessage = ({ data }: MessageEvent<{ module: WebAssembly.Module; text: string }>) => {
  void synthesizeReply(data.module, data.text).then(
    (buffer) => self.postMessage(buffer, { transfer: [buffer] }),
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Dedicated worker.
    () => self.postMessage(null),
  );
};
