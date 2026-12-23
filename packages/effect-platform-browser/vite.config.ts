import { type CoverageFloor, packageConfig } from "../../vite.package.ts";

// Coverage ratchet: the measured % at adoption (in the comments),
// rounded down to the integer. Raise a metric as coverage rises; never lower one.
export const coverageFloor: CoverageFloor = {
  lines: 100, // 100
  branches: 100, // 100
  functions: 100, // 100
  statements: 100, // 100
};

export default packageConfig({
  coverageFloor,
  browserTests: true,
  entry: {
    EyeDropper: "src/EyeDropper.ts",
    index: "src/index.ts",
    Animations: "src/Animations.ts",
    AppTabs: "src/AppTabs.ts",
    AudioOutput: "src/AudioOutput.ts",
    Battery: "src/Battery.ts",
    Bluetooth: "src/Bluetooth.ts",
    Broadcast: "src/Broadcast.ts",
    Browser: "src/Browser.ts",
    BrowserTesting: "src/BrowserTesting.ts",
    CanvasElement: "src/CanvasElement.ts",
    Credentials: "src/Credentials.ts",
    CustomElements: "src/CustomElements.ts",
    DataTransfer: "src/DataTransfer.ts",
    Document: "src/Document.ts",
    Element: "src/Element.ts",
    HtmlDocument: "src/HtmlDocument.ts",
    HtmlElement: "src/HtmlElement.ts",
    DomEvents: "src/DomEvents.ts",
    DomObservers: "src/DomObservers.ts",
    Dialog: "src/Dialog.ts",
    Payments: "src/Payments.ts",
    LocalFonts: "src/LocalFonts.ts",
    PictureInPicture: "src/PictureInPicture.ts",
    Popover: "src/Popover.ts",
    Screens: "src/Screens.ts",
    ShadowDom: "src/ShadowDom.ts",
    Fullscreen: "src/Fullscreen.ts",
    Gamepads: "src/Gamepads.ts",
    IdleDetection: "src/IdleDetection.ts",
    Keyboard: "src/Keyboard.ts",
    Locks: "src/Locks.ts",
    MediaQuery: "src/MediaQuery.ts",
    MediaSession: "src/MediaSession.ts",

    Motion: "src/Motion.ts",
    Navigation: "src/Navigation.ts",
    Navigator: "src/Navigator.ts",
    Notifications: "src/Notifications.ts",
    PageLifecycle: "src/PageLifecycle.ts",
    PageVisibility: "src/PageVisibility.ts",
    PermissionStatus: "src/PermissionStatus.ts",
    BackgroundFetch: "src/BackgroundFetch.ts",
    PushManager: "src/PushManager.ts",
    PointerLock: "src/PointerLock.ts",

    Rtc: "src/Rtc.ts",
    ScreenOrientation: "src/ScreenOrientation.ts",
    ServiceWorkerContainer: "src/ServiceWorkerContainer.ts",
    FileDrop: "src/FileDrop.ts",
    FilePicker: "src/FilePicker.ts",
    Frames: "src/Frames.ts",
    InstalledApp: "src/InstalledApp.ts",
    LiveSpeech: "src/LiveSpeech.ts",
    MediaDevices: "src/MediaDevices.ts",
    SpeechRecognition: "src/SpeechRecognition.ts",
    SpeechSynthesis: "src/SpeechSynthesis.ts",
    StorageEvents: "src/StorageEvents.ts",
    TextSelection: "src/TextSelection.ts",
    TrustedTypes: "src/TrustedTypes.ts",
    UiSources: "src/UiSources.ts",
    ViewTransitions: "src/ViewTransitions.ts",
    WakeLock: "src/WakeLock.ts",
    WebAudio: "src/WebAudio.ts",

    Windows: "src/Windows.ts",
    WebVitals: "src/WebVitals.ts",
  },
});
