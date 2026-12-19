import { describe, expect, it } from "vite-plus/test";
import { ThreadDraftReplica } from "../threadDraftReplica";

const snapshot = (revision: number, text: string) => ({ owner: "local-owner", revision, text });

describe("existing-thread draft sync", () => {
  it("rebases rapid typing after the earlier write is acknowledged", () => {
    const replica = new ThreadDraftReplica(snapshot(0, ""), null, "");
    replica.edit("first");
    const sent = replica.pending;
    replica.edit("newer");
    replica.receive(snapshot(1, "first"), sent);
    expect(replica.text).toBe("newer");
    expect(replica.write).toEqual({ revision: 1, text: "newer" });
    replica.receive(snapshot(0, ""), null);
    expect(replica.write?.revision).toBe(1);
    replica.receive(snapshot(2, "newer"), replica.pending);
    expect(replica.pending).toBeNull();
  });

  it("does not replay an offline draft over a newer edit or a sent draft", () => {
    const replica = new ThreadDraftReplica(snapshot(1, "old"), null, "");
    replica.edit("offline edit");
    replica.receive(snapshot(3, ""), replica.pending);
    expect(replica.text).toBe("offline edit");
    expect(replica.write).toBeUndefined();
    replica.edit("deliberate new edit");
    expect(replica.write).toEqual({ revision: 3, text: "deliberate new edit" });
  });

  it("clears a clean mirror and preserves a different legacy draft", () => {
    const old = snapshot(2, "already shared");
    const mirrored = new ThreadDraftReplica(old, null, "");
    mirrored.receive(snapshot(3, ""), null);
    expect(mirrored.text).toBe("");

    const local = new ThreadDraftReplica(old, null, "previously saved here");
    expect(local.text).toBe("previously saved here");
    expect(local.write).toBeUndefined();
  });
});
