/**
 * The real-browser contract suites (`tests/browser/*.browser.ts`): Vitest
 * browser mode over Playwright, in Chromium, Firefox and WebKit. Each package
 * that has them points its `vitest.browser.config.ts` here. These runs never
 * count toward a package's coverage floor, which the Node suites measure.
 */
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as String from "effect/String";
import { playwright } from "vite-plus/test/browser-playwright";
import { defineConfig } from "vite-plus";
import { effectExtAlias } from "./vite.package.ts";

/** The engines every PR runs. */
const engines = ["chromium", "firefox", "webkit"] as const;

/** One engine Playwright can launch. */
type Engine = (typeof engines)[number];

const isEngine = (name: string): name is Engine => Array.contains(engines, name);

// `BROWSERS=chromium` narrows a local run to the engines installed; unset runs all three.
const selected: ReadonlyArray<Engine> = Effect.runSync(
  Config.String("BROWSERS").pipe(
    Config.map((names) => Array.filter(Array.map(String.split(names, ","), String.trim), isEngine)),
    Config.withDefault<ReadonlyArray<Engine>>(engines),
  ),
);

/**
 * The Vitest config for a package's real-browser contract suites, or, given
 * `include`, for other files run in the same browsers (a benchmark).
 */
export const browserTestConfig = (
  include: ReadonlyArray<string> = ["tests/browser/**/*.browser.ts"],
) =>
  defineConfig({
    resolve: { alias: effectExtAlias },
    // A worker script is loaded by URL, so Vite finds its dependencies only
    // once it runs, and then reloads the page mid-test: scan them up front.
    optimizeDeps: { entries: ["tests/browser/**/*.worker.ts"] },
    test: {
      include: [...include],
      testTimeout: 30_000,
      browser: {
        enabled: true,
        headless: true,
        // Vitest turns this preference on for its module mocks, which no suite
        // uses. With it on, Firefox 159 sometimes crashes while loading modules:
        // `MOZ_RELEASE_ASSERT(!ModuleIsLinked(module))`.
        provider: playwright({
          launchOptions: { firefoxUserPrefs: { "dom.multiple_import_maps.enabled": false } },
        }),
        instances: Array.map(selected, (browser) => ({ browser })),
        screenshotFailures: false,
      },
    },
  });
