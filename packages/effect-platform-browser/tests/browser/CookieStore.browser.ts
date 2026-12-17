import { CookieStore } from "@thomasfosterau/effect-platform-worker-shared";
import * as Layer from "effect/Layer";
import { cookieStoreContract } from "../contract/CookieStore.contract.ts";

/**
 * Whether this browser's `cookieStore` keeps what it is given. Playwright's
 * WebKit on Linux accepts a write over `http://localhost` and drops it (the
 * API marks the cookie `Secure`, which WebKit refuses over plain HTTP), so
 * there the ambient case is skipped and `document.cookie` alone runs.
 */
const keepsCookies = async (): Promise<boolean> => {
  if (!("cookieStore" in globalThis)) return false;
  await cookieStore.set("contract_probe", "1");
  const kept = (await cookieStore.get("contract_probe")) !== null;
  await cookieStore.delete("contract_probe");
  return kept;
};

const documentOnly = Layer.succeed(CookieStore.CookieStore, CookieStore.make({ document }));

cookieStoreContract("browser, ambient", Layer.empty, await keepsCookies());
cookieStoreContract("browser, document.cookie", documentOnly);
