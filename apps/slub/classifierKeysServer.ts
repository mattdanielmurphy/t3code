import type { SettingsSecretValue } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
// The package export of this file; apps/slub has no link to the package itself.
import * as SecretResolver from "../../packages/secret-provider-core/src/server/SecretResolver.ts";
import type * as ServerSettings from "../server/src/serverSettings.ts";
import { requireSettingsSecret } from "../server/src/secrets/settingsSecretValue.ts";
import type { ClassifierKeys, ClassifierProvider } from "./classifierModels.ts";

/** A key kept in a vault that does not answer this fast is skipped for this call. */
const KEY_READ_BUDGET = Duration.millis(500);

/**
 * Reads the Groq or OpenRouter key saved for dictation (Settings → Voice), including keys kept in
 * a vault. A missing secret resolver only means vault keys are skipped, so callers need no
 * service of their own. Never fails: an unreadable key is null.
 */
export const makeClassifierKeyReader = Effect.fn("SlubClassifierKeys.make")(function* (
  settings: ServerSettings.ServerSettingsService["Service"],
) {
  const resolver = yield* Effect.serviceOption(SecretResolver.SecretResolver);
  const readKey = (provider: ClassifierProvider) =>
    settings.getSettings.pipe(
      Effect.flatMap((value) => {
        // "groq" exists only in the build-time contracts edit, which the type checker cannot see.
        const source = (
          value.cloudSpeechCredentials as unknown as Partial<
            Record<ClassifierProvider, SettingsSecretValue>
          >
        )[provider];
        if (!source) return Effect.succeed(null);
        if (typeof source === "string") return Effect.succeed(source);
        return Option.isSome(resolver)
          ? requireSettingsSecret(resolver.value, source).pipe(
              Effect.map((key): string | null => key),
            )
          : Effect.succeed(null);
      }),
      Effect.timeoutOrElse({ duration: KEY_READ_BUDGET, orElse: () => Effect.succeed(null) }),
      Effect.orElseSucceed(() => null),
    );
  return (): Effect.Effect<ClassifierKeys> =>
    Effect.all({ groq: readKey("groq"), openrouter: readKey("openrouter") });
});
