import { expect, it } from "vite-plus/test";
import {
  detectComposerPullRequestTrigger,
  detectComposerTrigger,
} from "../../../packages/shared/src/composerTrigger";

it.each(["#", "#123", "#project", "(#123"])("reserves %s for project tags", (text) => {
  expect(detectComposerPullRequestTrigger(text, text.length)).toBeNull();
  expect(detectComposerTrigger(text, text.length)).toBeNull();
});
