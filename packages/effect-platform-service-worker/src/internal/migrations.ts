/** What `Lifecycle.migrate` shares with the modules that wait for it. */
import * as Schema from "effect/Schema";

/** The cache whose entries record the finished `Lifecycle.migrate`s, one per id. */
export const MIGRATIONS_CACHE = "@thomasfosterau/effect-platform-service-worker/migrations";

/** See `Lifecycle.MigrationFailed`. */
export class MigrationFailed extends Schema.TaggedError<
  MigrationFailed,
  { readonly brand: unique symbol }
>()("MigrationFailed", {
  id: Schema.String,
  cause: Schema.Unknown,
}) {
  override get message(): string {
    return `service-worker: migration ${this.id} failed`;
  }
}
