// @effect-diagnostics nodeBuiltinImport:off -- Isolated filesystem fixtures exercise the synchronous startup sweep.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import {
  protectDraftAttachments,
  draftAttachmentProtected,
} from "../taskDraftAttachmentProtection.ts";
import { sweepStalePendingAttachments } from "../../server/src/attachmentStore.ts";

it("keeps live and restorable draft attachments and sidecars through the 24-hour sweep", () => {
  const root = new URL("../tmp/", import.meta.url).pathname;
  NodeFS.mkdirSync(root, { recursive: true });
  const directory = NodeFS.mkdtempSync(NodePath.join(root, "draft-sweep-"));
  const now = 1_800_000_000_000;
  const imageId = "pending-00000000-0000-4000-8000-000000000001";
  const fileId = "pending-00000000-0000-4000-8000-000000000002-pdf";
  const imagePath = NodePath.join(directory, `${imageId}.png`);
  const filePath = NodePath.join(directory, `${fileId}.pdf`);
  for (const file of [imagePath, filePath, `${filePath}.txt`]) {
    NodeFS.writeFileSync(file, "bytes");
    NodeFS.utimesSync(file, (now - 3 * 86400000) / 1000, (now - 3 * 86400000) / 1000);
  }
  protectDraftAttachments(directory, { [imageId]: Number.MAX_SAFE_INTEGER, [fileId]: now + 100 });
  expect(sweepStalePendingAttachments({ attachmentsDir: directory, nowMs: now })).toEqual({
    deleted: 0,
  });
  expect(sweepStalePendingAttachments({ attachmentsDir: directory, nowMs: now + 101 })).toEqual({
    deleted: 2,
  });
  expect(NodeFS.existsSync(imagePath)).toBe(true);
  protectDraftAttachments(directory, {});
  expect(sweepStalePendingAttachments({ attachmentsDir: directory, nowMs: now + 101 })).toEqual({
    deleted: 1,
  });
});

it("fails closed when protection is temporarily unreadable", () => {
  const root = new URL("../tmp/", import.meta.url).pathname;
  NodeFS.mkdirSync(root, { recursive: true });
  const directory = NodeFS.mkdtempSync(NodePath.join(root, "draft-protection-"));
  expect(draftAttachmentProtected(directory, "pending-upload")).toBe(false);
  NodeFS.writeFileSync(
    NodePath.join(directory, ".slub-draft-attachments.json"),
    "interrupted write",
  );
  expect(draftAttachmentProtected(directory, "pending-upload")).toBe(true);
});
