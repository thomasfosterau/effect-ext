/**
 * Root config: the repo-wide fmt / lint / staged passes and the root task
 * aggregates. Package tasks come from `vite.package.ts`; a new package adds
 * itself to `packageNames` and `coverageFloors`. Lint relaxations are scoped
 * per file group in `overrides`, each with its reason.
 */

import * as Record from "effect/Record";
import { defineConfig } from "vite-plus";
import { recommended } from "@effect/tsgo/oxlint-presets";
import effect from "@enfect/oxlint";
import { type CoverageFloor, resolveCoverageThresholds } from "./vite.package.ts";
import { coverageFloor as cohereFloor } from "./packages/effect-ai-cohere/vite.config.ts";
import { coverageFloor as elevenlabsFloor } from "./packages/effect-ai-elevenlabs/vite.config.ts";
import { coverageFloor as cloudflareFloor } from "./packages/effect-ai-cloudflare/vite.config.ts";
import { coverageFloor as mistralFloor } from "./packages/effect-ai-mistral/vite.config.ts";
import { coverageFloor as voyageFloor } from "./packages/effect-ai-voyage/vite.config.ts";
import { coverageFloor as workerSharedFloor } from "./packages/effect-platform-worker-shared/vite.config.ts";
import { coverageFloor as workerFloor } from "./packages/effect-platform-worker/vite.config.ts";
import { coverageFloor as serviceWorkerFloor } from "./packages/effect-platform-service-worker/vite.config.ts";
import { coverageFloor as browserFloor } from "./packages/effect-platform-browser/vite.config.ts";
import { coverageFloor as asyncApiGeneratorFloor } from "./packages/effect-asyncapi-generator/vite.config.ts";
import {
  coverageFloor as effectExtFloor,
  coverageGlobFloors as effectExtGlobFloors,
} from "./packages/effect-ext/vite.config.ts";

/**
 * Each package's coverage floor, keyed by the files it binds. Vitest reads
 * `coverage` from the root config only, so the root run enforces them here.
 */
const coverageFloors = {
  "packages/effect-ai-cohere/src/**": cohereFloor,
  "packages/effect-ai-elevenlabs/src/**": elevenlabsFloor,
  "packages/effect-ai-cloudflare/src/**": cloudflareFloor,
  "packages/effect-ai-mistral/src/**": mistralFloor,
  "packages/effect-ai-voyage/src/**": voyageFloor,
  "packages/effect-ext/src/**": effectExtFloor,
  "packages/effect-platform-worker-shared/src/**": workerSharedFloor,
  "packages/effect-platform-worker/src/**": workerFloor,
  "packages/effect-platform-service-worker/src/**": serviceWorkerFloor,
  "packages/effect-platform-browser/src/**": browserFloor,
  "packages/effect-asyncapi-generator/src/**": asyncApiGeneratorFloor,
  ...Record.mapKeys(effectExtGlobFloors, (glob) => `packages/effect-ext/${glob}`),
} satisfies Readonly<Record<string, CoverageFloor>>;

/** effect-ext's AI abstractions; the same list as `aiModules` in its vite.config.ts. */
const aiModuleFiles =
  "packages/effect-ext/src/{AiProvider,ClassifierModel,Dictation,DocumentParseModel,ImageModel,ModerationModel,MultimodalEmbeddingModel,RerankerModel,Speaker,SpeechModel,VoiceConversionModel}.ts";

/** The AI providers, and effect-ext's AI abstractions, evals toolkit and their tests. */
const aiPackages = [
  "packages/effect-ai-*/**",
  aiModuleFiles,
  "packages/effect-ext/src/evals/**",
  "packages/effect-ext/bin/**",
  "packages/effect-ext/tests/{ai,evals}/**",
];

// `asyncapigen` output pinned by `toMatchFileSnapshot`: generated code, not
// written to this repository's style.
const generatorSnapshots = "packages/effect-asyncapi-generator/tests/fixtures/*.ts";

/** effect-ext's web-platform modules and their tests. */
const webDirs = "{css,encoding,feed,json-feed,langtag,mime,observability,uri-template,wacz,web}";
const webTests =
  "packages/effect-ext/tests/{atom-feed,css,encoding,feed,har,json-feed,langtag,mime,opml,robots,rss-feed,sitemap,structured-field,uri-template,wacz,warc,web}/**";
const webModules = [
  "packages/effect-ext/src/{AtomFeed,Css,Encoding,EncodingBig5,EncodingEucKr,EncodingGb18030,EncodingJapanese,EntityTag,Feed,Har,Integrity,JsonFeed,Langtag,LangtagRegistry,Mime,Negotiate,Net,Observability,Opml,Robots,RssFeed,Sitemap,UriTemplate,Wacz,Warc,Web}.ts",
  `packages/effect-ext/src/${webDirs}/**`,
  `packages/effect-ext/src/internal/${webDirs}/**`,
  "packages/effect-ext/src/internal/http-exchange.ts",
  "packages/effect-ext/src/internal/xml.ts",
  webTests,
];

/** Every package name, for the root aggregates. */
const packageNames = [
  "@thomasfosterau/effect-ai-cohere",
  "@thomasfosterau/effect-ai-elevenlabs",
  "@thomasfosterau/effect-ai-cloudflare",
  "@thomasfosterau/effect-ai-mistral",
  "@thomasfosterau/effect-ai-voyage",
  "@thomasfosterau/effect-ext",
  "@thomasfosterau/effect-platform-worker-shared",
  "@thomasfosterau/effect-platform-worker",
  "@thomasfosterau/effect-platform-service-worker",
  "@thomasfosterau/effect-platform-browser",
  "@thomasfosterau/effect-asyncapi-generator",
];

export default defineConfig({
  // Staged-file checks run by `vp staged` (pre-commit).
  staged: {
    "*.{js,ts,css,json,md}": "vp check --fix",
  },
  fmt: {
    // CHANGELOG.md files are written by `changeset version` and never
    // hand-edited, so the formatter leaves them as Changesets wrote them;
    // the generator's fixtures are file snapshots of its output, byte for byte;
    // the vendored structured-field-tests stay as upstream wrote them.
    ignorePatterns: [
      "**/dist/**",
      "packages/*/docs/**",
      "**/coverage/**",
      "**/bench/results/**",
      "**/CHANGELOG.md",
      generatorSnapshots,
      "packages/effect-ext/tests/structured-field/fixtures/structured-field-tests/**",
    ],
    overrides: [
      {
        files: ["**/*.md"],
        options: {
          proseWrap: "never",
        },
      },
    ],
  },
  lint: {
    ignorePatterns: [
      "**/dist/**",
      "**/docs/**",
      "**/coverage/**",
      "**/node_modules/**",
      generatorSnapshots,
    ],
    extends: [recommended, effect.configs.recommended],
    plugins: ["eslint", "typescript", "unicorn", "oxc", "import", "promise", "vitest", "jsdoc"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    rules: {
      // `Bitmap.make`, `DataFrame.make`, `FixedInt.make` and the rest build plain
      // values, not services; the rule matches the `make` name alone.
      "effect/no-service-constructor-imports": "off",
      "eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "eslint/prefer-const": "warn",
      // The `Buffer` global is typed `any` wherever a consumer loads
      // @cloudflare/workers-types next to @types/node (every application this
      // library serves), so every call on it is unchecked there. Use
      // Uint8Array / TextEncoder / DataView instead.
      "eslint/no-restricted-globals": [
        "error",
        {
          name: "Buffer",
          message:
            "The `Buffer` global is typed `any` wherever @cloudflare/workers-types is loaded. Use Uint8Array / TextEncoder / DataView.",
        },
      ],
      // docgen's own tags: every `effect-ext` export carries `@since`
      // and `@category` (AGENTS.md), and module headers `@module` /
      // `@copyright`. The AI providers use `@category` only.
      "jsdoc/check-tag-names": [
        "error",
        { definedTags: ["since", "category", "module", "copyright"] },
      ],
      // `_tag` is Effect's discriminant, read on every tagged value.
      "eslint/no-underscore-dangle": ["error", { allow: ["_tag"] }],
      // `@effect/vitest`'s `it.effect` is a test block, and so are the
      // handles a `layer(...)` block passes its tests, named so they do not
      // shadow `it` (`eslint/no-shadow`): `arena` inside
      // `layer(Allocator.layerArena(n))`, and `t` elsewhere.
      "vitest/no-standalone-expect": [
        "error",
        {
          additionalTestBlockFunctions: [
            "it.effect",
            "it.effect.each",
            "it.effect.prop",
            "effect",
            "it.live",
            "it.scoped",
            "it.flakyTest",
            "arena.effect",
            "test.effect",
            "test.effect.each",
          ],
        },
      ],
      // Every assertion is already gated twice, by `effect/casting-awareness`
      // (an error on each `as` other than `as const`) and by
      // `effect/require-safety-comment-for-type-assertion` (a `SAFETY:`
      // invariant above it); `src/` has none left.
      "typescript/no-unsafe-type-assertion": "off",
      "typescript/no-explicit-any": "off",
      "typescript/no-empty-object-type": "off",
      "typescript/ban-ts-comment": "off",
      "unicorn/no-empty-file": "off",
      "vite-plus/prefer-vite-plus-imports": "error",
      // Each AI package's `tests/helpers/effect.ts` asserts a typed failure
      // through `expectFailureInstanceOf`, and `node:assert` is used too.
      "vitest/expect-expect": [
        "error",
        {
          assertFunctionNames: [
            "expect",
            "expect*",
            "assert",
            "assert*",
            "expectFailureInstanceOf",
          ],
        },
      ],
      // `expect(value, message)`: Vitest's second argument labels a failure.
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
    },
    overrides: [
      // Every `NdArray` is made by `Impl`, which the interface hides so that
      // `free` can read its owner.
      {
        files: ["packages/effect-ext/src/internal/ndarray/core.ts"],
        rules: { "typescript/no-unsafe-class-instance-assignment": "off" },
      },
      {
        files: [
          "scripts/bundle-budgets.ts",
          "scripts/pure-calls.ts",
          "scripts/verify-release-artifact.ts",
        ],
        rules: {
          "effect/avoid-direct-json": "off",
          "effect/avoid-native-fetch": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/avoid-node-imports": "off",
          "effect/avoid-process-env": "off",
          "effect/avoid-sync-fs": "off",
          "effect/avoid-try-catch": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/casting-awareness": "off",
          "effect/imperative-loops": "off",
          "effect/no-length-comparison": "off",
          "effect/no-runtime-typeof": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effect/prefer-array-match": "off",
          "effect/prefer-effect-is": "off",
          "effect/prefer-option-over-null": "off",
          "effect/use-command-executor-service": "off",
          "effect/use-console-service": "off",
          "effect/use-filesystem-service": "off",
          "effect/use-path-service": "off",
          "typescript/no-unsafe-type-assertion": "off",
        },
      },
      // ---- The AI packages ----
      {
        files: aiPackages,
        rules: {
          // Spreading into a fresh object or array inside `map` is how this
          // family builds immutable values (a `readonly` embedding copied into
          // a mutable result); mutating in place would break the readonly
          // types the rule's fix needs.
          "oxc/no-map-spread": "off",
          // Effect 4 marks much of its surface `@stability unstable` (the
          // `effect/http*` modules, `AiError`, ...), so this fires on ~900
          // uses across the providers and drowns the findings that matter. The
          // language service keeps it as an editor suggestion
          // (tsconfig.base.json).
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // These suites provide each `it.effect` program its own layer at the
      // test entry point, after composing that layer's dependencies with
      // `Layer.provide`.
      {
        files: [
          "packages/effect-ai-cloudflare/tests/cohere.test.ts",
          "packages/effect-ai-cloudflare/tests/cohere-url.test.ts",
          "packages/effect-ai-cloudflare/tests/gateway.test.ts",
          "packages/effect-ai-cloudflare/tests/openai-moderation.test.ts",
          "packages/effect-ai-cloudflare/tests/openai-moderation-url.test.ts",
          "packages/effect-ai-cloudflare/tests/workers-ai.test.ts",
          "packages/effect-ai-cloudflare/tests/workers-ai-{models,run}.test.ts",

          "packages/effect-ext/tests/{har/har,sitemap/cache-purge,warc/warc,web/net-resolved,web/observability,web/site-base}.test.ts",
        ],
        rules: {
          "effecttsgo/strict-effect-provide": "off",
        },
      },
      // `unsafeCoerce<T>` is the evals suites' one deliberate escape hatch:
      // the caller names `T` to hand an ill-typed input to a failure path, so
      // the type parameter appears only in the return type by design, and the
      // unchecked assertion of an `unknown` input is the helper's whole job.
      {
        files: ["packages/effect-ext/tests/evals/helpers/unsafe.ts"],
        rules: {
          "typescript/no-unnecessary-type-parameters": "off",
          "effect/casting-awareness": "off",
          "effect/no-unknown-parameters": "off",
        },
      },
      // Lenient readers of a value whose shape is not known until it is read
      // member by member: a JSON Feed document, a sitemap `lastmod` (a `Date`,
      // a string or anything else, which reads as absent), an eval file's
      // default export, and an eval case's free-form fields rendered for a
      // judge or hashed into a cache key. Each narrows what it reads with a
      // `Predicate`, so `unknown` is the honest input type.
      {
        files: [
          "packages/effect-ext/src/json-feed/parse.ts",
          "packages/effect-ext/src/Sitemap.ts",
          "packages/effect-ext/src/evals/cli/LoadEvalFile.ts",
          "packages/effect-ext/src/evals/metrics/GEval.ts",
          "packages/effect-ext/src/evals/Cache.ts",
        ],
        rules: {
          "effect/no-unknown-parameters": "off",
          "effect/no-unsafe-dictionary-type": "off",
        },
      },
      // The evals result cache stores a task's output or a metric's score, of
      // the caller's type, as JSON, with no schema for it: the content-hash
      // key ties each read to the write of that same type.
      {
        files: ["packages/effect-ext/src/evals/Runner.ts"],
        rules: {
          "effect/casting-awareness": "off",
          "effect/no-unknown-parameters": "off",
        },
      },
      // `compact` rebuilds an object from its present members: `fromEntries`
      // widens the key set to `string`, and the mapped parameter type is what
      // guarantees every member was listed, so the result is restated as `A`.
      {
        files: ["packages/effect-ext/src/internal/json-feed/compact.ts"],
        rules: {
          "effect/casting-awareness": "off",
        },
      },
      // The `MediaRecorder` factory hands a `MediaStreamLike` to the platform
      // constructor; the stream came from this agent's own `getUserMedia` /
      // `getDisplayMedia`, so it is the platform's `MediaStream`.
      {
        files: ["packages/effect-platform-browser/src/internal/globals.ts"],
        rules: {
          "effect/casting-awareness": "off",
        },
      },
      // A lock request's withdraw controller lives as long as the request's
      // scope, not a fiber: the scope's finalizer aborts it to withdraw a
      // still-queued request, which `Effect.abortSignal` cannot express.
      {
        files: ["packages/effect-platform-browser/src/Locks.ts"],
        rules: {
          "effecttsgo/abort-controller-in-effect": "off",
        },
      },
      // The stub `LanguageModel` answers `generateObject` with whatever value
      // the test hands it, of any type.
      {
        files: ["packages/effect-ext/tests/ai/helpers/language-model.ts"],
        rules: {
          "effect/no-unknown-parameters": "off",
        },
      },
      // `FileSystem`, `Path`, `PlatformError`, `Sse` and `Cookies` are marked
      // unstable throughout Effect 4, and the browser file system, the event
      // source and the cookie store implement them, and the scheduler
      // benchmark measures `HtmlScheduler`; the language service keeps the
      // reminder as an editor suggestion (tsconfig.base.json).
      {
        files: [
          "packages/effect-platform-worker-shared/src/**",
          "packages/effect-platform-worker-shared/bench/**",
        ],
        rules: {
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // The crawl examples' suites run each test against its own stub web, so
      // the helper that provides the crawler over it is that test's entry point.
      {
        files: ["examples/crawl/tests/support.ts"],
        rules: {
          "effecttsgo/strict-effect-provide": "off",
        },
      },
      // The Cloudflare example's binding types describe the Workers runtime's
      // own shapes (`null` for a missing R2 object, `unknown` rows and stored
      // values), so Cloudflare's bindings satisfy them; the adapters parse
      // what they return.
      {
        files: ["examples/crawl/src/cloudflare/bindings.ts"],
        rules: {
          "effect/no-unknown-parameters": "off",
          "effect/no-unknown-returns": "off",
          "effect/prefer-option-over-null": "off",
        },
      },
      // Its test doubles stand in for those bindings, so they are written in
      // the same Promise, `null` and mutable-map shapes, over `node:sqlite`;
      // `inWorker` provides each test its layer, as `support.ts` does.
      {
        files: ["examples/crawl/tests/cloudflare/doubles.ts"],
        rules: {
          "effect/avoid-native-object-helpers": "off",
          "effect/avoid-node-imports": "off",
          "effect/avoid-try-catch": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/casting-awareness": "off",
          "effect/no-known-value-widening": "off",
          "effect/no-runtime-typeof": "off",
          "effect/no-unknown-parameters": "off",
          "effect/prefer-option-over-null": "off",
          "effect/require-safety-comment-for-type-assertion": "off",
          "effecttsgo/strict-effect-provide": "off",
        },
      },
      // The Worker's `fetch`, `queue` and `scheduled` handlers are its entry
      // points, where the program runs.
      {
        files: ["examples/crawl/worker/index.ts"],
        rules: {
          "effect/effect-run-in-body": "off",
        },
      },
      // `layerPerTest` provides each evals test its own layer build (the test
      // is that program's entry point), and `describeLayerPerTest` passes its
      // caller's suite name through to `describe`.
      {
        files: ["packages/effect-ext/tests/evals/helpers/layerPerTest.ts"],
        rules: {
          "effecttsgo/strict-effect-provide": "off",
          "vitest/valid-title": "off",
        },
      },
      // Build/test configs are evaluated by Vite and Vitest in bare Node,
      // before any Effect runtime exists — there is no `Config` provider to
      // read from and no `FileSystem` service to call, so `process.env` and
      // `node:*` are the only things that work there. The same holds for the
      // other plain-Node files: the dist guard under `scripts/`, the
      // `effect-evals` bin launcher and its module-resolution hook
      // (`loader.mjs`), which run before the CLI's Effect runtime exists, and
      // the loader test fixtures that stand in for a consumer's plain modules.
      {
        files: [
          "scripts/**",
          "packages/effect-ext/bench/**",
          "packages/effect-ext/bin/**",
          "packages/effect-asyncapi-generator/bin/**",
          "packages/effect-ext/src/evals/cli/loader.mjs",
          "packages/effect-ext/tests/evals/fixtures/loader/**",
        ],
        rules: {
          "effect/avoid-node-imports": "off",
          "effect/avoid-sync-fs": "off",
          "effect/avoid-process-env": "off",
          // Plain Node: native loops, `.length` and `Object.fromEntries` are
          // the idiom.
          "effect/imperative-loops": "off",
          "effect/no-length-comparison": "off",
          "effect/prefer-array-match": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/use-console-service": "off",
          "effect/use-filesystem-service": "off",
          "effect/use-path-service": "off",
          "effect/avoid-native-fetch": "off",
          "effect/effect-promise-vs-trypromise": "off",
          // Plain Node again: `child_process` / `os` / `try`-`catch` / a native
          // `.sort()` are what is available without an Effect runtime, and
          // `makeDistResolve` is a hook factory, not an Effect service.
          "effect/use-command-executor-service": "off",
          "effect/use-temp-file-scoped": "off",
          "effect/avoid-try-catch": "off",
          "effect/prefer-array-sort": "off",
          "effect/no-service-constructor-imports": "off",
          // No Schema or tagged-error runtime is loaded here: the dist guard
          // reports through a thrown `Error` and reads `package.json` and
          // `tsc`'s output with `JSON.parse`, as plain Node does.
          "effect/avoid-untagged-errors": "off",
          "effect/avoid-direct-json": "off",
          // The dist guard imports each entry in turn so its report reads in
          // order and one failing import is attributed to its specifier.
          "eslint/no-await-in-loop": "off",
          // `flatMap` over a fresh spread of two diagnostic arrays, not an
          // element modified in place.
          "oxc/no-map-spread": "off",
        },
      },
      // Each AI package's `tests/helpers/effect.ts` recording tracer must
      // hand Effect a mutable native `Map`: `Tracer.Span.attributes` is a
      // `ReadonlyMap` the span's own `attribute(key, value)` writes through.
      {
        files: [
          "packages/effect-ai-*/tests/helpers/effect.ts",
          "packages/effect-ext/tests/{ai,evals}/helpers/effect.ts",
        ],
        rules: {
          "effect/avoid-native-object-helpers": "off",
        },
      },
      // The bin and loader tests spawn the real plain-Node launcher and
      // resolution hook as a child `node` with the bin's own flags, in a
      // scratch package they lay out on disk: what they assert is Node's own
      // process behaviour (argv, stderr warnings), which only the Node APIs
      // reproduce.
      {
        files: [
          "packages/effect-ext/tests/evals/cli/bin.test.ts",
          "packages/effect-ext/tests/evals/cli/loader.test.ts",
        ],
        rules: {
          "effect/avoid-node-imports": "off",
          "effect/avoid-sync-fs": "off",
          "effect/use-command-executor-service": "off",
          "effect/use-filesystem-service": "off",
          "effect/use-path-service": "off",
          "effect/use-temp-file-scoped": "off",
        },
      },
      // `Cache.hashKey` canonicalises native `Map` / `Set` inputs (a golden
      // is any user value), so its tests must build native ones: a `HashMap`
      // would test a different input and break the pinned digest.
      {
        files: ["packages/effect-ext/tests/evals/cache.test.ts"],
        rules: {
          "effect/avoid-native-object-helpers": "off",
        },
      },
      // `jsonValidity` reports `JSON.parse`'s own `SyntaxError` message as its
      // reason (the user-facing point of the scorer); Schema's JSON codec
      // discards that cause for a generic "a valid JSON string" issue.
      // Its `Effect.try` necessarily carries `JSON.parse`'s thrown value as
      // `unknown` until `catchIf(isSyntaxError, …)` narrows it out and the
      // remainder dies, so `any-unknown-in-error-context` cannot apply.
      {
        files: ["packages/effect-ext/src/evals/scorers/JsonValidity.ts"],
        rules: {
          "effect/avoid-direct-json": "off",
          "effecttsgo/any-unknown-in-error-context": "off",
        },
      },
      // `Cache.hashKey` hands `crypto.subtle.digest`'s rejection on as
      // `unknown` for one step before `Effect.orDie` turns it into a defect
      // (SHA-256 over bytes cannot fail); a typed error would name a failure
      // no caller can see.
      {
        files: ["packages/effect-ext/src/evals/Cache.ts"],
        rules: {
          "effecttsgo/any-unknown-in-error-context": "off",
        },
      },
      // `cli/Run` builds a user eval file's exported `layer`, whose error and
      // services are whatever that file declares (`Layer.Layer<R, unknown>`):
      // the CLI cannot name them, and every failure is reported, not typed.
      {
        files: ["packages/effect-ext/src/evals/cli/Run.ts"],
        rules: {
          "effecttsgo/any-unknown-in-error-context": "off",
        },
      },
      // ---- `effect/prefer-option-over-null`: where a nullable spelling is the contract ----
      {
        // The `*Like` interfaces mirror platform objects (`NetworkInformation`,
        // `UserActivation`, `Lock`, `Document.fullscreenElement`,
        // `IdleDetector`, `PermissionStatus.onchange`, `sendBeacon`'s body),
        // whose members really are `null` / `undefined`: the DOM object must
        // stay assignable, so the mirror keeps the platform's spelling, and
        // the adapter converts each one to `Option` at the boundary. The
        // `BrowserTesting` doubles implement the same mirrors.
        files: [
          "packages/effect-platform-browser/src/{Fullscreen,IdleDetection,Locks,Navigator}.ts",
          "packages/effect-platform-browser/src/testing/{fullscreen,idle-detection,locks,navigator,permissions}.ts",
          // The service worker mirrors: `openWindow`, `navigate`, `Clients.get`,
          // and `PushEvent.data`, `null` for a push without a payload.
          "packages/effect-platform-service-worker/src/{Clients,Events}.ts",
          // The page's mirrors: `controller`, the registration's workers,
          // `getRegistration`, `getSubscription`.
          "packages/effect-platform-browser/src/{BackgroundFetch,ServiceWorkerContainer,PushManager}.ts",
          // The observer entries: `rootBounds`, a mutation record's
          // `attributeName` and `oldValue`.
          "packages/effect-platform-browser/src/DomObservers.ts",
          "packages/effect-platform-browser/src/testing/dom-observers.ts",
          // The Navigation API's entries: `url`, `null` for an opaque origin,
          // and an event's `downloadRequest`.
          "packages/effect-platform-browser/src/Navigation.ts",
          "packages/effect-platform-browser/src/testing/navigation.ts",
          // `attributeChangedCallback`'s old and new values, `null` when the
          // attribute is absent.
          "packages/effect-platform-browser/src/CustomElements.ts",
          // WebAuthn's `authenticatorAttachment`, `getPublicKey()` and
          // `userHandle`, each `null` where the authenticator gives none.
          "packages/effect-platform-browser/src/Credentials.ts",
          "packages/effect-platform-browser/src/testing/credentials.ts",
          // An utterance's `voice`, `null` for the default voice.
          "packages/effect-platform-browser/src/SpeechSynthesis.ts",
          "packages/effect-platform-browser/src/testing/speech-synthesis.ts",
          // A launch's `targetURL`, `null` for a file launch in some agents.
          "packages/effect-platform-browser/src/InstalledApp.ts",
          // A port's `readable` and `writable`, `null` while the port is closed
          // or after a fatal error, and a device event's `target`.
          "packages/effect-platform-worker-shared/src/Serial.ts",
          "packages/effect-platform-worker-shared/src/internal/device.ts",
          "packages/effect-platform-worker-shared/tests/Serial.test.ts",
          "packages/effect-platform-browser/src/testing/serial.ts",
          // A USB transfer's `data`, and a device's string descriptors.
          "packages/effect-platform-worker-shared/src/Usb.ts",
          "packages/effect-platform-worker-shared/tests/Usb.test.ts",
          "packages/effect-platform-browser/src/testing/usb.ts",
          // A HID device event's `target`.
          "packages/effect-platform-worker-shared/tests/Hid.test.ts",
          "packages/effect-platform-browser/src/testing/hid.ts",
          // A Bluetooth device's `name` and `gatt`, and a characteristic's
          // `value`, each missing until the platform has one.
          "packages/effect-platform-browser/src/Bluetooth.ts",
          // A report's body, and what it can't say.
          "packages/effect-platform-worker-shared/src/Reporting.ts",
          "packages/effect-platform-browser/src/testing/bluetooth.ts",
          // `mediaSession.metadata` and a removed action handler, and
          // `document.pictureInPictureElement`.
          "packages/effect-platform-browser/src/{MediaSession,PictureInPicture}.ts",
          "packages/effect-platform-browser/src/testing/{media-session,picture-in-picture}.ts",

          // A gamepad's empty slot and missing motor, `pointerLockElement`, and
          // the angles, axes and sensor readings a device can't give.
          "packages/effect-platform-browser/src/{Gamepads,Motion,PointerLock}.ts",
          "packages/effect-platform-browser/src/testing/{gamepads,motion,pointer-lock}.ts",
          "packages/effect-platform-worker-shared/src/Sensors.ts",

          // A document's `defaultView`, `null` once its window is gone.
          "packages/effect-platform-browser/src/CanvasElement.ts",

          // `window.open`, `null` for a blocked popup.
          "packages/effect-platform-browser/src/Windows.ts",
          // A drag event's `dataTransfer`, `null` for a synthetic event, and a
          // dropped item's `getAsFile` and `getAsFileSystemHandle`, `null` for
          // an item that is not a file.
          "packages/effect-platform-browser/src/FileDrop.ts",
          "packages/effect-platform-browser/src/testing/file-drop.ts",
          // `getContext`, `null` for a canvas with another context.
          "packages/effect-platform-worker-shared/src/Canvas.ts",

          // A payment's payer and shipping members, `null` where the page did
          // not ask for them.
          "packages/effect-platform-browser/src/Payments.ts",
          "packages/effect-platform-browser/src/testing/payments.ts",

          // A peer connection's `localDescription`, the `null` candidate that
          // ends gathering, and `replaceTrack`, which takes `null` to send none.
          "packages/effect-platform-browser/src/Rtc.ts",
          "packages/effect-platform-browser/src/testing/rtc.ts",

          // An NDEF record's `mediaType`, `id`, `encoding`, `lang` and `data`,
          // each `null` where its type has none.
          "packages/effect-platform-browser/src/Nfc.ts",
          // `cookieStore.get`, which resolves `null` for a cookie that is not set.
          "packages/effect-platform-worker-shared/src/CookieStore.ts",
          // `mark` and `measure`, which return no entry in older agents.
          "packages/effect-platform-worker-shared/src/Performance.ts",
          "packages/effect-platform-browser/src/testing/performance.ts",
          // `FileSystem`'s own option types (`recursive?: boolean | undefined`,
          // `prefix?: string | undefined`), which the OPFS adapter implements.
          "packages/effect-platform-worker-shared/src/BrowserFileSystem.ts",
          // `PlatformAdapter.ambient`'s reader, which returns the global as
          // `globalThis` spells it (`undefined` where it is missing), and
          // `Element.closest`, `null` where no ancestor matches.
          "packages/effect-platform-worker-shared/src/PlatformAdapter.ts",
          "packages/effect-platform-browser/src/DomEvents.ts",
        ],
        rules: { "effect/prefer-option-over-null": "off" },
      },
      {
        // Wire and row shapes: Cohere's and Mistral's chat APIs send an
        // explicit `content: null` beside tool calls, `Sitemap.FeedEntry`
        // is the SQL row a nullable column produces, and AsyncAPI 3 spells a
        // channel with no fixed address `address: null` (the AsyncAPI suites
        // read a document's optional members as the wire shape spells them).
        files: [
          "packages/effect-ai-{cohere,mistral}/src/internal/wire.ts",
          "packages/effect-ext/src/Sitemap.ts",
          "packages/effect-ext/src/AsyncApi.ts",
          "packages/effect-ext/tests/asyncapi/AsyncApi.test.ts",
          "packages/effect-asyncapi-generator/tests/AsyncApiGenerator.test.ts",
        ],
        rules: { "effect/prefer-option-over-null": "off" },
      },
      {
        // `effect/ai`'s contract: its models report a value a provider may
        // not supply as `T | undefined` (`EmbeddingModel`'s `inputTokens`),
        // so the AI model tags and the providers that fill them match it and
        // combine with upstream models without conversion.
        files: [
          "packages/effect-ext/src/{Classifier,DocumentParse,Image,Moderation,MultimodalEmbedding,Reranker,Speech,VoiceConversion}Model.ts",
          "packages/effect-ai-cloudflare/src/OpenAiModeration.ts",
        ],
        rules: { "effect/prefer-option-over-null": "off" },
      },
      {
        // Spec and encoding contracts: RFC 6570 §2.3 makes `null` /
        // `undefined` undefined variables that `UriTemplate.expand` must
        // accept, and the tri-state's nullable encoding (`TriState`'s
        // `*NullOr` readers and their tests) is `null` / `undefined` by
        // definition.
        files: [
          "packages/effect-ext/src/uri-template/uri-template.ts",
          "packages/effect-ext/src/TriState.ts",
          "packages/effect-ext/tests/TriState.{test,types}.ts",
        ],
        rules: { "effect/prefer-option-over-null": "off" },
      },
      // ---- effect-ext's web modules ----
      {
        files: webModules,
        rules: {
          // The `effect/http*` modules are marked unstable throughout
          // Effect 4; the feeds, sitemap and request policies are built on them.
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      {
        // `BroadcastChannel.postMessage` takes no `targetOrigin`.
        files: ["packages/effect-platform-browser/src/Broadcast.ts"],
        rules: { "unicorn/require-post-message-target-origin": "off" },
      },
      {
        // The in-memory Web Locks double mirrors the platform's promise
        // plumbing: its `then` callbacks return nothing on purpose.
        files: ["packages/effect-platform-browser/src/testing/locks.ts"],
        rules: { "promise/always-return": "off", "promise/no-callback-in-promise": "off" },
      },
      // The worker platform packages' boundary with `postMessage` and the
      // worker globals: a message, an event and a received value are
      // `unknown` until a schema or `toUncaught` reads them, which is the
      // parse step these functions are.
      {
        files: [
          "packages/effect-platform-worker-shared/src/{WorkerMessaging,WorkerScope,WorkerRuntime,Performance}.ts",
          "packages/effect-platform-worker/src/*.ts",
          "packages/effect-platform-service-worker/src/**/*.ts",
          "packages/effect-platform-browser/src/**/*.ts",
        ],
        rules: {
          "effect/no-unknown-parameters": "off",
          // `effect/workers`' `Transferable` (the transfer-list collector)
          // is marked unstable throughout Effect 4.
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // worker-shared's fake GPU implements the slice of `GPU`,
      // `GPUAdapter` and `GPUDevice` the package calls, then stands in for
      // the whole interface: it is cast once per object, and mirrors the
      // platform's own shapes (`null` scopes, rejected promises of `Error`s,
      // mutable bookkeeping a test reads). Its canvas double does the same for
      // drawing contexts, and the browser package's fake audio contexts and
      // picture-in-picture window do too.
      {
        files: [
          "packages/effect-platform-worker-shared/src/{Gpu,Canvas}Testing.ts",
          "packages/effect-platform-browser/src/testing/{picture-in-picture,web-audio}.ts",
        ],
        rules: {
          "effect/no-chained-type-assertions": "off",
          "effect/require-safety-comment-for-type-assertion": "off",
          "effect/casting-awareness": "off",
          "effect/avoid-any": "off",
          "effect/prefer-option-over-null": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/avoid-native-object-helpers": "off",
          "unicorn/consistent-function-scoping": "off",
        },
      },
      // `RationalExt` extends `effect/Rational`, and `DataFrameCsv` reads and
      // writes through `effect/encoding`'s `Csv`, both of which Effect marks
      // unstable throughout; every call into them would otherwise warn.
      {
        files: ["packages/effect-ext/src/{RationalExt,DataFrameCsv}.ts"],
        rules: {
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // `Crawl` is a policy layer over `effect/http`'s client, which Effect
      // marks unstable throughout; every request type would otherwise warn.
      {
        files: [
          "packages/effect-ext/src/{Crawl.ts,crawl/**}",
          "packages/effect-ext/src/internal/crawl.ts",
          "packages/effect-ext/tests/crawl/**",
        ],
        rules: {
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // History state is whatever a page stored with it: the platform's
      // `getState()` and `history.state` are `unknown` until
      // `Navigation.state(schema)` decodes them.
      {
        files: [
          "packages/effect-platform-browser/src/Navigation.ts",
          "packages/effect-platform-browser/src/testing/navigation.ts",
        ],
        rules: { "effect/no-unknown-returns": "off" },
      },
      // `CanvasLike.getContext` is the platform's: an `HTMLCanvasElement`
      // types the `webgpu` context as any `RenderingContext`, so the layer
      // checks what it got before configuring it.
      {
        files: ["packages/effect-platform-worker-shared/src/GpuCanvas.ts"],
        rules: { "effect/no-unknown-returns": "off" },
      },
      // The worker platform suites run a program under `WorkerRuntime`'s
      // `runMain`, an entry point, with a capturing logger; their stubs
      // mirror `postMessage(message: any)`, and the fake globals they
      // install are whatever the platform puts there.
      {
        files: [
          "packages/effect-platform-{worker-shared,worker,service-worker,browser}/tests/**/*.ts",
        ],
        rules: {
          "effect/no-unsafe-dictionary-type": "off",
          "effecttsgo/strict-effect-provide": "off",
          "effect/no-unknown-parameters": "off",
        },
      },
      // A page's script, loaded by an iframe of the `Windows` browser suite,
      // is an entry point: it runs its program.
      {
        files: ["packages/effect-platform-browser/tests/browser/fixtures/windows-echo.ts"],
        rules: { "effect/effect-run-in-body": "off" },
      },
      // `Performance.measuredTracer` records a measure from `Span.end`, a
      // synchronous callback the fiber runtime makes, so it runs the measure
      // there: that callback is the run boundary.
      {
        files: ["packages/effect-platform-worker-shared/src/Performance.ts"],
        rules: {
          "effect/effect-run-in-body": "off",
        },
      },
      // The service worker's cache, strategy and notification suites came
      // from effect-ext's web suites and still run each program with
      // `Effect.runPromise` rather than `@effect/vitest`'s `it.effect`.
      {
        files: ["packages/effect-platform-service-worker/tests/{Fetch,Notifications}.test.ts"],
        rules: {
          "effect/effect-run-in-body": "off",
        },
      },
      // `describeError`'s documented last resort stringifies an object
      // (`String(error)`), whatever its `toString` gives: that text is the
      // contract, so no property can be picked instead.
      {
        files: ["packages/effect-ext/src/Observability.ts"],
        rules: {
          "typescript/no-base-to-string": "off",
        },
      },
      // `logStructured` is called from plain code and runs its effect with
      // `Effect.runSync`: it IS the entry point, where providing the JSON
      // logger belongs.
      {
        files: ["packages/effect-ext/src/Observability.ts"],
        rules: {
          "effecttsgo/strict-effect-provide": "off",
        },
      },
      // `ServiceWorker.listen` is the worker's run boundary: the browser
      // dispatches an event to it and takes a promise back.
      {
        files: ["packages/effect-platform-service-worker/src/ServiceWorker.ts"],
        rules: {
          "effect/effect-run-in-body": "off",
        },
      },
      // A service worker handler names the event type it is dispatched
      // (`(message, event: ExtendableMessageEvent) => …`), which `Handler`
      // does not carry: the parameter is how a caller gets past the
      // structural `*Like` slice.
      {
        files: [
          "packages/effect-platform-service-worker/src/{CookieSubscriptions,Events,Notifications}.ts",
          "packages/effect-platform-service-worker/src/internal/events.ts",
        ],
        rules: {
          "typescript/no-unnecessary-type-parameters": "off",
        },
      },
      // `onFetch`'s route table is a heterogeneous tuple of
      // `Route<unknown, any>`: a matched handler's failure is `unknown` (a
      // rejection is what `respondWith` turns into a network error).
      {
        // The `sync` / `periodicsync` handler tables mix handlers with
        // different services and errors in the same way.
        files: [
          "packages/effect-platform-service-worker/src/Fetch.ts",
          "packages/effect-platform-service-worker/src/internal/events.ts",
        ],
        rules: {
          "effecttsgo/any-unknown-in-error-context": "off",
        },
      },
      // The web-platform-tests `mimesniff/` resources are binary files read
      // synchronously from disk at module load; `FileSystem` would need
      // `@effect/platform-node` for one test file.
      {
        files: ["packages/effect-ext/tests/mime/wpt-sniffing.test.ts"],
        rules: {
          "effect/use-filesystem-service": "off",
          "effect/avoid-sync-fs": "off",
        },
      },
      // ---- effect-ext's numeric modules ----
      // The numeric kernels (Euclid, Newton's method, square-and-multiply,
      // Miller–Rabin, continued fractions, the lazy range generators). Each
      // iterates a scalar state until a numeric condition holds; there is no
      // collection to map or fold and the iteration count is unknown up
      // front, so an `Array` combinator would first have to materialise one.
      // Recursion is no alternative (no tail calls: inputs would be bounded by
      // stack depth), and the generators must stay lazy, since a range may be
      // unbounded. The public modules call these kernels, so a loop anywhere
      // else is still an error.
      // The random-number kernels (`src/internal/random/`): word-level
      // arithmetic and block fills that run once per draw, where a
      // combinator's closure would cost more than the draw itself. Their
      // typed-array reads are within bounds the loop itself establishes.
      {
        files: ["packages/effect-ext/src/internal/random/**"],
        rules: {
          "effect/imperative-loops": "off",
          "effect/avoid-non-null-assertion": "off",
        },
      },
      // The array kernels (`src/internal/ndarray/`): strided loops over typed
      // arrays, generated one copy per typed array class
      // (`scripts/generate-ndarray-kernels.mjs`) so each stays monomorphic,
      // plus the row iterator, sort and shape arithmetic that drive them.
      // A combinator's closure per element would cost more than the
      // element's arithmetic; dispatching a kernel from its per-class table
      // needs one cast to a common signature; and the tables, typed-array
      // reads and plain-number checks are the representation itself, below
      // the domain types the public modules expose.
      {
        files: [
          "packages/effect-ext/src/internal/ndarray/**",
          "packages/effect-ext/src/internal/compute/**",
        ],
        rules: {
          "effect/imperative-loops": "off",
          "effect/avoid-non-null-assertion": "off",
          "effect/casting-awareness": "off",
          "effect/require-safety-comment-for-type-assertion": "off",
          "effect/no-runtime-typeof": "off",
          "effect/prefer-effect-is": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effect/no-known-value-widening": "off",
          "effect/no-unknown-returns": "off",
          "effect/no-unknown-parameters": "off",
          "effect/no-length-comparison": "off",
          "effect/prefer-array-match": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/prefer-option-over-null": "off",
          "unicorn/no-new-array": "off",
          // The type-aware lint resolves `Promote<A, B>` eagerly and calls
          // the lookup's assertion redundant; the type checker needs it.
          "typescript/no-unnecessary-type-assertion": "off",
        },
      },
      // "Shape" is the array term of art (NumPy's `shape`, `reshape`,
      // `broadcast_shapes`): the lengths of an array's axes.
      // The NdArray benchmark is an entry point: it runs each operation many
      // times to time it, so it runs effects itself.
      {
        files: ["packages/effect-ext/bench/ndarray.ts"],
        rules: {
          "effect/effect-run-in-body": "off",
        },
      },
      {
        files: [
          "packages/effect-ext/src/{DType,NdArray,Ufunc,Kernel,ComputeBackend,ComputeConformance}.ts",
          "packages/effect-ext/src/internal/{ndarray,compute}/**",
          "packages/effect-ext/tests/{ndarray,compute}/**",
          "packages/effect-ext/bench/ndarray.ts",
        ],
        rules: {
          "effect/no-shape-in-symbol-names": "off",
        },
      },
      {
        files: ["packages/effect-ext/src/internal/numeric/**"],
        rules: {
          "effect/imperative-loops": "off",
        },
      },
      // The per-field record kernel behind struct `Layout`s, `Vec` and
      // `StructOfArrays`: it runs once per record in a hot append or read
      // loop, where a combinator's closure and intermediate array per field
      // cost several times the field writes themselves. Building the record
      // key by key ends in one assertion that every key was set.
      {
        files: ["packages/effect-ext/src/internal/record.ts"],
        rules: {
          "effect/imperative-loops": "off",
          "effect/casting-awareness": "off",
        },
      },
      // The DataFrame kernels (`src/internal/dataframe/`): gathers,
      // factorisation, group statistics and join pairing are loops over
      // typed arrays within bounds the loop establishes, where a closure per
      // row would cost more than the row's work; a column is rebuilt over new
      // storage of its own kind with one assertion, and a gather reports "no
      // nulls" as `undefined` so the loop allocates no `Option`. Row orders
      // are an `Int32Array`'s own stable sort, with no copy into an array.
      {
        files: ["packages/effect-ext/src/internal/dataframe/**"],
        rules: {
          "effect/imperative-loops": "off",
          "effect/avoid-non-null-assertion": "off",
          "effect/casting-awareness": "off",
          "effect/require-safety-comment-for-type-assertion": "off",
          "effect/prefer-option-over-null": "off",
          "effect/avoid-direct-tag-checks": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/no-known-value-widening": "off",
          "effect/prefer-array-sort": "off",
          "unicorn/no-array-sort": "off",
        },
      },
      // `Parallel` handles typed arrays of every element type through one code
      // path: a constructor is only known by its value, `set` is called on two
      // arrays the caller has already checked are of one kind, and a handler's
      // arrays are restated as its task's once each passed `instanceof`.
      {
        files: [
          "packages/effect-ext/src/internal/parallel/arrays.ts",
          "packages/effect-ext/src/internal/parallel/task.ts",
        ],
        rules: {
          "effect/casting-awareness": "off",
        },
      },
      // `Parallel` is built on `effect/rpc` and `effect/workers`, which
      // Effect 4 marks unstable throughout; the language service keeps the
      // reminder as an editor suggestion (tsconfig.base.json).
      {
        files: [
          "packages/effect-ext/src/Parallel.ts",
          "packages/effect-ext/src/internal/parallel/**",
        ],
        rules: {
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // The pool's suite spawns real Node worker threads, which
      // `NodeWorker.layer` takes from `node:worker_threads`, and its task
      // handlers are the hot per-index loops a pool exists to run.
      {
        files: ["packages/effect-ext/tests/parallel/**"],
        rules: {
          "effect/avoid-node-imports": "off",
          "effect/imperative-loops": "off",
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // `SshServer` reads a protocol: each side is a loop that reads one message
      // and acts on it before the next, and its codecs are loops over bytes.
      // `effect/crypto` and `effect/socket`, which it is made of, are marked
      // unstable throughout Effect 4. The tests are a client that does the
      // same, step by step.
      {
        files: [
          "packages/effect-ext/src/SshServer.ts",
          "packages/effect-ext/src/internal/ssh/**",
          "packages/effect-ext/tests/ssh/**",
        ],
        rules: {
          "effect/imperative-loops": "off",
          "effect/yield-in-for-loop": "off",
          // Messages are dispatched on their number, an open set.
          "effect/prefer-match-over-switch": "off",
          // `return yield*` on a failure, which never returns, is how the
          // compiler learns that; the function itself returns nothing.
          "typescript/consistent-return": "off",
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // The test client reads what the test has just had the server send, so a
      // missing or unexpected message is a defect that fails the test. Helpers
      // named for what they expect hold some of the assertions.
      {
        files: ["packages/effect-ext/tests/ssh/**"],
        rules: {
          "effect/avoid-option-getorthrow": "off",
          "effect/avoid-untagged-errors": "off",
          "vitest/no-standalone-expect": "off",
          // What the types refuse, a JavaScript caller can still pass.
          "effect/avoid-ts-ignore": "off",
        },
      },
      // `struct` builds a record field by field, and the test client takes the
      // algorithms a test names: one assertion each, with its reason.
      {
        files: [
          "packages/effect-ext/src/internal/ssh/wire.ts",
          "packages/effect-ext/tests/ssh/client.ts",
        ],
        rules: { "effect/casting-awareness": "off" },
      },
      // Each fuzz test of `SshServer` is an entry point that provides its own
      // layer: the other parsers in the file need none.
      {
        files: ["packages/effect-ext/tests/fuzz.test.ts"],
        rules: { "effecttsgo/strict-effect-provide": "off" },
      },
      // `effect/net/Host` is experimental, and holds Effect's only domain name
      // type: an email address's domain is one rather than a second brand.
      {
        files: ["packages/effect-ext/src/EmailAddress.ts"],
        rules: { "effecttsgo/experimental-api-usage": "off" },
      },
      // `effect/encoding/Zip` is experimental throughout Effect 4; WACZ writes
      // its archives with it rather than with a second ZIP encoder.
      {
        files: ["packages/effect-ext/src/Wacz.ts"],
        rules: { "effecttsgo/experimental-api-usage": "off" },
      },
      // `Query` interprets a filter tree over records of any type: a field's
      // value is only known to be one of the kinds it compares at run time,
      // which is the evaluator's job to find out.
      {
        files: ["packages/effect-ext/src/{Query,QueryParams}.ts"],
        rules: {
          "effect/no-unknown-parameters": "off",
          "effect/no-unknown-returns": "off",
        },
      },
      // AsyncAPI: `effect/Codegen` and `effect/SchemaRepresentation` are
      // experimental, and `effect/rpc`, `effect/socket` and `effect/unstable/cli`
      // unstable, throughout Effect 4; they are what these modules build on.
      // An AsyncAPI document is open JSON: its extension and `bindings`
      // dictionaries hold whatever a protocol defines, and the generator's
      // reader (and the suites' reference checks) walk an unparsed document
      // node by node, so `unknown` values are the input these functions parse.
      {
        files: [
          "packages/effect-ext/src/{AsyncApi,SocketApi}.ts",
          "packages/effect-ext/src/internal/asyncapi/**",
          "packages/effect-asyncapi-generator/src/**",
          "packages/effect-ext/tests/asyncapi/**",
          "packages/effect-asyncapi-generator/tests/**",
        ],
        rules: {
          "effecttsgo/experimental-api-usage": "off",
          "effecttsgo/unstable-api-usage": "off",
          "effect/no-unknown-parameters": "off",
          "effect/no-unknown-returns": "off",
          "effect/no-unsafe-dictionary-type": "off",
        },
      },
      // `Dataflow` runs a graph whose nodes hold records and keys of any type:
      // the typed operators erase them into the graph once (each assertion
      // says so), and the engine and its Z-sets only compare and hash them.
      {
        files: [
          "packages/effect-ext/src/Dataflow.ts",
          "packages/effect-ext/src/internal/dataflow/zset.ts",
        ],
        rules: {
          "effect/no-unknown-parameters": "off",
          "effect/no-unknown-returns": "off",
          "effect/casting-awareness": "off",
        },
      },
      // The Web Annotation selectors (`refinedBy`) and GeoJSON's geometry
      // collections are recursive, so their types are interfaces of the schemas' names, written before the
      // schemas; the rule only recognises a `typeof X.Type` alias, which a
      // recursive schema cannot derive.
      {
        files: ["packages/effect-ext/src/{GeoJson,TextAnchor}.ts"],
        rules: {
          "effect/require-schema-type-alias": "off",
        },
      },
      // `TextAnchor`'s kernels: the edit-distance recurrence runs per cell
      // of a quote-by-text table, and the offset conversions per code unit.
      // `TextSelection`'s DOM walks visit every node under the root per
      // anchor, and DOM child lists are linked, not arrays.
      // Structured-field Dictionaries and Parameters are ordered, and a repeated
      // key keeps its first position: a native `Map`'s contract, not `HashMap`'s.
      {
        files: [
          "packages/effect-ext/src/StructuredField.ts",
          "packages/effect-ext/src/internal/structured-field/**",
          "packages/effect-ext/tests/structured-field/**",
        ],
        rules: { "effect/avoid-native-object-helpers": "off" },
      },
      // `StructuredField`'s parser and serialiser transcribe RFC 9651 §4's
      // algorithms, which walk the field a character at a time.
      {
        files: ["packages/effect-ext/src/internal/structured-field/**"],
        rules: {
          "effect/imperative-loops": "off",
        },
      },
      {
        files: [
          "packages/effect-ext/src/internal/text-anchor/**",
          "packages/effect-platform-browser/src/internal/text-selection.ts",
        ],
        rules: {
          "effect/imperative-loops": "off",
        },
      },
      // `bytesEqual`, `compareBytes` and the short-ASCII decoder behind `Str`
      // and `StringBuf`: equality, `Order` and `toString` run per key in a
      // parser, and a callback per byte (`every`, `findIndex`) costs several
      // times the comparison it makes; `Match` would allocate per call to
      // pick the `String.fromCharCode` arity. `bench/str.ts` measures them.
      {
        files: ["packages/effect-ext/src/internal/byteKernels.ts"],
        rules: {
          "effect/imperative-loops": "off",
          "effect/prefer-match-over-switch": "off",
        },
      },
      // `brandAs`, `unsafeBrand` and `unbranded` are the only brand
      // assertions in the numeric modules (every other module calls them). A
      // brand is a phantom type with no runtime data, so no type guard can
      // narrow a `number` to `I8`; each caller states the invariant that makes
      // its value a member. `brandAs` must step through `unknown` because
      // TypeScript cannot relate a generic brand `A` to `Schema.brand`'s
      // output, and `unsafeBrand`'s brand parameter appears only in its return
      // type by design (the caller names the brand).
      {
        files: ["packages/effect-ext/src/internal/numeric/brand.ts"],
        rules: {
          "effect/casting-awareness": "off",
          "effect/avoid-any": "off",
          "effect/no-chained-type-assertions": "off",
          "typescript/no-unnecessary-type-parameters": "off",
        },
      },
      // These schemas decode IEEE 754 values, NaN and ±Infinity included, by
      // design: `Float` / `F32` model the whole domain (`NotNaN` / `Finite`
      // are the refinements that narrow it), `Complex`'s `{ re, im }` carries
      // such parts, and `Clamped`'s clamping decoder maps ±Infinity onto its
      // bounds (its exact `schema` uses `Schema.Finite`). A float `Column`
      // holds whatever its typed array holds, NaN included, and a CSV float
      // cell may read `NaN` or `Infinity`.
      {
        files: ["packages/effect-ext/src/{Float,F32,Complex,Clamped,Column,DataFrameCsv}.ts"],
        rules: {
          "effecttsgo/schema-number": "off",
        },
      },
      // `NetNode` is Node's resolver for `Net.HostResolver`: `node:dns` is
      // the thing it adapts, and it is a subpath Workers never import.
      {
        files: ["packages/effect-ext/src/NetNode.ts"],
        rules: {
          "effect/avoid-node-imports": "off",
        },
      },
      // This suite tests the serialisation protocols consumers hit:
      // `JSON.stringify` (each value object's `toJSON`) and Node's
      // `util.inspect` (`NodeInspectSymbol`). Calling them is the assertion.
      {
        files: ["packages/effect-ext/tests/numeric/Misc.test.ts"],
        rules: {
          "effect/avoid-direct-json": "off",
          "effect/avoid-node-imports": "off",
        },
      },
      // ---- effect-ext ----
      // `@effect/vitest` is Effect's own test runner, released in lockstep
      // with `effect` and pinned exactly beside it in the catalog, so an
      // "unstable" break arrives in the `effect` Dependabot PR and fails
      // there. Every `it.effect` call would otherwise warn.
      {
        files: ["packages/*/tests/**"],
        rules: {
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // The crawl examples are programs on `PoliteClient`, so on the
      // `effect/http*` modules Effect 4 marks unstable throughout.
      {
        files: ["examples/**"],
        rules: {
          "effecttsgo/unstable-api-usage": "off",
        },
      },
      // `StringBuf.make()` / `StringBuf.makeScoped()` mirror Rust's `String::new()`,
      // and a thunk keeps module evaluation free of top-level calls, which
      // `"sideEffects": false` claims of `dist/` (a constant would be one).
      {
        files: ["packages/effect-ext/src/StringBuf.ts"],
        rules: {
          "effecttsgo/lazy-effect": "off",
        },
      },
      // `AllocationError` echoes the caller's `size` / `align` back, including
      // the NaN or Infinity it was rejected for ("size must be a non-negative
      // integer"), so its fields are `Schema.Number` on purpose: `Finite`
      // would fail to construct the very error that reports them.
      {
        files: ["packages/effect-ext/src/Allocator.ts"],
        rules: {
          "effecttsgo/schema-number": "off",
        },
      },
      // Vite evaluates a config module synchronously in bare Node, before any
      // Effect runtime exists, so the config IS the run boundary: reading
      // `VITEST_MAX_WORKERS` through `Config` has to run there. The configs
      // are plain build tooling: `Object.fromEntries` is the idiom.
      {
        files: [
          "vite.package.ts",
          "vite.browser.ts",
          "vite.config.ts",
          "packages/*/vite.config.ts",
        ],
        rules: {
          "effect/effect-run-in-body": "off",
          "effect/avoid-native-object-helpers": "off",
        },
      },
      // Type-level tests: the expect-error directives ARE the assertions
      // (a statement that must fail to compile), and every binding exists to
      // be asserted against, never to be read.
      {
        files: ["**/tests/**/*.types.ts", "tests/dist-consumer/src/*.ts"],
        rules: {
          "eslint/no-unused-vars": "off",
          // An expect-error directive is the assertion itself.
          "effect/avoid-ts-ignore": "off",
          // `Equals<A, B>` compares `<X>() => X extends A ? 1 : 2` with its
          // twin: each `X` is used once by design, it is the standard exact
          // type-equality idiom.
          "typescript/no-unnecessary-type-parameters": "off",
          // `typeof X.Type` is the subject under test here: the assertion is
          // that the schema's decoded type survives (declaration emit), so
          // swapping in the exported alias would test the alias instead.
          "effecttsgo/unnecessary-typeof-type": "off",
        },
      },
      // The dist-consumer fixture resolves the package to its EMITTED
      // `dist/` declarations, which `vp check` does not build first: before a
      // build every imported type is `any`, so this union rule misreads the
      // assertions. `vp run check` (which builds) is that fixture's gate.
      {
        files: ["tests/dist-consumer/**"],
        rules: {
          "typescript/no-redundant-type-constituents": "off",
        },
      },
    ],
    // `typeCheck` stays off: on a clean tree (CI runs `vp check` before the
    // build) `tests/dist-consumer` resolves to unbuilt `dist/` declarations
    // and reports false errors; `vp run check` is the type gate.
    options: {
      typeAware: true,
      typeCheck: false,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
  run: {
    tasks: {
      // Everything CI runs, in order, stopping at the first failure.
      ci: {
        command: [
          "vp check --deny-warnings",
          "vp run --concurrency-limit 2 check",
          "vp run -r test:coverage",
          "vp run -r build",
          "vp run check:dist",
          "vp run bundle:budgets",
          "vp run docgen",
          "pnpm audit --audit-level high",
        ],
        cache: false,
      },
      // The `latest` CI leg: only what runs on Node, so the Node-independent
      // gates run once (create's docs/testing.md).
      "ci:node": {
        command: "vp run -r test:coverage && vp run -r build && vp run check:dist",
        cache: false,
      },
      // Every package's `check`, plus the dist-consumer check against the
      // emitted declarations (where a brand degrading to `string` shows up),
      // then alchemy.run.ts, which no package covers.
      check: {
        command: "tsc -p tsconfig.config.json",
        dependsOn: [
          ...packageNames.map((name) => `${name}#check`),
          "@effect-ext/dist-consumer#check",
          "@effect-ext/crawl-examples#check",
        ],
        cache: false,
      },
      // The browsers the real-browser suites run in (all three, or the
      // comma-separated `BROWSERS`), at the version the catalog's `playwright`
      // expects. `PLAYWRIGHT_INSTALL_DEPS=1` adds their system libraries (CI).
      "browser:install": {
        command:
          "playwright install ${PLAYWRIGHT_INSTALL_DEPS:+--with-deps} $(echo \"${BROWSERS:-chromium,firefox,webkit}\" | tr , ' ')",
        cache: false,
      },
      // Every real-browser suite: each package's contract cases against the
      // live APIs, in Chromium, Firefox and WebKit.
      "test:browser": {
        command: "echo 'test:browser: every contract green in every engine'",
        dependsOn: [
          "@thomasfosterau/effect-platform-browser#test:browser",
          "@thomasfosterau/effect-platform-service-worker#test:browser",
          "@thomasfosterau/effect-platform-worker-shared#test:browser",
        ],
        cache: false,
      },
      // Every package's docgen: compiles and runs each `@example` against `dist/`.
      docgen: {
        command: "echo 'docgen: every example compiled and ran'",
        dependsOn: packageNames.map((name) => `${name}#docgen`),
        cache: false,
      },
      // Checks the built entries as a consumer sees them (scripts/check-dist.mjs).
      "check:dist": {
        command: "node scripts/check-dist.mjs",
        dependsOn: packageNames.map((name) => `${name}#build`),
        cache: false,
      },
      // What each public entry costs an app, against bundle-budgets.json:
      // fails when one outgrows its budget or stops tree-shaking. `-- --write`
      // resets the budgets to today's sizes plus 10%.
      "bundle:budgets": {
        command: "node scripts/bundle-budgets.ts",
        dependsOn: packageNames.map((name) => `${name}#build`),
        cache: false,
      },
      // Each package's type gate and unit tests on the lowest versions its
      // peer ranges allow (scripts/peer-floors.mjs). Reinstalls, so it stays
      // out of `ci`; the `peer-floors` CI job runs it once per set of floors.
      "peer-floors": {
        command: "node scripts/peer-floors.mjs",
        cache: false,
      },
      // The publish job's script (.github/workflows/release.yml), after the
      // offline `check:dist` on the same commit: pnpm publishes each public
      // package whose version isn't on npm yet, in dependency order, under
      // OIDC trusted publishing; then `changeset git-tag` tags each untagged
      // version and reports the tags to `changesets/action` through
      // `CHANGESETS_OUTPUT`, which pushes them and creates the GitHub releases.
      // A failed publish stops before tagging; a re-run publishes only what is
      // missing. Uncached, so it sees the job's full environment. Nothing that
      // installs or fetches packages may join `dependsOn`: this job holds
      // `id-token: write`.
      release: {
        command: [
          "vp pm publish -r --access public --no-git-checks -- --ignore-scripts",
          "changeset git-tag",
        ],
        dependsOn: ["check:dist"],
        cache: false,
      },
      "release:tag": {
        command: "changeset git-tag",
        cache: false,
      },
      // What `release` would publish, without publishing or tagging.
      "release:dry-run": {
        command: "vp pm publish -r --access public --dry-run --no-git-checks -- --ignore-scripts",
        dependsOn: ["check:dist"],
        cache: false,
      },
      // One Istanbul map over every suite, which `fallow audit` reads for its
      // CRAP scores (`health.coverage` in .fallowrc.json).
      "test:coverage": {
        command: "vp test run --coverage",
        cache: false,
      },
      fallow: { command: "vp exec fallow --summary", cache: false },
      // The pre-commit gate (.vite-hooks/pre-commit): fails only on findings
      // the change introduces.
      "fallow:audit": {
        command: "vp exec fallow audit --base origin/trunk --quiet",
        dependsOn: ["test:coverage"],
        cache: false,
      },
      // alchemy.run.ts, the repository's GitHub settings. Owner-run: it needs
      // an admin GitHub token and the state store's Cloudflare credentials.
      "github:plan": { command: "alchemy plan alchemy.run.ts --stage github", cache: false },
      "github:deploy": { command: "alchemy deploy alchemy.run.ts --stage github", cache: false },
      // Changesets' version step (release.yml): Changesets' own formatter
      // detection picks Vite+'s editor-only `oxfmt` shim, hence `format: false`
      // in .changeset/config.json and `vp fmt` here.
      version: {
        command: ["changeset version", "vp fmt", "pnpm install --lockfile-only"],
        cache: false,
      },
    },
  },
  test: {
    // One entry per package: each package's own vite.config.ts is a vitest
    // project, so the root run and the root coverage map cover them all.
    projects: ["packages/*/vite.config.ts"],
    coverage: {
      provider: "istanbul",
      reporter: ["text-summary", "json-summary", "json"],
      reportsDirectory: "./coverage",
      include: ["packages/*/src/**/*.ts"],
      exclude: ["**/*.d.ts", "packages/effect-ext/src/evals/cli/main.ts"],
      // Per package; a weaker check than `vp run -r test:coverage`, since
      // here one package's tests also cover another's files.
      thresholds: Record.map(coverageFloors, (floor) => ({ ...resolveCoverageThresholds(floor) })),
    },
  },
});
