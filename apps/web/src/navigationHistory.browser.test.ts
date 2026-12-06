import { expect, it } from "vite-plus/test";
import { navigateHistory } from "./navigationHistory";

it("goes back between hash-history routes, as on desktop", async () => {
  history.pushState(null, "", "#/first");
  history.pushState(null, "", "#/second");
  navigateHistory("back");
  await expect.poll(() => location.hash).toBe("#/first");
});
