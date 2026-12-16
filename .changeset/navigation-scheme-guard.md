---
"@thomasfosterau/effect-platform-browser": minor
---

`Navigation.navigate` refuses a URL whose scheme is not `http:` or `https:` with an `InvalidUrl` `NavigationError`, so a `javascript:` or `data:` target taken from a `?next=` parameter is no longer run. Pass `schemes` to allow others (`DEFAULT_SCHEMES` holds the default), and `sameOrigin: true` to refuse a target on another origin, the guard for a redirect target read from the URL. Over the Navigation API the target is now resolved against the current entry's URL before it is handed to `navigation.navigate`, as the `history` fallback already did.
