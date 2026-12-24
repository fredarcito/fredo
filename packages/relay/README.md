# @fredo/relay

EXPERIMENTAL. Lets a board that is on another network (a phone's, a café's) reach its person's
computer. Neither can receive a connection from outside, so both go out to this small server,
a Cloudflare Worker with one Durable Object per pair, and it passes on what each sends.

- **It cannot read anything.** What goes through is the TLS connection the board opens at home
  too, with the key both got when pairing; it ends in the computer (`packages/hub/src/relay.ts`)
  and in the board (`firmware/board/main/away.cpp`). It does see when and how much they talk,
  and from which address.
- **Rooms.** Each pair meets at a name worked out from its key (HMAC-SHA256), which cannot be
  guessed. Knowing it is not enough to get in: the key is.
- **It keeps nothing** and writes no log. Between messages the room sleeps, and costs nothing.

```sh
npm test -w @fredo/relay      # the whole way, on this computer: board, relay and hub
npm run dev -w @fredo/relay   # the relay alone, on localhost:8787
npm run deploy -w @fredo/relay # publishes it in your own Cloudflare account
```

The hub uses the server in `RELAY_URL` (`packages/hub/src/relay.ts`, empty until there is a public
one), the one in `FREDO_RELAY`, or `url` in `~/.fredo/relay.json`. The app shows
"Usar fuera de casa" only when there is one.
