import * as Effect from "effect/Effect";
import type * as ServerSettings from "../server/src/serverSettings.ts";
import { checkAmbiguity, type AmbiguityCheckInput } from "./ambiguityCheck.ts";
import { makeClassifierKeyReader } from "./classifierKeysServer.ts";

export const slubAmbiguityCheckEffect = Effect.fn("slubAmbiguityCheckEffect")(function* (
  input: AmbiguityCheckInput,
  settings: ServerSettings.ServerSettingsService["Service"],
) {
  const readKeys = yield* makeClassifierKeyReader(settings);
  const keys = yield* readKeys();
  return yield* Effect.promise(() => checkAmbiguity(input.draft, keys));
});
