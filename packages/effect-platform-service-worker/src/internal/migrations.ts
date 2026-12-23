/** What `Lifecycle.migrate` shares with the modules that wait for it. */
import * as Schema from "effect/Schema";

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
