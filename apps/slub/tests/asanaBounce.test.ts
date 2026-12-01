// @effect-diagnostics nodeBuiltinImport:off -- Reads the static bounce page from disk.
import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_LINK_BASE, parseSlubLink, schemeLink } from "../asanaLinks.ts";

const page = NodeFS.readFileSync(new URL("../open-slub/index.html", import.meta.url), "utf8");
const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "";
// The page script only touches `document` when one exists, so its helper can run here.
const schemeFor = new Function(`${script}\nreturn schemeFor;`)() as (
  pathname: string,
  search: string,
) => string | null;

describe("the open.slub.cc bounce page", () => {
  it("turns a thread link into the same scheme link the app routes", () => {
    const url = `${DEFAULT_LINK_BASE}/t/environment-1/thread%3Aabc`;
    const link = parseSlubLink(url);
    expect(link).not.toBeNull();
    expect(schemeFor("/t/environment-1/thread%3Aabc", "")).toBe(schemeLink(link!));
  });

  it("turns a new-from-card link into the same scheme link the app routes", () => {
    const link = parseSlubLink(`${DEFAULT_LINK_BASE}/new?card=1209876543210`);
    expect(schemeFor("/new", "?card=1209876543210")).toBe(schemeLink(link!));
    expect(schemeFor("/new", "?card=1209876543210")).toBe("slubcode://new?card=1209876543210");
  });

  it("refuses paths the app would not open", () => {
    expect(schemeFor("/", "")).toBeNull();
    expect(schemeFor("/t/only-one", "")).toBeNull();
    expect(schemeFor("/new", "?card=abc")).toBeNull();
    expect(schemeFor("/new", "")).toBeNull();
    expect(schemeFor("/t/%E0%A4%A/x", "")).toBeNull();
  });

  it("the app opens what the page produces, from the scheme link", () => {
    const fromPage = schemeFor("/t/env/thread-1", "");
    expect(parseSlubLink(fromPage!)).toEqual({
      kind: "thread",
      environmentId: "env",
      threadId: "thread-1",
    });
    // The desktop shell rewrites `slubcode:` to `t3code:` before routing.
    expect(parseSlubLink(fromPage!.replace(/^slubcode:/, "t3code:"))).toEqual({
      kind: "thread",
      environmentId: "env",
      threadId: "thread-1",
    });
  });

  it("has a button fallback and adapts to dark mode", () => {
    expect(page).toContain('id="open"');
    expect(page).toContain("prefers-color-scheme: dark");
  });
});
