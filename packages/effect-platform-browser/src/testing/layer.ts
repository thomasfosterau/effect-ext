/**
 * Every `BrowserTesting` double in one layer.
 *
 * @since 0.1.0
 */
import * as Layer from "effect/Layer";
import * as TestAppBadge from "./app-badge.ts";
import * as TestAudioOutput from "./audio-output.ts";
import * as TestBattery from "./battery.ts";
import * as TestBluetooth from "./bluetooth.ts";
import * as TestBroadcast from "./broadcast.ts";
import * as TestClipboard from "./clipboard.ts";
import * as TestContactPicker from "./contact-picker.ts";
import * as TestCookieStore from "./cookie-store.ts";
import * as TestCredentials from "./credentials.ts";
import * as TestDomObservers from "./dom-observers.ts";
import * as TestEventSource from "./event-source.ts";
import * as TestEyeDropper from "./eye-dropper.ts";
import * as TestFilePicker from "./file-picker.ts";
import * as TestFrames from "./frames.ts";
import * as TestHid from "./hid.ts";
import * as TestInstalledApp from "./installed-app.ts";
import * as TestFullscreen from "./fullscreen.ts";
import * as TestGeolocation from "./geolocation.ts";
import * as TestIdleDetection from "./idle-detection.ts";
import * as TestGamepads from "./gamepads.ts";
import * as TestKeyboard from "./keyboard.ts";
import * as TestMotion from "./motion.ts";
import * as TestPointerLock from "./pointer-lock.ts";
import * as TestSensors from "./sensors.ts";

import * as TestLocalFonts from "./local-fonts.ts";
import * as TestLocks from "./locks.ts";
import * as TestMediaDevices from "./media-devices.ts";
import * as TestMediaCapabilities from "./media-capabilities.ts";
import * as TestMediaSession from "./media-session.ts";
import * as TestPayments from "./payments.ts";
import * as TestNfc from "./nfc.ts";
import * as TestPictureInPicture from "./picture-in-picture.ts";
import * as TestScreens from "./screens.ts";
import * as TestWebAudio from "./web-audio.ts";
import * as TestMediaQuery from "./media-query.ts";
import * as TestNavigation from "./navigation.ts";
import * as TestNavigator from "./navigator.ts";
import * as TestNotifications from "./notifications.ts";
import * as TestPerformance from "./performance.ts";
import * as TestPageLifecycle from "./page-lifecycle.ts";
import * as TestPageVisibility from "./page-visibility.ts";
import * as TestPermissions from "./permissions.ts";
import * as TestRtc from "./rtc.ts";
import * as TestScreenOrientation from "./screen-orientation.ts";
import * as TestSerial from "./serial.ts";
import * as TestSpeechRecognition from "./speech-recognition.ts";
import * as TestSpeechSynthesis from "./speech-synthesis.ts";
import * as TestStorageEvents from "./storage-events.ts";
import * as TestReporting from "./reporting.ts";
import * as TestComputePressure from "./compute-pressure.ts";
import * as TestTrustedTypes from "./trusted-types.ts";
import * as TestUsb from "./usb.ts";
import * as TestWakeLock from "./wake-lock.ts";
import * as TestWebTransport from "./web-transport.ts";
import * as TestWindows from "./windows.ts";

/**
 * Every service `layer` from `@thomasfosterau/effect-platform-browser` provides,
 * each over a fresh in-memory double in its default state, together with
 * every double's `Control`. The test counterpart of that layer: provide it
 * once, then reach for a `Control` (`TestNavigator.Control`, …) to drive
 * the platform.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Navigator } from "@thomasfosterau/effect-platform-browser"
 * import { TestNavigator, layer } from "@thomasfosterau/effect-platform-browser/BrowserTesting"
 *
 * const program = Effect.gen(function* () {
 *   const control = yield* TestNavigator.Control
 *   yield* control.setOnLine(false)
 *   return yield* Navigator.onLine
 * })
 * Effect.runPromise(Effect.provide(program, layer)).then(console.log) // false
 * ```
 *
 * @since 0.1.0
 * @category layers
 */
export const layer = Layer.mergeAll(
  TestAppBadge.layer(),
  TestAudioOutput.layer(),
  TestBattery.layer(),
  TestBluetooth.layer(),
  TestBroadcast.layer,
  TestClipboard.layer(),
  TestContactPicker.layer(),
  TestCookieStore.layer(),
  TestCredentials.layer(),
  TestDomObservers.layer(),
  TestEventSource.layer(),
  TestEyeDropper.layer(),
  TestFilePicker.layer(),
  TestFrames.layer(),
  TestHid.layer(),
  TestInstalledApp.layer(),
  TestFullscreen.layer(),
  TestGeolocation.layer(),
  TestIdleDetection.layer(),
  TestGamepads.layer(),
  TestKeyboard.layer(),
  TestMotion.layer(),
  TestPointerLock.layer(),
  TestSensors.layer(),

  TestLocalFonts.layer(),
  TestLocks.layer(),
  TestMediaDevices.layer(),
  TestMediaCapabilities.layer(),
  TestMediaQuery.layer(),
  TestMediaSession.layer(),
  TestPayments.layer(),
  TestNfc.layer(),
  TestPictureInPicture.layer(),
  TestNavigation.layer(),
  TestNavigator.layer(),
  TestNotifications.layer(),
  TestPageLifecycle.layer(),
  TestPageVisibility.layer(),
  TestPerformance.layer(),
  TestPermissions.layer(),
  TestRtc.layer(),
  TestScreenOrientation.layer(),
  TestScreens.layer(),
  TestSerial.layer(),
  TestSpeechRecognition.layer(),
  TestSpeechSynthesis.layer(),
  TestStorageEvents.layer,
  TestReporting.layer(),
  TestComputePressure.layer(),
  TestTrustedTypes.layer(),
  TestUsb.layer(),
  TestWakeLock.layer(),
  TestWebAudio.layer(),

  TestWebTransport.layer(),

  TestWindows.layer(),
);
