import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts";
import {
  projectTagSource,
  projectTagTokens,
  stripProjectTags,
  type ProjectTag,
} from "./projectTags";

export function retargetProjectTag(
  value: string,
  blockId: string,
  project: Pick<ProjectTag, "name" | "projectId">,
) {
  let text = value;
  for (const token of projectTagTokens(value).toReversed()) {
    if (token.tag.blockId !== blockId) continue;
    text =
      text.slice(0, token.start) +
      projectTagSource({ ...token.tag, ...project }) +
      text.slice(token.end);
  }
  return text;
}

/** Return on the touch keyboard and Shift+Return on a hardware keyboard both insert a line. */
export function continueProjectTag(
  previous: string,
  value: string,
  selection: { start: number; end: number },
) {
  const cursor = selection.start;
  if (cursor !== selection.end || value === previous || value[cursor - 1] !== "\n") return null;
  const prefix = value.slice(0, cursor - 1);
  const suffix = value.slice(cursor);
  if (
    !previous.startsWith(prefix) ||
    !previous.endsWith(suffix) ||
    previous.length < prefix.length + suffix.length
  )
    return null;
  const start = prefix.lastIndexOf("\n") + 1;
  const line = prefix.slice(start);
  const token = projectTagTokens(line)[0];
  if (!token) return null;
  if (stripProjectTags(line).trim() === "" && suffix.split("\n", 1)[0]?.trim() === "") {
    const value = prefix.slice(0, start) + suffix;
    return { value, selection: { start, end: start } };
  }
  if (projectTagTokens(suffix.split("\n", 1)[0] ?? "").length > 0) return null;
  const source = projectTagSource({ ...token.tag, continuation: true });
  if (value.length + source.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) return null;
  return {
    value: value.slice(0, cursor) + source + suffix,
    selection: { start: cursor + source.length, end: cursor + source.length },
  };
}
