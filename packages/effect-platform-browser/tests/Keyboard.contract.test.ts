/** The keyboard contract, held by the double. */
import { TestKeyboard } from "@thomasfosterau/effect-platform-browser/BrowserTesting";
import { keyboardContract } from "./contract/Keyboard.contract.ts";

keyboardContract("double", TestKeyboard.layer());
