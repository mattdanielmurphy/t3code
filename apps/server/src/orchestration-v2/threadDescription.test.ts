import { assert, it } from "@effect/vitest";
import { MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import { threadSearchDescription } from "@t3tools/shared/paletteSearch";
import * as Effect from "effect/Effect";
import { buildSearchSnippet } from "./ThreadSearch.ts";
import { rankDescription, type DescriptionRow } from "./threadDescription.ts";

const row = (id: number, text: string): DescriptionRow => ({
  threadId: ThreadId.make("thread:" + id),
  messageId: MessageId.make("message:" + id),
  projectId: ProjectId.make("project:demo"),
  source: "user",
  text,
  messageCreatedAt: null,
});

it.effect(
  "uses local similarity to break a tie with bounded excerpts and no excluded material",
  () =>
    Effect.gen(function* () {
      const query = threadSearchDescription(
        "the project where we made car engines faster but not airplanes",
      )!;
      const rows = [
        row(1, "Car insurance and paperwork"),
        row(2, "Car acceleration and horsepower"),
        row(3, "Airplanes, car engines and faster private flights"),
        ...Array.from({ length: 20 }, (_, i) =>
          row(i + 4, "Car " + "parts ".repeat(100) + "unrelated tail"),
        ),
      ];
      let request: { positive: string; passages: string[] } | undefined;
      const result = yield* rankDescription(
        query,
        rows,
        1,
        buildSearchSnippet,
        async (positive, passages) => {
          request = { positive, passages };
          return passages.map((passage) => (passage.includes("horsepower") ? 0.8 : 0.2));
        },
      );
      assert.equal(result.matches[0]?.messageId, "message:2");
      assert.isDefined(request);
      assert.equal(request.positive, "made car engine faster");
      assert.lengthOf(request.passages, 12);
      assert.isTrue(request.passages.every((passage) => passage.length <= 253));
      assert.notMatch(
        JSON.stringify(request),
        /private|airplane|unrelated tail|thread:|message:|project:demo/i,
      );
      const fallback = yield* rankDescription(query, rows, 1, buildSearchSnippet, async () => {
        throw new Error("model unavailable");
      });
      assert.equal(fallback.matches[0]?.messageId, "message:1");
    }),
);

it.effect("does not launch a model for one candidate and keeps original snippet offsets", () =>
  Effect.gen(function* () {
    let called = false;
    const query = threadSearchDescription("thread about vehicles and engines excluding trucks")!;
    const { matches } = yield* rankDescription(
      query,
      [row(1, "word\n     ".repeat(100) + "Vehicle engine"), row(2, "Truck engine")],
      10,
      buildSearchSnippet,
      async () => {
        called = true;
        return [];
      },
    );
    assert.isFalse(called);
    assert.lengthOf(matches, 1);
    assert.include(matches[0]!.snippet, "Vehicle engine");
  }),
);
