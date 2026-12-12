import { File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";

// Flite's filesystem and stdio are private, in-memory buffers. No host directories,
// environment variables, speaker devices or network handles are exposed to the module.
export async function synthesizeReply(module: WebAssembly.Module, text: string) {
  const output = new File([]);
  const wasi = new WASI(
    ["flite", "-voice", "slt", "-t", text, "-o", "reply.wav"],
    [],
    [
      new OpenFile(new File([])),
      new OpenFile(new File([])),
      new OpenFile(new File([])),
      new PreopenDirectory(".", new Map([["reply.wav", output]])),
    ],
    { debug: false },
  );
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  if (wasi.start(instance as Parameters<WASI["start"]>[0]) !== 0 || output.data.length <= 44)
    throw new Error("Local speech synthesis failed");
  return output.data.slice().buffer;
}
