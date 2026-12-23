---
"@thomasfosterau/effect-platform-browser": minor
---

Add `Animations` and `ViewTransitions`, and view transitions between routes in `Navigation.intercept`.

- `Animations.animate` runs a Web Animation to its end and cancels it when interrupted. With `commit: true` the final style stays inline. `Animations.play` keeps an animation for a scope, and `Animations.settled` waits for whatever is already animating.
- `ViewTransitions.withViewTransition` runs an effect as a view transition's update, or plainly where the browser has none. Interrupting it skips the animation. `Browser.layer` provides the service.
- `Navigation.intercept` takes `viewTransition`, which runs each handler's effect inside a transition of the types it returns. A `Destination` now also has `from` and `direction` (`"forward"`, `"back"` or `"none"`).
