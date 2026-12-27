# PEAK

A skiing game that is all about tricks, with its own server: accounts, guests, friends, gifts, live sessions and battles, payments, and a menu for the owner.

**To put it online, open `START HERE.html`.** It explains every step for somebody who has never done this.

## In short

- One Node program, no packages to install. Node 22.13 or newer.
- `npm start`, then open <http://localhost:8080>.
- All settings are in `settings-example.txt`. Nothing secret belongs into these files.
- `render.yaml` is a ready blueprint for Render, `Dockerfile` is for everything else.
- Data is in `DATA_DIR` (SQLite). Keep it on a disk that stays, and run one copy only.
- Pages and pictures are packed in `site-1.tar` and `site-2.tar`. Whatever is in `pages/` wins over them.

## What is where

| | |
|---|---|
| `server/main.mjs` | pages, files, logging in, what Stripe tells us |
| `server/auth.mjs` | accounts, passwords, parents, Google |
| `server/rooms.mjs`, `ws.mjs` | who rides together, and the live line |
| `server/score.mjs`, `game.mjs` | works out every score itself, POW, shop, gifts, goals |
| `server/pay.mjs` | packs, checkout, signed messages, refunds |
| `server/admin.mjs`, `owner.js` | the owner menu, only for the owner's account |
