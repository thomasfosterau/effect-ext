/** With no `navigator` at all (a server render), the live layers still build, and degrade. */
import { describe, expect, it } from "@effect/vitest";
import { installGlobals } from "../../effect-platform-worker-shared/tests/globals.ts";
import * as Effect from "effect/Effect";
import {
  AudioOutput,
  Bluetooth,
  Browser,
  ContactPicker,
  Credentials,
  EyeDropper,
  FilePicker,
  Frames,
  InstalledApp,
  LocalFonts,
  Locks,
  MediaDevices,
  Navigation,
  Navigator,
  Screens,
  Rtc,
  Nfc,
  SpeechRecognition,
  SpeechSynthesis,
  TrustedTypes,
  WakeLock,
  WebAudio,
  MediaSession,
  Payments,
  PictureInPicture,
  Gamepads,
  Keyboard,
  Motion,
  PointerLock,
} from "@thomasfosterau/effect-platform-browser";

installGlobals({ navigator: undefined });

describe("Browser.layer without a navigator", () => {
  it.effect("reports the navigator's services unsupported", () =>
    Effect.gen(function* () {
      const info = yield* Navigator.info;
      expect({
        userAgent: info.userAgent,
        languages: info.languages,
        locks: (yield* Locks.Locks).supported,
        wakeLock: (yield* WakeLock.WakeLock).supported,
        filePicker: (yield* FilePicker.FilePicker).supported,
        frames: (yield* Frames.Frames).supported,
        media: (yield* MediaDevices.MediaDevices).supported,
        history: (yield* Navigation.Navigation).supported.history,
        speech: (yield* SpeechSynthesis.SpeechSynthesis).supported,
        credentials: (yield* Credentials.Credentials).supported,
        recognition: (yield* SpeechRecognition.SpeechRecognition).supported,
        installedApp: (yield* InstalledApp.InstalledApp).supported,
        bluetooth: (yield* Bluetooth.Bluetooth).supported,
        webAudio: (yield* WebAudio.WebAudio).supported,
        mediaSession: (yield* MediaSession.MediaSession).supported,
        pictureInPicture: (yield* PictureInPicture.PictureInPicture).supported,

        gamepads: (yield* Gamepads.Gamepads).supported,
        keyboard: (yield* Keyboard.Keyboard).supported,
        motion: (yield* Motion.Motion).supported,
        pointerLock: (yield* PointerLock.PointerLock).supported,

        trustedTypes: (yield* TrustedTypes.TrustedTypes).supported,
        audio: (yield* AudioOutput.AudioOutput).supported,
        payments: (yield* Payments.Payments).supported,
        eyeDropper: (yield* EyeDropper.EyeDropper).supported,
        screens: (yield* Screens.Screens).supported,
        localFonts: (yield* LocalFonts.LocalFonts).supported,
        rtc: (yield* Rtc.Rtc).supported,
        nfc: (yield* Nfc.Nfc).supported,
        contacts: (yield* ContactPicker.ContactPicker).supported,
      }).toStrictEqual({
        userAgent: "",
        languages: [],
        locks: false,
        wakeLock: false,
        filePicker: false,
        frames: { animation: false, idle: false },
        media: { userMedia: false, displayMedia: false, recorder: false },
        history: false,
        speech: false,
        credentials: false,
        recognition: false,
        installedApp: { installPrompt: false, launchQueue: false, relatedApps: false },
        bluetooth: { bluetooth: false, devices: false },
        webAudio: false,
        mediaSession: false,
        pictureInPicture: { video: false, document: false },

        gamepads: false,
        keyboard: false,
        motion: { orientation: false, absolute: false, motion: false },
        pointerLock: false,

        trustedTypes: false,
        audio: false,
        payments: false,
        eyeDropper: false,
        screens: false,
        localFonts: false,
        rtc: false,
        nfc: false,
        contacts: false,
      });
    }).pipe(Effect.provide(Browser.layer)),
  );
});
