# The Writing Desk

A private editing desk for two. An author pastes a sentence or paragraph and sends it. The editor selects words and adds a note with a suggestion, like comments in Word, then sends it back. The author accepts or declines each note, revises, and sends it round again until it is approved.

Victorian styling, light and dark themes, saved to the home screen like an app. No passwords: pick **Wah** or **Jason** and the device remembers.

## Run it

```
npm start            # http://localhost:3000
```

Or with Docker:

```
docker compose up -d --build   # http://localhost:8085
```

Run `npm install` first (Node 20 or newer; the one dependency is `web-push`). Pieces are stored in `data/entries.json`; back that folder up.

## Put it online

Point a Cloudflare tunnel at the container (for example `http://localhost:8085`). Because there are no passwords, put **Cloudflare Access** (an email check) in front of the hostname so only the two of you can reach it.

## Add to the home screen

- iPhone: open the site in Safari, Share, Add to Home Screen.
- Android: Chrome menu, Add to Home screen.

## How it works

- `server.js`: a small HTTP server with a JSON file store and live updates (server-sent events).
- `public/index.html`: the whole interface.
- `public/db.js`: talks to the server.

## Notifications

Each person presses **Turn on notifications** at the top of the page, once per device. On an iPhone this only appears after the site is added to the home screen (iOS 16.4 or newer). The home-screen icon shows a badge with how many pieces are waiting. Notifications wait 8 seconds so an Undo cancels them. They only work over HTTPS (the Cloudflare tunnel) or on localhost.

The push keys are created on first start in `data/vapid.json`. Keep that file: if it's lost, both of you need to turn notifications on again.

## Saving and recovery

Run `npm test` for storage, validation, concurrency and offline queue regression checks.

Offline changes stay in this browser until the server acknowledges them. If a change conflicts with another device or cannot sync, a banner offers **Download saved changes** so the pending writing can be recovered. Conflicting changes never overwrite the other device automatically.

Keep a backup of the whole data folder, including push keys and subscriptions. If `entries.json` cannot be read or fails validation, the server stops and preserves it; restore a known good backup before restarting.
