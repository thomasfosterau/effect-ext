import { layer } from "@thomasfosterau/effect-platform-worker-shared/BrowserFileSystem";
import { browserFileSystemContract } from "../contract/BrowserFileSystem.contract.ts";

/**
 * Whether this context has an origin private file system. Playwright's
 * WebKit runs each test in an ephemeral context, where
 * `navigator.storage.getDirectory()` rejects with `UnknownError` (which the
 * layer reports as `Unknown`), so there the contract is skipped.
 */
const hasOpfs = await navigator.storage.getDirectory().then(
  () => true,
  () => false,
);

browserFileSystemContract("origin private file system", layer, hasOpfs);
