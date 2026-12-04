/**
 * The `asyncapigen` command: reads an AsyncAPI 3 document (JSON or YAML),
 * generates Effect source with `AsyncApiGenerator.generate`, prints it to
 * stdout and each warning to stderr.
 *
 * @since 0.1.0
 */
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as AsyncApiGenerator from "./AsyncApiGenerator.ts";

const specFlag = Flag.FileParse("spec").pipe(
  Flag.withAlias("s"),
  Flag.withDescription("The AsyncAPI 3 document to generate from (.json, .yaml or .yml)"),
);

const formatFlag = Flag.Literals("format", AsyncApiGenerator.formats).pipe(
  Flag.withAlias("f"),
  Flag.withDescription("What to generate: schema | socketapi | rpc (default: socketapi)"),
  Flag.withDefault("socketapi"),
);

const nameFlag = Flag.String("name").pipe(
  Flag.withAlias("n"),
  Flag.withDescription("The RpcGroup's name, for --format rpc"),
  Flag.withDefault("Rpcs"),
);

/**
 * The `asyncapigen` command, for embedding in another CLI.
 *
 * @example
 * ```ts
 * import { Command } from "effect/cli";
 * import { Cli } from "@thomasfosterau/effect-asyncapi-generator";
 *
 * const tools = Command.make("tools").pipe(Command.withSubcommands([Cli.command]));
 * ```
 *
 * @since 0.1.0
 * @category commands
 */
export const command = Command.make("asyncapigen", {
  spec: specFlag,
  format: formatFlag,
  name: nameFlag,
}).pipe(
  Command.withDescription(
    "Generate Effect schemas, SocketApi contracts or an RpcGroup from an AsyncAPI 3 document",
  ),
  Command.withHandler(({ spec, format, name }) =>
    AsyncApiGenerator.generate(spec, { format, name }).pipe(
      Effect.mapError((error) => new CliError.UserError({ cause: error })),
      Effect.tap(({ warnings }) =>
        Effect.forEach(warnings, (warning) => Console.error(`warning: ${warning}`), {
          concurrency: 1,
          discard: true,
        }),
      ),
      Effect.flatMap(({ source }) => Console.log(source)),
    ),
  ),
);

/**
 * Runs the `asyncapigen` command on the process arguments.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { NodeRuntime, NodeServices } from "@effect/platform-node";
 * import { Cli } from "@thomasfosterau/effect-asyncapi-generator";
 *
 * // The bin's entry point, run on `process.argv`:
 * const main = () => Cli.run.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
 * ```
 *
 * @since 0.1.0
 * @category running
 */
export const run: Effect.Effect<void, CliError.CliError, Command.Environment> = Command.run(
  command,
  {
    version: "0.1.0",
  },
);
