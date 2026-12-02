import { defineConfig } from "vite-plus";
import webConfig from "../web/vite.config";
import { slubOverlay } from "./scripts/overlay";

export default defineConfig(async (env) => {
  const config = await webConfig(env);
  return {
    ...config,
    root: new URL("../web", import.meta.url).pathname,
    plugins: [...(config.plugins ?? []), slubOverlay()],
    test: {
      ...config.test,
      projects: (config.test?.projects ?? []).map((project) => {
        if (typeof project !== "object" || !("test" in project)) return project;
        return {
          ...project,
          test: {
            ...project.test,
            include: [
              ...(project.test?.include ?? []),
              ...(project.test?.name === "browser" ? ["../slub/tests/**/*.browser.slub.tsx"] : []),
            ],
          },
        };
      }),
    },
  };
});
