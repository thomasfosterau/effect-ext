/**
 * `Cli`: the `asyncapigen` command run on argv against the real file system,
 * with a test console capturing what it prints.
 *
 * @module tests/Cli
 */

import { NodeServices } from "@effect/platform-node";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as TestConsole from "effect/testing/TestConsole";
import { Cli } from "@thomasfosterau/effect-asyncapi-generator";

const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).pathname;

const asyncapigen = Effect.fn(function* (...args: ReadonlyArray<string>) {
  const exit = yield* Effect.exit(Command.runWith(Cli.command, { version: "test" })(args));

  return {
    exit,
    stdout: yield* TestConsole.logLines,
    stderr: yield* TestConsole.errorLines,
  };
});

layer(NodeServices.layer, { buildPerTest: true })("asyncapigen", (it) => {
  it.effect("prints the generated module and each warning", () =>
    Effect.gen(function* () {
      const { exit, stdout, stderr } = yield* asyncapigen("--spec", fixture("echo.asyncapi.yaml"));
      expect(Exit.isSuccess(exit)).toBe(true);
      expect(String(Array.last(stdout).pipe(Option.getOrUndefined))).toContain(
        'export const Echo = SocketApi.make("echo"',
      );
      expect(stderr).toEqual([
        expect.stringContaining(
          "warning: message Binary: schemaFormat application/vnd.google.protobuf",
        ),
      ]);
    }),
  );

  it.effect("takes the format and the group name", () =>
    Effect.gen(function* () {
      const { exit, stdout } = yield* asyncapigen(
        "-s",
        fixture("echo.asyncapi.yaml"),
        "--format",
        "schema",
      );
      expect(Exit.isSuccess(exit)).toBe(true);
      expect(String(Array.last(stdout).pipe(Option.getOrUndefined))).not.toContain("SocketApi");

      const rpc = yield* asyncapigen(
        "-s",
        fixture("echo.asyncapi.yaml"),
        "-f",
        "rpc",
        "-n",
        "Echo",
      );
      expect(Exit.isFailure(rpc.exit)).toBe(true);
    }),
  );

  it.effect("fails with the generator's message on a document it cannot read", () =>
    Effect.gen(function* () {
      const { exit } = yield* asyncapigen("--spec", fixture("old.asyncapi.json"));
      expect(String(exit)).toContain("AsyncAPI 2.6.0 is not supported");
    }),
  );
});
