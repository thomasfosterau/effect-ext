---
"@thomasfosterau/effect-platform-browser": minor
---

Add `Dialog`, `Popover` and `ShadowDom`, form-associated and shadow-rooted custom elements, and font loading.

- `Dialog.modal` shows a `<dialog>` modally and answers its `returnValue`, or `None` when it is cancelled; interrupting it closes the dialog. `Dialog.show` holds one open for a scope, and `Dialog.cancels` streams its `cancel` events.
- `Popover.open` shows a popover for a scope and hides it afterwards only if it opened it and it is still showing. `Popover.toggles` streams `toggle` events, and `Popover.whileOpen` runs an effect while a popover shows.
- `ShadowDom.attach`, `stylesheet`, `resolveStyles` and `adopt` attach shadow roots and adopt constructed stylesheets.
- `CustomElements.define` takes `shadow`, `formAssociated`, `formReset`, `formStateRestore` and `formDisabled`. Each lifecycle effect also gets the element's `Parts`: its `ElementInternals` and its shadow root.
- `Document.fontsReady`, `loadFont` and `addFont` cover the Font Loading API. `addFont` removes the face when its scope closes.
