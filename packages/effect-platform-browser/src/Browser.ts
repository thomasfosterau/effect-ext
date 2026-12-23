/**
 * Every live service in this package in one layer, together with the
 * `@effect/platform-browser` services they sit beside.
 *
 * @since 0.1.0
 */
import * as Clipboard from "@effect/platform-browser/Clipboard";
import * as Geolocation from "@effect/platform-browser/Geolocation";
import * as Permissions from "@effect/platform-browser/Permissions";
import * as Layer from "effect/Layer";
import * as AudioOutput from "./AudioOutput.ts";
import * as Battery from "./Battery.ts";
import * as Bluetooth from "./Bluetooth.ts";
import * as Broadcast from "./Broadcast.ts";
import * as ContactPicker from "./ContactPicker.ts";
import * as Credentials from "./Credentials.ts";
import * as CustomElements from "./CustomElements.ts";
import * as Document from "./Document.ts";
import * as EyeDropper from "./EyeDropper.ts";
import * as HtmlDocument from "./HtmlDocument.ts";
import * as DomObservers from "./DomObservers.ts";
import * as FilePicker from "./FilePicker.ts";
import * as Frames from "./Frames.ts";
import * as InstalledApp from "./InstalledApp.ts";
import * as Fullscreen from "./Fullscreen.ts";
import * as Gamepads from "./Gamepads.ts";
import * as IdleDetection from "./IdleDetection.ts";
import * as Keyboard from "./Keyboard.ts";

import * as LocalFonts from "./LocalFonts.ts";
import * as Locks from "./Locks.ts";
import * as MediaDevices from "./MediaDevices.ts";
import * as MediaQuery from "./MediaQuery.ts";
import * as MediaSession from "./MediaSession.ts";

import * as Motion from "./Motion.ts";
import * as Navigation from "./Navigation.ts";
import * as Navigator from "./Navigator.ts";
import * as Nfc from "./Nfc.ts";
import * as Notifications from "./Notifications.ts";
import * as PageLifecycle from "./PageLifecycle.ts";
import * as PageVisibility from "./PageVisibility.ts";
import * as Payments from "./Payments.ts";
import * as PictureInPicture from "./PictureInPicture.ts";

import * as PointerLock from "./PointerLock.ts";

import * as Rtc from "./Rtc.ts";
import * as ScreenOrientation from "./ScreenOrientation.ts";
import * as Screens from "./Screens.ts";
import * as SpeechRecognition from "./SpeechRecognition.ts";
import * as SpeechSynthesis from "./SpeechSynthesis.ts";
import * as ViewTransitions from "./ViewTransitions.ts";
import * as TrustedTypes from "./TrustedTypes.ts";
import * as WakeLock from "./WakeLock.ts";
import * as WebAudio from "./WebAudio.ts";

import * as Windows from "./Windows.ts";

/**
 * Every live service this package defines (`AudioOutput`, `Battery`, `Bluetooth`, `Broadcast`,
 * `ContactPicker`, `Credentials`, `CustomElements`, `Document` and `HtmlDocument`, `DomObservers`, `EyeDropper`, `FilePicker`, `Frames`, `Fullscreen`, `Gamepads`, `IdleDetection`, `InstalledApp`, `Keyboard`, `LocalFonts`, `Locks`, `MediaDevices`, `MediaQuery`, `Motion`, `MediaSession`, `Navigation`, `Navigator`, `Nfc`,
 * `Notifications`, `PageLifecycle`, `PageVisibility`, `Payments`, `PictureInPicture`, `PointerLock`, `ScreenOrientation`, `Screens`, `SpeechRecognition`, `SpeechSynthesis`, `ViewTransitions`, `TrustedTypes`, `WakeLock`, `WebAudio`, `Windows`) and the
 * `@effect/platform-browser` `Clipboard`, `Geolocation` and `Permissions`
 * services, over the ambient globals. Each degrades where its API is
 * missing, so the layer builds in any context — but provide only the
 * services a program uses where bundle size matters: this layer keeps
 * every adapter in the bundle.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { Browser, Locks, Navigator } from "@thomasfosterau/effect-platform-browser"
 *
 * const program = Effect.gen(function* () {
 *   const locks = yield* Locks.Locks
 *   const online = yield* Navigator.onLine
 *   return { locks: locks.supported, online }
 * })
 * Effect.runPromise(Effect.provide(program, Browser.layer)).then(console.log)
 * ```
 *
 * @since 0.1.0
 * @category layers
 */
export const layer: Layer.Layer<
  | AudioOutput.AudioOutput
  | Battery.Battery
  | Bluetooth.Bluetooth
  | Broadcast.Broadcast
  | ContactPicker.ContactPicker
  | Credentials.Credentials
  | CustomElements.CustomElements
  | Document.Document
  | EyeDropper.EyeDropper
  | HtmlDocument.HtmlDocument
  | DomObservers.DomObservers
  | FilePicker.FilePicker
  | Frames.Frames
  | InstalledApp.InstalledApp
  | Fullscreen.Fullscreen
  | Gamepads.Gamepads
  | IdleDetection.IdleDetection
  | Keyboard.Keyboard
  | LocalFonts.LocalFonts
  | Locks.Locks
  | MediaDevices.MediaDevices
  | MediaQuery.MediaQuery
  | MediaSession.MediaSession
  | Motion.Motion
  | Navigation.Navigation
  | Navigator.Navigator
  | Nfc.Nfc
  | Notifications.Notifications
  | PageLifecycle.PageLifecycle
  | PageVisibility.PageVisibility
  | Payments.Payments
  | PictureInPicture.PictureInPicture
  | PointerLock.PointerLock
  | Rtc.Rtc
  | ScreenOrientation.ScreenOrientation
  | Screens.Screens
  | SpeechRecognition.SpeechRecognition
  | SpeechSynthesis.SpeechSynthesis
  | ViewTransitions.ViewTransitions
  | TrustedTypes.TrustedTypes
  | WakeLock.WakeLock
  | WebAudio.WebAudio
  | Windows.Windows
  | Clipboard.Clipboard
  | Geolocation.Geolocation
  | Permissions.Permissions
> = Layer.mergeAll(
  AudioOutput.layer,
  Battery.layer,
  Bluetooth.layer,
  Broadcast.layer,
  ContactPicker.layer,
  Credentials.layer,
  CustomElements.layer,
  EyeDropper.layer,
  HtmlDocument.layer,
  DomObservers.layer,
  FilePicker.layer,
  Frames.layer,
  InstalledApp.layer,
  Fullscreen.layer,
  Gamepads.layer,
  IdleDetection.layer,
  Keyboard.layer,

  LocalFonts.layer,
  Locks.layer,
  MediaDevices.layer,
  MediaQuery.layer,
  MediaSession.layer,

  Motion.layer,
  Navigation.layer,
  Navigator.layer,
  Nfc.layer,
  Notifications.layer,
  PageLifecycle.layer,
  PageVisibility.layer,
  Payments.layer,
  PictureInPicture.layer,

  PointerLock.layer,

  Rtc.layer,
  ScreenOrientation.layer,
  Screens.layer,
  SpeechRecognition.layer,
  SpeechSynthesis.layer,
  ViewTransitions.layer,
  TrustedTypes.layer,
  WakeLock.layer,
  WebAudio.layer,

  Windows.layer,
  Clipboard.layer,
  Geolocation.layer,
  Permissions.layer,
);
