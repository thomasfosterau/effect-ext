import { TestCookieStore } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { cookieStoreContract } from "./contract/CookieStore.contract.ts";

cookieStoreContract("double, Cookie Store API", TestCookieStore.layer({ api: "cookieStore" }));
cookieStoreContract("double, document.cookie", TestCookieStore.layer({ api: "document" }));
