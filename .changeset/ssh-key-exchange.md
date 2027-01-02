---
"@thomasfosterau/effect-ext": patch
---

`SshServer` no longer sends a second `KEXINIT` when it and the client begin a key exchange at the same moment, which ended the connection. It also answers a key exchange in one write, so changing keys no longer waits 40 ms on a socket with Nagle's algorithm on.
