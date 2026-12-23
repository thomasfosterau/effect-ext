/**
 * In-memory doubles for every service in this package and for the
 * `@effect/platform-browser` `Clipboard`, `Geolocation` and `Permissions`
 * services, runnable under Node with no DOM.
 *
 * Each module has the same shape: `make` builds the double — the real
 * adapter over an in-memory platform object, so a test exercises the code
 * that runs in the browser — together with its `Control` service, which
 * drives the platform (go offline, hide the page, steal a lock) through the
 * events the browser would fire, and reads back what the code under test
 * asked of it (beacons, shares, posted messages). `layer` provides both.
 * The top-level `layer` provides every double at once, and `observe`
 * subscribes to a change stream before a test drives the change.
 *
 * - `TestLocks` — a lock manager following the Web Locks request algorithm;
 *   share one between layers to model several tabs.
 * - `TestDomObservers` — intersection, resize and mutation observers.
 * - `TestNavigation` — a session history behind the Navigation API or the
 *   `history` fallback, with a `Control` that follows links and presses
 *   back and forward.
 * - `TestPerformance` — a performance timeline on a manual clock, for
 *   `Performance` (from `effect-platform-worker-shared`) and `WebVitals`.
 * - `TestCookieStore` — a cookie jar behind the Cookie Store API or
 *   `document.cookie`, for `CookieStore` (from `effect-platform-worker-shared`),
 *   with a `Control` that sets cookies from the server and expires them.
 * - `TestEventSource` — a server-sent events server, for `EventSource`
 *   (from `effect-platform-worker-shared`), with a `Control` that sends
 *   events, drops connections and refuses them.
 * - `TestFilePicker` — pickers over an in-memory disk, with a `Control`
 *   that seeds the disk and chooses what the user picks.
 * - `TestFileDrop` — a drop target, with a `Control` that drops files and
 *   directories from an in-memory disk onto it.
 * - `TestFrames` — animation frames and idle callbacks on a manual clock,
 *   with a `Control` that runs each frame and idle period.
 * - `TestInstalledApp` — an installable app, with a `Control` that offers
 *   the install prompt, answers it and launches the app with files.
 * - `TestSerial` — serial ports, for `Serial` (from
 *   `effect-platform-worker-shared`), with a `Control` that plugs them in
 *   and out and answers the picker; each port sends bytes and records writes.
 * - `TestHid` — HID devices, for `Hid` (from `effect-platform-worker-shared`),
 *   with a `Control` that plugs them in and out and answers the picker; each
 *   device fires input reports and records the reports sent to it.
 * - `TestUsb` — USB devices, for `Usb` (from `effect-platform-worker-shared`),
 *   with a `Control` that plugs them in and out and answers the picker; each
 *   device sends data on its IN endpoints, stalls them and records writes.
 * - `TestBluetooth` — Bluetooth devices with a GATT tree, with a `Control`
 *   that answers the picker, drops links, pushes notifications and flips
 *   the adapter's availability; each characteristic records writes.
 * - `TestAppBadge` — an app badge, for `AppBadge` (from
 *   `effect-platform-worker-shared`), with a `Control` that reads it back.
 * - `TestMediaDevices` — cameras, microphones and a recorder, with a
 *   `Control` that plugs devices in, fails captures, ends tracks and feeds
 *   the recorder.
 * - `TestCredentials` — an in-memory passkey authenticator, with a
 *   `Control` that fails ceremonies and picks a passkey from autofill.
 * - `TestSpeechSynthesis` and `TestSpeechRecognition` — a synthesiser that
 *   speaks at once (or holds until told) and a recogniser that hears what a
 *   `Control` says.
 * - `TestAudioOutput` — speakers that play each clip at once (or hold it),
 *   with a `Control` that refuses or fails playback and reads what played.
 * - `TestWebAudio` — audio contexts that make no sound, with a `Control` that
 *   refuses to start them, drives their state and sets what an analyser reads.
 * - `TestMediaSession` — media controls a `Control` presses.
 * - `TestPictureInPicture` — videos and windows a `Control` closes as the user
 *   would.
 * - `TestMediaCapabilities` — scripted answers, for `MediaCapabilities` (from
 *   `effect-platform-worker-shared`).

 * - `TestGamepads` — pads a `Control` plugs in, presses and moves.
 * - `TestPointerLock` — a pointer a `Control` moves, refuses and takes back as
 *   the user's Esc does.
 * - `TestKeyboard` — a keyboard layout, and the keys taken from the system.
 * - `TestMotion` — a phone a `Control` tilts and shakes, asking permission
 *   first if told to.
 * - `TestSensors` — readings a `Control` gives, for `Sensors` (from
 *   `effect-platform-worker-shared`).


 * - `TestReporting` — reports a `Control` raises, for `Reporting` (from
 *   `effect-platform-worker-shared`).
 * - `TestComputePressure` — a machine a `Control` puts under load, for
 *   `ComputePressure` (from `effect-platform-worker-shared`).
 * - `TestTrustedTypes` — a page that allows the policies it is told to.
 * - `TestPageLifecycle` — a page a `Control` hides, freezes and restores
 *   from the back/forward cache.
 * - `TestStorageEvents` — another tab, whose writes to storage a `Control`
 *   makes.
 * - `TestNavigator`, `TestPageVisibility`, `TestMediaQuery`, `TestWakeLock`,
 *   `TestBroadcast`, `TestIdleDetection`, `TestBattery`, `TestFullscreen`,
 *   `TestScreenOrientation`, `TestNotifications` — this package's services.
 * The DOM modules (`Document`, `HtmlDocument`, `Element`, `HtmlElement`,
 * `CustomElements`) have no double: their live layers run over any DOM, so
 * test them under a DOM environment such as happy-dom or jsdom.
 *
 * - `TestPermissions`, `TestClipboard`, `TestGeolocation` — the
 *   `@effect/platform-browser` services.
 *
 * @since 0.1.0
 */
export { layer } from "./testing/layer.ts";
export { observe } from "./testing/stream.ts";
export * as TestAppBadge from "./testing/app-badge.ts";
export * as TestAudioOutput from "./testing/audio-output.ts";
export * as TestBattery from "./testing/battery.ts";
export * as TestBluetooth from "./testing/bluetooth.ts";
export * as TestBroadcast from "./testing/broadcast.ts";
export * as TestCanvas from "@thomasfosterau/effect-platform-worker-shared/CanvasTesting";
export * as TestClipboard from "./testing/clipboard.ts";
export * as TestContactPicker from "./testing/contact-picker.ts";
export * as TestCookieStore from "./testing/cookie-store.ts";
export * as TestCredentials from "./testing/credentials.ts";
export * as TestDomObservers from "./testing/dom-observers.ts";
export * as TestEventSource from "./testing/event-source.ts";
export * as TestEyeDropper from "./testing/eye-dropper.ts";
export * as TestFileDrop from "./testing/file-drop.ts";
export * as TestFilePicker from "./testing/file-picker.ts";
export * as TestFrames from "./testing/frames.ts";
export * as TestHid from "./testing/hid.ts";
export * as TestInstalledApp from "./testing/installed-app.ts";
export * as TestFullscreen from "./testing/fullscreen.ts";
export * as TestGeolocation from "./testing/geolocation.ts";
export * as TestIdleDetection from "./testing/idle-detection.ts";
export * as TestLocalFonts from "./testing/local-fonts.ts";
export * as TestLocks from "./testing/locks.ts";
export * as TestMediaDevices from "./testing/media-devices.ts";
export * as TestMediaQuery from "./testing/media-query.ts";
export * as TestNavigation from "./testing/navigation.ts";
export * as TestNavigator from "./testing/navigator.ts";
export * as TestNfc from "./testing/nfc.ts";
export * as TestNotifications from "./testing/notifications.ts";
export * as TestPayments from "./testing/payments.ts";
export * as TestPerformance from "./testing/performance.ts";
export * as TestPageLifecycle from "./testing/page-lifecycle.ts";
export * as TestPageVisibility from "./testing/page-visibility.ts";
export * as TestPermissions from "./testing/permissions.ts";
export * as TestRtc from "./testing/rtc.ts";
export * as TestScreenOrientation from "./testing/screen-orientation.ts";
export * as TestScreens from "./testing/screens.ts";
export * as TestSerial from "./testing/serial.ts";
export * as TestSpeechRecognition from "./testing/speech-recognition.ts";
export * as TestSpeechSynthesis from "./testing/speech-synthesis.ts";
export * as TestStorageEvents from "./testing/storage-events.ts";
export * as TestUsb from "./testing/usb.ts";
export * as TestWakeLock from "./testing/wake-lock.ts";
export * as TestMediaCapabilities from "./testing/media-capabilities.ts";
export * as TestMediaSession from "./testing/media-session.ts";
export * as TestPictureInPicture from "./testing/picture-in-picture.ts";
export * as TestWebAudio from "./testing/web-audio.ts";

export * as TestGamepads from "./testing/gamepads.ts";
export * as TestKeyboard from "./testing/keyboard.ts";
export * as TestMotion from "./testing/motion.ts";
export * as TestPointerLock from "./testing/pointer-lock.ts";
export * as TestSensors from "./testing/sensors.ts";

export * as TestComputePressure from "./testing/compute-pressure.ts";
export * as TestReporting from "./testing/reporting.ts";
export * as TestTrustedTypes from "./testing/trusted-types.ts";

export * as TestWebTransport from "./testing/web-transport.ts";

export * as TestWindows from "./testing/windows.ts";
