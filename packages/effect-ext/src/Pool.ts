/**
 * The old name of {@link ObjectPool}, kept for one minor release.
 *
 * @deprecated Renamed `ObjectPool`, so it no longer shares a name with
 * `effect/Pool`. Import `@thomasfosterau/effect-ext/ObjectPool`; this subpath
 * is removed in 0.12.0.
 * @since 0.8.0
 */
import type * as ObjectPool from "./ObjectPool.ts";

/**
 * Everything `ObjectPool` exports, under the old module name.
 *
 * @deprecated Import `@thomasfosterau/effect-ext/ObjectPool`; removed in 0.12.0.
 * @since 0.8.0
 */
export * from "./ObjectPool.ts";

/**
 * The old name of {@link ObjectPool.ObjectPool}.
 *
 * @deprecated Use `ObjectPool.ObjectPool`; removed in 0.12.0.
 * @since 0.8.0
 * @category models
 */
export type Pool<A extends object> = ObjectPool.ObjectPool<A>;
