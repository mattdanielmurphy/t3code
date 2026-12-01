import { defineConfig } from "vite-plus";
import { slubOverlay } from "./scripts/overlay.ts";

export default defineConfig({
  plugins: [slubOverlay()],
  // Web sources the overlay tests import resolve `~` like the web app does.
  resolve: { alias: { "~": new URL("../web/src", import.meta.url).pathname } },
  test: {
    // *.slub.ts tests need the overlay plugin above, so the repo-root test run must not pick them up.
    include: ["tests/**/*.test.ts", "tests/**/*.slub.ts"],
    environment: "node",
  },
});
