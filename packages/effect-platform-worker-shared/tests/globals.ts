/**
 * Installs fake platform globals for a test file, restored after it: a
 * reference caches its ambient default on first read, so a suite that
 * tests the default installs these before anything reads it.
 */
import { afterAll } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Record from "effect/Record";

/** A constructor every `instanceof` against which is true for `globalThis` alone. */
export const fakeScopeConstructor = (): new () => object =>
  class {
    static [Symbol.hasInstance](value: unknown): boolean {
      return value === globalThis;
    }
    readonly fake = true;
  };

export const installGlobals = (globals: Readonly<Record<string, unknown>>): void => {
  const entries = Record.toEntries(globals);
  const previous = Array.map(entries, ([key]) => Object.getOwnPropertyDescriptor(globalThis, key));
  Array.forEach(entries, ([key, value]) => {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  });
  afterAll(() => {
    Array.forEach(entries, ([key], index) => {
      const descriptor = previous[index];
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, key);
      else Object.defineProperty(globalThis, key, descriptor);
    });
  });
};
