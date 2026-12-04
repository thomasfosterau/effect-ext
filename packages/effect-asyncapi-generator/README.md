# @thomasfosterau/effect-asyncapi-generator

Generates [Effect](https://effect.website) source from an [AsyncAPI 3](https://www.asyncapi.com/docs/reference/specification/v3.1.0) document, as `@effect/openapi-generator` does from OpenAPI: a `Schema` for every component schema and message payload, and then, by format, a `@thomasfosterau/effect-ext` `SocketApi` contract per channel or the Effect `RpcGroup` a document from `AsyncApi.fromRpcGroup` describes.

## Install

```sh
pnpm add -D @thomasfosterau/effect-asyncapi-generator @effect/platform-node effect
```

`effect` (`^4.2.0`) and `@effect/platform-node` are peers. The generated `socketapi` module imports `@thomasfosterau/effect-ext/SocketApi`, so the project that compiles it depends on `@thomasfosterau/effect-ext`.

## CLI

```sh
asyncapigen --spec chat.asyncapi.yaml > src/Chat.ts
asyncapigen --spec users.asyncapi.json --format rpc --name UserRpcs > src/UserRpcs.ts
```

| Flag             |                                                              |
| ---------------- | ------------------------------------------------------------ |
| `--spec`, `-s`   | The AsyncAPI 3 document (`.json`, `.yaml` or `.yml`).        |
| `--format`, `-f` | `schema` (schemas only), `socketapi` (the default) or `rpc`. |
| `--name`, `-n`   | The `RpcGroup`'s name for `--format rpc` (default `Rpcs`).   |

The module goes to stdout; anything the generator had to approximate (a `schemaFormat` other than AsyncAPI's or JSON Schema, read as unknown JSON; a channel no operation uses) is a `warning:` line on stderr. An AsyncAPI 2 document is refused: convert it first with `asyncapi convert`.

## Formats

- **`socketapi`**: one `SocketApi.make(channelId, { address, client, server })` per channel. `client` is the union of the messages the application receives (its `receive` operations), `server` those it sends.
- **`rpc`**: one `Rpc.make` per operation that carries `x-effect-rpc` (its tag, payload, success, error and stream flag), grouped with `RpcGroup.make`. Effect RPC's own wire messages are left out: the group is the contract, and `RpcServer` / `RpcClient` speak the protocol.
- **`schema`**: the schemas alone.

## Programmatic use

```ts
import { Effect } from "effect";
import { AsyncApiGenerator } from "@thomasfosterau/effect-asyncapi-generator";

const program = AsyncApiGenerator.generate(spec, { format: "rpc" }).pipe(
  Effect.map(({ source }) => source),
);
```

`Cli.command` embeds the command in another `effect/cli` program.

## Links

- [Source and API doc comments](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-asyncapi-generator)
- [`AsyncApi` and `SocketApi` in effect-ext](https://github.com/thomasfosterau/effect-ext/tree/trunk/packages/effect-ext)
- [Repository README](https://github.com/thomasfosterau/effect-ext/blob/trunk/README.md)
