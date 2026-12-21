# Unusual effect pictures

The picture behind an unusual item (the effect) is backpack.tf's: `backpack.tf/images/440/particles/<effect>_94x94.png`
(188 on the item page, 380 for the home page promo). Since December 2026 backpack.tf no longer lets other sites show
these pictures inside their pages. Opening one in the address bar still works, but an `<img>` or background on
tf2deal.com gets a Cloudflare check with `Cross-Origin-Resource-Policy: same-origin`, and the browser shows nothing.
backpack.tf also refuses the site's server.

So the site keeps its own copies and pages ask for `/img/particles/<effect>_<size>x<size>.png`. Your browser gets
the copies from backpack.tf for the site, through the admin extension.

## Getting the pictures

1. Update the admin extension to **1.3.0** or newer (Admin → Overview → "Unusual effect pictures" has the download
   link). Unzip it over the old `tf2deal-bot-browser` folder (replace the files) and click **Reload** on the
   extension in `edge://extensions` or `chrome://extensions`.
2. Reload Admin → Overview. The "Unusual effect pictures" card says how many pictures the site has and how many are
   missing: every effect of your items in 94 and 188, plus the home page's 380 picture.
3. Click **Get N pictures**. Your browser downloads them from backpack.tf, 4 at a time, and sends them to the site
   in small batches. It takes about a minute for a few hundred pictures. Keep the page open until it's done.

Do it again when new effects come out (the card's missing count goes up). Pictures already on the site aren't
downloaded again.

If the card says backpack.tf asked for a Cloudflare check, open
[a picture](https://backpack.tf/images/440/particles/13_94x94.png) in a tab of the same browser, let the check
finish, and click the button again. A picture backpack.tf doesn't have (404) stays missing; its items show without an
effect, like before.

## How it works

- `src/service/effect_pictures.js` serves `/img/particles/<effect>_<94|188|380>x<size>.png` from `cache/effects` in the
  site folder (`EFFECTS_DIR=...` in `src/config/.env` to keep them somewhere else), cached a month. A picture the site
  doesn't have yet sends the browser to backpack.tf's address instead, so nothing is worse than before.
- `GET /api/admin/effect_pictures` (admin only) counts what's stored and what's missing, from the effects of the items
  in the database. `POST /api/admin/effect_pictures` (admin only, same site only) takes pictures as PNG in base64, at
  most 60 at a time and 2 MB each; anything that isn't a PNG with a valid name is refused.
- The extension (`extension/background.js`, message `effects`) only takes this job from tf2deal.com admin pages, and
  only fetches `backpack.tf/images/440/particles/` pictures. It uses your browser's backpack.tf cookies, so a
  Cloudflare check you passed in a tab counts.
- Only items with an effect above 0 get a picture (`fn.effect_pic`, `trade.js effect_pic`). The quality glow shows on
  tiles without one.
- backpack.tf asks sites that use these pictures to credit them: the footer says "Particles used from backpack.tf".
