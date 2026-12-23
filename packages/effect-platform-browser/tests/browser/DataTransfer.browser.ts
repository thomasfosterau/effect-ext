import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { userEvent } from "vite-plus/test/browser/context";
import { DataTransfer as Transfer, DomEvents } from "@thomasfosterau/effect-platform-browser";
import { dataTransferContract, element } from "../contract/DataTransfer.contract.ts";

dataTransferContract("browser");

class DriveError extends Schema.TaggedError<DriveError, { readonly brand: unique symbol }>()(
  "DriveError",
  {
    cause: Schema.Unknown,
  },
) {}

const act = (run: () => Promise<void>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new DriveError({ cause }) });

describe("DataTransfer in the browser", () => {
  it.live("a real copy and paste carry what copies wrote", () =>
    Effect.gen(function* () {
      const field = yield* element("textarea");
      field.value = "selected";
      const copied = yield* Effect.forkChild(
        Stream.runHead(
          Transfer.copies(field, () => Option.some({ text: "cited", html: "<i>cited</i>" })),
        ),
        { startImmediately: true },
      );
      const pasted = yield* Effect.forkChild(
        Stream.runHead(Transfer.pastes(field, { preventDefault: true })),
        { startImmediately: true },
      );
      field.select();
      yield* act(() => userEvent.copy());
      yield* Fiber.join(copied);
      yield* act(() => userEvent.paste());
      const paste = yield* Effect.fromOption(yield* Fiber.join(pasted));
      expect(paste.text).toStrictEqual(Option.some("cited"));
      expect(Option.exists(paste.html, (html) => html.includes("<i>cited</i>"))).toBe(true);
      expect(field.value).toBe("selected");
    }),
  );

  it.live("a real drag carries the source's data to the drop", () =>
    Effect.gen(function* () {
      const source = yield* element("div");
      const target = yield* element("div");
      source.textContent = "Card";
      target.textContent = "Bin";
      yield* Transfer.dragSource(source, Effect.succeed({ text: "card-1" }), {
        effectAllowed: "move",
      });
      yield* Effect.forkChild(
        Stream.runDrain(DomEvents.events(target, "dragover", { preventDefault: true })),
        { startImmediately: true },
      );
      const state = { dropped: "" };
      const drop = yield* Effect.forkChild(
        DomEvents.next(target, "drop", {
          preventDefault: true,
          filter: (event) => {
            state.dropped = event.dataTransfer?.getData("text/plain") ?? "";
            return true;
          },
        }),
        { startImmediately: true },
      );
      yield* act(() => userEvent.dragAndDrop(source, target));
      yield* Fiber.join(drop);
      expect(state.dropped).toBe("card-1");
    }),
  );
});
