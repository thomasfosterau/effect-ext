/**
 * The only place this package's services read ambient globals. Every live
 * `layer` reads through here, inside its build (never at import), so the
 * modules stay importable — and their layers buildable — in a server render,
 * a worker or a test runner, where a global may be missing.
 *
 * The DOM lib types these globals as always present; at runtime they are
 * not (reading a missing one off `globalThis` is `undefined`, never a
 * throw), so each read is an `Option`, `None` where the global is missing.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import type { AudioElementLike, AudioOutputLike } from "../AudioOutput.ts";
import type { BatteryManagerLike } from "../Battery.ts";
import type { BluetoothLike } from "../Bluetooth.ts";
import type { ContactsManagerLike } from "../ContactPicker.ts";
import type {
  CredentialLike,
  IdentityCredentialStaticsLike,
  PasswordData,
  WebAuthnLike,
} from "../Credentials.ts";
import type { EyeDropperLike } from "../EyeDropper.ts";
import type { FilePickerLike } from "../FilePicker.ts";
import type { AnimationFramesLike, IdleCallbacksLike } from "../Frames.ts";
import type { QueryLocalFontsLike } from "../LocalFonts.ts";
import type {
  MediaDevicesLike,
  MediaRecorderFactoryLike,
  MediaStreamLike,
} from "../MediaDevices.ts";
import type { MediaSessionEnvironment, MediaSessionLike } from "../MediaSession.ts";
import type { GamepadsEnvironment } from "../Gamepads.ts";
import type { KeyboardLike } from "../Keyboard.ts";
import type { MotionEnvironment } from "../Motion.ts";
import type { IdleDetectorLike } from "../IdleDetection.ts";
import type { InstallEventLike, LaunchQueueLike, RelatedAppLike } from "../InstalledApp.ts";
import type { NavigationLike } from "../Navigation.ts";
import type { NdefReaderConstructorLike } from "../Nfc.ts";
import type { PageLifecycleEnvironment } from "../PageLifecycle.ts";
import type {
  DocumentPictureInPictureLike,
  PictureInPictureEnvironment,
} from "../PictureInPicture.ts";
import type { MakePaymentRequest } from "../Payments.ts";
import type { ScreenDetailsLike, ScreensEnvironment } from "../Screens.ts";

import type { PeerConnectionConstructorLike } from "../Rtc.ts";
import type { RecognitionLike, SpeechRecognitionFactoryLike } from "../SpeechRecognition.ts";
import type { SpeechSynthesisLike, UtteranceLike } from "../SpeechSynthesis.ts";
import type { StorageEventsEnvironment } from "../StorageEvents.ts";
import type { HighlightsLike } from "../TextSelection.ts";
import type { WebAudioEnvironment } from "../WebAudio.ts";

import type { ViewTransitionsEnvironment } from "../ViewTransitions.ts";

import type { TrustedTypesLike } from "../TrustedTypes.ts";

import type { WindowsEnvironment } from "../Windows.ts";

/** `globalThis.navigator`, where the context has one. */
export const ambientNavigator = (): Option.Option<Navigator> =>
  Option.fromUndefinedOr(globalThis.navigator);

/** `globalThis.document`, where the context has one (a window, not a worker). */
export const ambientDocument = (): Option.Option<Document> =>
  Option.fromUndefinedOr(globalThis.document);

/** `globalThis.matchMedia`, bound to `globalThis`, where the context has one. */
export const ambientMatchMedia = (): Option.Option<(query: string) => MediaQueryList> =>
  Option.map(
    Option.fromUndefinedOr<typeof globalThis.matchMedia>(globalThis.matchMedia),
    (matchMedia) => (query: string) => matchMedia.call(globalThis, query),
  );

/** `globalThis.BroadcastChannel`, where the context has one. */
export const ambientBroadcastChannel = (): Option.Option<typeof globalThis.BroadcastChannel> =>
  Option.fromUndefinedOr(globalThis.BroadcastChannel);

/**
 * `globalThis` as the event target `online` / `offline` / `languagechange`
 * fire on (the window, or a worker's global scope); `None` where it is
 * not one.
 */
export const ambientEventTarget = (): Option.Option<EventTarget> =>
  Predicate.isFunction(globalThis.addEventListener) ? Option.some(globalThis) : Option.none();

/** `globalThis.IdleDetector`, where the agent has one (Chromium, in a window or a dedicated worker). */
export const ambientIdleDetector = (): Option.Option<IdleDetectorLike> => {
  // The DOM lib has no `IdleDetector`; the `navigator` member only stops the
  // annotation reading as a weak type (one with no member in common).
  const scope: { readonly IdleDetector?: IdleDetectorLike } & Pick<typeof globalThis, "navigator"> =
    globalThis;
  return Option.fromUndefinedOr(scope.IdleDetector);
};

/** `navigator.getBattery`, bound to `navigator`, where the agent has it (Chromium). */
export const ambientGetBattery = (): Option.Option<() => Promise<BatteryManagerLike>> =>
  Option.flatMap(ambientNavigator(), (navigator) => {
    // The DOM lib has no `getBattery`; `userAgent` as for `ambientIdleDetector`.
    const withBattery: { getBattery?: () => Promise<BatteryManagerLike> } & Pick<
      Navigator,
      "userAgent"
    > = navigator;
    const getBattery = withBattery.getBattery;
    return Option.map(Option.fromUndefinedOr(getBattery), (fn) => () => fn.call(navigator));
  });

/** `globalThis.screen.orientation`, where the context has one (a window, in an agent that ships it). */
export const ambientScreenOrientation = (): Option.Option<ScreenOrientation> =>
  Option.flatMap(Option.fromUndefinedOr(globalThis.screen), (screen) =>
    Option.fromUndefinedOr(screen.orientation),
  );

/** `globalThis.Notification`, where the context has one (a window, or a dedicated worker). */
export const ambientNotification = (): Option.Option<typeof globalThis.Notification> =>
  Option.fromUndefinedOr(globalThis.Notification);

/** `globalThis.IntersectionObserver`, where the context has one (a window). */
export const ambientIntersectionObserver = (): Option.Option<
  typeof globalThis.IntersectionObserver
> => Option.fromUndefinedOr(globalThis.IntersectionObserver);

/** `globalThis.ResizeObserver`, where the context has one (a window). */
export const ambientResizeObserver = (): Option.Option<typeof globalThis.ResizeObserver> =>
  Option.fromUndefinedOr(globalThis.ResizeObserver);

/** `globalThis.MutationObserver`, where the context has one (a window). */
export const ambientMutationObserver = (): Option.Option<typeof globalThis.MutationObserver> =>
  Option.fromUndefinedOr(globalThis.MutationObserver);

/** `globalThis.navigation`, the Navigation API, where the agent has it (a window). */
export const ambientNavigation = (): Option.Option<NavigationLike> =>
  Option.fromUndefinedOr<NavigationLike>(globalThis.navigation);

/** `globalThis.history`, where the context has one (a window). */
export const ambientHistory = (): Option.Option<History> =>
  Option.fromUndefinedOr(globalThis.history);

/** `globalThis.location`, where the context is a window (a worker's has no `assign`). */
export const ambientLocation = (): Option.Option<Location> =>
  Option.filter(Option.fromUndefinedOr(globalThis.location), (location) =>
    Predicate.hasProperty(location, "assign"),
  );

/**
 * The File System Access pickers, bound to `globalThis`, where the agent has
 * all three (Chromium, in a window).
 */
export const ambientFilePicker = (): Option.Option<FilePickerLike> => {
  // The DOM lib has no pickers; `navigator` as for `ambientIdleDetector`.
  const scope: Partial<FilePickerLike> & Pick<typeof globalThis, "navigator"> = globalThis;
  return Option.map(
    Option.all([
      Option.fromUndefinedOr(scope.showOpenFilePicker),
      Option.fromUndefinedOr(scope.showSaveFilePicker),
      Option.fromUndefinedOr(scope.showDirectoryPicker),
    ]),
    ([open, save, directory]): FilePickerLike => ({
      showOpenFilePicker: (options) => open.call(globalThis, options),
      showSaveFilePicker: (options) => save.call(globalThis, options),
      showDirectoryPicker: (options) => directory.call(globalThis, options),
    }),
  );
};

/** `navigator.mediaDevices`, where the context has one (a secure window). */
export const ambientMediaDevices = (): Option.Option<MediaDevicesLike> =>
  Option.flatMap(ambientNavigator(), (navigator) =>
    Option.fromUndefinedOr<MediaDevicesLike>(navigator.mediaDevices),
  );

/** `globalThis.MediaRecorder`, as a factory, where the context has one. */
export const ambientMediaRecorder = (): Option.Option<MediaRecorderFactoryLike> =>
  Option.map(
    Option.fromUndefinedOr<typeof globalThis.MediaRecorder>(globalThis.MediaRecorder),
    (Recorder): MediaRecorderFactoryLike => ({
      // SAFETY: the stream came from this agent's own `getUserMedia` /
      // `getDisplayMedia`, so it is the platform's `MediaStream`.
      make: (stream, options) => new Recorder(stream as MediaStream, options),
      isTypeSupported: (mimeType) => Recorder.isTypeSupported(mimeType),
    }),
  );

/**
 * The `Audio` constructor and `URL`'s object-URL functions, where the
 * context has both (a window).
 */
export const ambientAudioOutput = (): Option.Option<AudioOutputLike> =>
  Option.map(
    Option.all([
      Option.fromUndefinedOr<typeof globalThis.Audio>(globalThis.Audio),
      Option.fromUndefinedOr<typeof globalThis.URL>(globalThis.URL),
    ]),
    ([Audio, Url]) => ({
      element: (): AudioElementLike => new Audio(),
      createObjectURL: (blob: Blob) => Url.createObjectURL(blob),
      revokeObjectURL: (url: string) => Url.revokeObjectURL(url),
    }),
  );

/**
 * `globalThis.speechSynthesis` and the utterance constructor, where the
 * context has both (a window).
 */
export const ambientSpeechSynthesis = (): Option.Option<{
  readonly synthesis: SpeechSynthesisLike;
  readonly utterance: (text: string) => UtteranceLike;
}> =>
  Option.map(
    Option.all([
      Option.fromUndefinedOr<SpeechSynthesis>(globalThis.speechSynthesis),
      Option.fromUndefinedOr<typeof globalThis.SpeechSynthesisUtterance>(
        globalThis.SpeechSynthesisUtterance,
      ),
    ]),
    ([synthesis, Utterance]) => ({
      synthesis,
      utterance: (text: string) => new Utterance(text),
    }),
  );

/**
 * `globalThis.SpeechRecognition`, or Chromium's and Safari's prefixed
 * `webkitSpeechRecognition`, as a factory, where the context has one.
 */
export const ambientSpeechRecognition = (): Option.Option<SpeechRecognitionFactoryLike> => {
  // The DOM lib has no `SpeechRecognition`; `navigator` keeps the type from
  // being weak, as for `ambientIdleDetector`.
  const scope: Partial<
    Record<"SpeechRecognition" | "webkitSpeechRecognition", new () => RecognitionLike>
  > &
    Pick<typeof globalThis, "navigator"> = globalThis;
  return Option.map(
    Option.orElse(Option.fromUndefinedOr(scope.SpeechRecognition), () =>
      Option.fromUndefinedOr(scope.webkitSpeechRecognition),
    ),
    (Recognition): SpeechRecognitionFactoryLike =>
      () =>
        new Recognition(),
  );
};

/**
 * WebAuthn: `navigator.credentials` and `PublicKeyCredential`, where the
 * context has both (a secure window), with `PasswordCredential` and
 * `IdentityCredential` where it has them.
 */
export const ambientWebAuthn = (): Option.Option<WebAuthnLike> =>
  Option.map(
    Option.all([
      Option.flatMap(ambientNavigator(), (navigator) =>
        Option.fromUndefinedOr<CredentialsContainer>(navigator.credentials),
      ),
      Option.fromUndefinedOr<typeof globalThis.PublicKeyCredential>(globalThis.PublicKeyCredential),
    ]),
    ([container, statics]): WebAuthnLike => {
      const scope: Partial<Pick<typeof globalThis, "location">> & {
        readonly PasswordCredential?: new (
          data: PasswordData & { readonly origin: string },
        ) => CredentialLike;
        readonly IdentityCredential?: IdentityCredentialStaticsLike;
      } = globalThis;
      const passwordCredential = Option.map(
        Option.all([
          Option.fromUndefinedOr(scope.PasswordCredential),
          Option.fromUndefinedOr(scope.location),
        ]),
        ([PasswordCredential, location]) =>
          (data: PasswordData) =>
            new PasswordCredential({ ...data, origin: location.origin }),
      );
      return {
        container,
        statics,
        passwordCredential: Option.getOrUndefined(passwordCredential),
        identityCredential: scope.IdentityCredential,
      };
    },
  );

/** `requestAnimationFrame` and `cancelAnimationFrame`, called on `globalThis`, where the context has them (a window). */
export const ambientAnimationFrames = (): Option.Option<AnimationFramesLike> => {
  const scope: Partial<Pick<typeof globalThis, "requestAnimationFrame" | "cancelAnimationFrame">> =
    globalThis;
  return Option.map(
    Option.all([
      Option.fromUndefinedOr(scope.requestAnimationFrame),
      Option.fromUndefinedOr(scope.cancelAnimationFrame),
    ]),
    ([request, cancel]): AnimationFramesLike => ({
      requestAnimationFrame: (callback) => request.call(globalThis, callback),
      cancelAnimationFrame: (handle) => cancel.call(globalThis, handle),
    }),
  );
};

/** `requestIdleCallback` and `cancelIdleCallback`, called on `globalThis`, where the context has them (a window, not Safari's). */
export const ambientIdleCallbacks = (): Option.Option<IdleCallbacksLike> => {
  const scope: Partial<Pick<typeof globalThis, "requestIdleCallback" | "cancelIdleCallback">> =
    globalThis;
  return Option.map(
    Option.all([
      Option.fromUndefinedOr(scope.requestIdleCallback),
      Option.fromUndefinedOr(scope.cancelIdleCallback),
    ]),
    ([request, cancel]): IdleCallbacksLike => ({
      requestIdleCallback: (callback, options) =>
        options === undefined
          ? request.call(globalThis, callback)
          : request.call(globalThis, callback, options),
      cancelIdleCallback: (handle) => cancel.call(globalThis, handle),
    }),
  );
};

/** `globalThis` as the target `beforeinstallprompt` and `appinstalled` fire on, where the agent has install prompts (Chromium). */
export const ambientInstallEvents = (): Option.Option<Stream.EventListener<InstallEventLike>> =>
  "onbeforeinstallprompt" in globalThis ? ambientEventTarget() : Option.none();

/** `globalThis.launchQueue`, where the agent has one (Chromium, in an installed app's window). */
export const ambientLaunchQueue = (): Option.Option<LaunchQueueLike> => {
  const scope: { readonly launchQueue?: LaunchQueueLike } & Pick<typeof globalThis, "navigator"> =
    globalThis;
  return Option.fromUndefinedOr(scope.launchQueue);
};

/** `navigator.getInstalledRelatedApps`, bound to `navigator`, where the agent has it (Chromium). */
export const ambientRelatedApps = (): Option.Option<() => Promise<ReadonlyArray<RelatedAppLike>>> =>
  Option.flatMap(ambientNavigator(), (navigator) => {
    const related: {
      readonly getInstalledRelatedApps?: () => Promise<ReadonlyArray<RelatedAppLike>>;
    } & Pick<Navigator, "onLine"> = navigator;
    return Option.map(
      Option.fromUndefinedOr(related.getInstalledRelatedApps),
      (get) => () => get.call(navigator),
    );
  });

/** `navigator.bluetooth`, where the agent has Web Bluetooth (Chromium, in a window). */
export const ambientBluetooth = (): Option.Option<BluetoothLike> =>
  Option.flatMap(ambientNavigator(), (navigator) => {
    // The DOM lib has no Web Bluetooth; `onLine` as for `ambientRelatedApps`.
    const withBluetooth: { readonly bluetooth?: BluetoothLike } & Pick<Navigator, "onLine"> =
      navigator;
    return Option.fromUndefinedOr(withBluetooth.bluetooth);
  });

/**
 * `globalThis.customElements` and the `HTMLElement` constructor a custom
 * element extends, where the context has both (a window).
 */
export const ambientCustomElements = (): Option.Option<{
  readonly registry: CustomElementRegistry;
  readonly HTMLElement: typeof globalThis.HTMLElement;
}> =>
  Option.map(
    Option.all([
      Option.fromUndefinedOr<CustomElementRegistry>(globalThis.customElements),
      Option.fromUndefinedOr<typeof globalThis.HTMLElement>(globalThis.HTMLElement),
    ]),
    ([registry, HTMLElement]) => ({ registry, HTMLElement }),
  );

/**
 * `globalThis.CustomEvent`, where the context has one (every browser scope,
 * and Node 19 on). Read when `DomEvents.dispatch` runs.
 */
export const ambientCustomEvent = (): Option.Option<typeof globalThis.CustomEvent> =>
  Option.fromUndefinedOr<typeof globalThis.CustomEvent>(globalThis.CustomEvent);

/**
 * The CSS Custom Highlight API (`CSS.highlights` and the `Highlight`
 * constructor), where the agent has both.
 */
export const ambientHighlights = (): Option.Option<HighlightsLike> =>
  Option.map(
    Option.all([
      Option.flatMap(Option.fromUndefinedOr<typeof CSS>(globalThis.CSS), (css) =>
        Option.fromUndefinedOr<HighlightRegistry>(css.highlights),
      ),
      Option.fromUndefinedOr<typeof globalThis.Highlight>(globalThis.Highlight),
    ]),
    ([registry, Highlight]) => ({
      set: (name, ranges) => {
        registry.set(name, new Highlight(...ranges));
      },
      delete: (name) => {
        registry.delete(name);
      },
    }),
  );

/** The window and its document, for `pageshow`, `pagehide`, `freeze` and `resume`. */
export const ambientPageLifecycle = (): Option.Option<PageLifecycleEnvironment> =>
  Option.map(ambientDocument(), (document) => ({ window: globalThis, document }));

/** A storage area, `None` where there is none or reading it throws (blocked site data). */
const ambientStorage = Option.liftThrowable(
  (area: "localStorage" | "sessionStorage") => globalThis[area],
);

/** The window and its storage areas, for the `storage` event. */
export const ambientStorageEvents = (): Option.Option<StorageEventsEnvironment> =>
  Option.map(ambientDocument(), () => ({
    window: globalThis,
    ...Record.getSomes({
      local: ambientStorage("localStorage"),
      session: ambientStorage("sessionStorage"),
    }),
  }));

/**
 * The `AudioContext` and `OfflineAudioContext` constructors, where the
 * context has both (a window), with `navigator.userActivation` where the
 * agent has it.
 */
export const ambientWebAudio = (): Option.Option<WebAudioEnvironment> =>
  Option.map(
    Option.all([
      Option.fromUndefinedOr<typeof globalThis.AudioContext>(globalThis.AudioContext),
      Option.fromUndefinedOr<typeof globalThis.OfflineAudioContext>(globalThis.OfflineAudioContext),
    ]),
    ([Realtime, Offline]) => ({
      context: (options) => new Realtime(options),
      offline: (options) => new Offline(options),
      ...Record.getSomes({
        activation: Option.flatMap(ambientNavigator(), (navigator) =>
          Option.fromUndefinedOr<UserActivation>(navigator.userActivation),
        ),
      }),
    }),
  );

/** `navigator.mediaSession` and the `MediaMetadata` constructor, where the context has both (a window). */
export const ambientMediaSession = (): Option.Option<MediaSessionEnvironment<MediaMetadata>> =>
  Option.map(
    Option.all([
      Option.flatMap(ambientNavigator(), (navigator) =>
        // The DOM lib's `MediaSession` names only some of the actions.
        Option.fromUndefinedOr<MediaSessionLike<MediaMetadata>>(navigator.mediaSession),
      ),
      Option.fromUndefinedOr<typeof globalThis.MediaMetadata>(globalThis.MediaMetadata),
    ]),
    ([session, Metadata]) => ({ session, metadata: (init) => new Metadata(init) }),
  );

/** The document, for its videos, and `documentPictureInPicture`, where the agent has it. */
export const ambientPictureInPicture = (): PictureInPictureEnvironment => {
  // The DOM lib has no `documentPictureInPicture`; `navigator` as for `ambientIdleDetector`.
  const scope: {
    readonly documentPictureInPicture?: DocumentPictureInPictureLike;
  } & Pick<typeof globalThis, "navigator"> = globalThis;
  const environment: Types.Mutable<PictureInPictureEnvironment> = {};
  Option.map(ambientDocument(), (document) => {
    environment.video = document;
  });
  Option.map(Option.fromUndefinedOr(scope.documentPictureInPicture), (document) => {
    environment.document = document;
  });
  return environment;
};

/** `context.createMediaStreamSource`, over a stream this package's `MediaDevices` captured. */
export const mediaStreamSource = (
  context: AudioContext,
  stream: MediaStreamLike,
): MediaStreamAudioSourceNode =>
  // SAFETY: the stream came from this agent's own `getUserMedia` or
  // `getDisplayMedia`, so it is the platform's `MediaStream`.
  context.createMediaStreamSource(stream as MediaStream);

/** `navigator.getGamepads`, bound to `navigator`, and the window its events fire on, where the context has both. */
export const ambientGamepads = (): Option.Option<GamepadsEnvironment> =>
  Option.map(
    Option.all([
      Option.flatMap(ambientNavigator(), (navigator) => {
        const gamepads: { readonly getGamepads?: GamepadsEnvironment["getGamepads"] } & Pick<
          Navigator,
          "onLine"
        > = navigator;
        return Option.map(
          Option.fromUndefinedOr(gamepads.getGamepads),
          (get) => () => get.call(navigator),
        );
      }),
      ambientEventTarget(),
    ]),
    ([getGamepads, window]) => ({ getGamepads, window }),
  );

/** `navigator.keyboard`, where the agent has it (Chromium, in a window). */
export const ambientKeyboard = (): Option.Option<KeyboardLike> =>
  Option.flatMap(ambientNavigator(), (navigator) => {
    // The DOM lib has no `keyboard`; `onLine` as for `ambientRelatedApps`.
    const withKeyboard: { readonly keyboard?: KeyboardLike } & Pick<Navigator, "onLine"> =
      navigator;
    return Option.fromUndefinedOr(withKeyboard.keyboard);
  });

/** A device event's constructor, with the permission prompt iOS puts on it. */
interface DeviceEventStatics {
  readonly prototype: Event;
  readonly requestPermission?: () => Promise<string>;
}

/** The window and its orientation and motion events, where the agent has either. */
export const ambientMotion = (): Option.Option<MotionEnvironment> => {
  const orientation = Option.fromUndefinedOr<DeviceEventStatics>(globalThis.DeviceOrientationEvent);
  const motion = Option.fromUndefinedOr<DeviceEventStatics>(globalThis.DeviceMotionEvent);
  const statics = Array.getSomes([orientation, motion]);
  return Option.map(
    Option.filter(ambientEventTarget(), () => Array.isReadonlyArrayNonEmpty(statics)),
    (window) => ({
      window,
      supported: {
        orientation: Option.isSome(orientation),
        absolute: "ondeviceorientationabsolute" in globalThis,
        motion: Option.isSome(motion),
      },
      permissions: Array.getSomes(
        Array.map(statics, (constructor) =>
          Option.map(
            Option.fromUndefinedOr(constructor.requestPermission),
            (ask) => () => ask.call(constructor),
          ),
        ),
      ),
    }),
  );
};

/** `globalThis.ClipboardItem`, where it can say which types it supports. */
export const ambientClipboardItem = (): Option.Option<{ supports(type: string): boolean }> =>
  Option.filter(
    Option.fromUndefinedOr<typeof globalThis.ClipboardItem>(globalThis.ClipboardItem),
    (item) => Predicate.hasProperty(item, "supports"),
  );

/** The document and its window, for view transitions. */
export const ambientViewTransitions = (): Option.Option<ViewTransitionsEnvironment> =>
  Option.map(ambientDocument(), (document) => ({ document, window: globalThis }));

/** `new PaymentRequest(…)`, where the agent has it (Chromium and Safari, in a window). */
export const ambientPaymentRequest = (): Option.Option<MakePaymentRequest> =>
  Option.map(
    Option.fromUndefinedOr<typeof globalThis.PaymentRequest>(globalThis.PaymentRequest),
    (Request) => (methods, details, options) => new Request([...methods], details, options),
  );

/** The window's `trustedTypes`, where the agent has it. */
export const ambientTrustedTypes = (): Option.Option<TrustedTypesLike> => {
  // The DOM lib has no Trusted Types; `navigator` stops this reading as a weak type.
  const scope: { readonly trustedTypes?: TrustedTypesLike } & Pick<typeof globalThis, "navigator"> =
    globalThis;
  return Option.fromUndefinedOr(scope.trustedTypes);
};

/** `globalThis.EyeDropper`, where the agent has one (Chromium, on a desktop). */
export const ambientEyeDropper = (): Option.Option<EyeDropperLike> => {
  const scope: { readonly EyeDropper?: EyeDropperLike } & Pick<typeof globalThis, "navigator"> =
    globalThis;
  return Option.fromUndefinedOr(scope.EyeDropper);
};

/** `queryLocalFonts`, bound to the window, where the agent has it (Chromium, on a desktop). */
export const ambientLocalFonts = (): Option.Option<QueryLocalFontsLike> => {
  const scope: { readonly queryLocalFonts?: QueryLocalFontsLike } & Pick<
    typeof globalThis,
    "navigator"
  > = globalThis;
  return Option.map(Option.fromUndefinedOr(scope.queryLocalFonts), (queryLocalFonts) =>
    queryLocalFonts.bind(globalThis),
  );
};

/**
 * `getScreenDetails`, bound to the window, and `screen.isExtended`, where the
 * agent has the first (Chromium, on a desktop).
 */
export const ambientScreens = (): Option.Option<ScreensEnvironment> => {
  const scope: { readonly getScreenDetails?: () => Promise<ScreenDetailsLike> } & Pick<
    typeof globalThis,
    "navigator"
  > = globalThis;
  return Option.map(Option.fromUndefinedOr(scope.getScreenDetails), (getScreenDetails) => ({
    getScreenDetails: getScreenDetails.bind(globalThis),
    isExtended: () =>
      Predicate.hasProperty(globalThis.screen, "isExtended") &&
      globalThis.screen.isExtended === true,
  }));
};

/** `globalThis.RTCPeerConnection`, where the context has one (a window). */
export const ambientPeerConnection = (): Option.Option<PeerConnectionConstructorLike> =>
  Option.fromUndefinedOr<PeerConnectionConstructorLike>(globalThis.RTCPeerConnection);

/** The window and its document, for popups, messages and storage access. */
export const ambientWindows = (): Option.Option<WindowsEnvironment> =>
  Option.map(ambientDocument(), (document) => ({ window: globalThis, document }));

/** `globalThis.NDEFReader`, where the agent has Web NFC (Chromium on Android). */
export const ambientNdefReader = (): Option.Option<NdefReaderConstructorLike> => {
  const scope: { readonly NDEFReader?: NdefReaderConstructorLike } & Pick<
    typeof globalThis,
    "navigator"
  > = globalThis;
  return Option.fromUndefinedOr(scope.NDEFReader);
};

/** `navigator.contacts`, where the agent has the Contact Picker (Chromium on Android). */
export const ambientContacts = (): Option.Option<ContactsManagerLike> =>
  Option.flatMap(ambientNavigator(), (navigator) => {
    const withContacts: { readonly contacts?: ContactsManagerLike } & Pick<Navigator, "onLine"> =
      navigator;
    return Option.fromUndefinedOr(withContacts.contacts);
  });
