# Unusual effect pictures

Unusual items show their effect (Burning Flames, Energy Orb, ...) as a picture behind the item: on /items cards, the
trade page tiles, latest trades, the item page, giveaways, the profile, blog item cards and the chat helper. The
pictures are backpack.tf's. backpack.tf lets other sites use them with a link back to backpack.tf, which the footer
has ("Particles used from backpack.tf").

## Why the site keeps its own copies

Pages used to load each picture from backpack.tf (`api.backpack.tf/images/440/particles/<id>_94x94.png`). That
address now only redirects to `backpack.tf/images/...`, and backpack.tf can answer another site's picture request
with a Cloudflare check marked `Cross-Origin-Resource-Policy: same-origin`. Browsers refuse to show that, so unusual
cards showed no effect (2026-12-21). backpack.tf's developer page also asks projects to download the pictures rather
than load them from its servers, to save it bandwidth.

So pages now ask the site: `/img/particles/<effect id>_<size>x<size>.png` (sizes 94, 188 and 380), and the site
(`src/service/effect_pictures.js`):

1. serves its stored copy, which browsers keep for a month;
2. fetches a picture it hasn't got from backpack.tf once, stores it and serves it;
3. while backpack.tf won't give the server pictures, sends the browser to backpack.tf's own address (as before), and
   tries again 30 minutes later.

Half a minute after a start, and every 6 hours, the site fetches the small picture of every effect in the item
database that it hasn't got yet, one at a time.

## Where they're kept

`cache/effects` in the site folder. `.gitignore` leaves `cache/` out, so `git pull` keeps the pictures. To keep them
somewhere else, set `EFFECTS_DIR=/some/folder` in `src/config/.env` and restart the site.

## What the log says

`pm2 logs tf2deal | grep "Effect pictures"`:

- `Effect pictures: 212 stored, 5 fetched from backpack.tf now`: all good.
- `Effect pictures: backpack.tf didn't give the server a picture (HTTP 403 (a Cloudflare check))`: backpack.tf blocks
  the server. Visitors then get backpack.tf's own address, which most browsers can't show. Add the pictures by hand
  (below).

## Adding pictures by hand

Put PNG files named `<effect id>_94x94.png` (and `_188x188.png` for item pages) in the folder. They're used right
away, no restart. The effect id is the number in backpack.tf's picture address, for example 13 for Burning Flames:
`https://backpack.tf/images/440/particles/13_94x94.png`.
