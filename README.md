# The Writing Desk

A private editing desk for two. An author pastes a sentence or paragraph and sends it. The editor reviews it like tracked changes (highlights, strike-outs, suggested swaps, remarks) and sends it back. The author accepts or declines each note, revises, and sends it round again until it is approved.

Victorian styling, light and dark themes, saved to the home screen like an app. No passwords: pick **Wah** or **Jason** and the device remembers.

## Run it

```
npm start            # http://localhost:3000
```

Or with Docker:

```
docker compose up -d --build   # http://localhost:8085
```

No dependencies to install (Node 20 or newer). Pieces are stored in `data/entries.json`; back that folder up.

## Put it online

Point a Cloudflare tunnel at the container (for example `http://localhost:8085`). Because there are no passwords, put **Cloudflare Access** (an email check) in front of the hostname so only the two of you can reach it.

## Add to the home screen

- iPhone: open the site in Safari, Share, Add to Home Screen.
- Android: Chrome menu, Add to Home screen.

## How it works

- `server.js`: a small HTTP server with a JSON file store and live updates (server-sent events).
- `public/index.html`: the whole interface.
- `public/db.js`: talks to the server.

## Not included

- Push notifications. Pages update live while open, and Jason's tab title shows how many pieces are waiting.
