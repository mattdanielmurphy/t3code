import { defineConfig } from "vite-plus";
import { slubOverlay } from "./scripts/overlay.ts";

export default defineConfig({
  plugins: [slubOverlay()],
  test: {
    // *.slub.ts tests need the overlay plugin above, so the repo-root test run must not pick them up.
    include: ["tests/**/*.test.ts", "tests/**/*.slub.ts"],
    environment: "node",
  },
});
