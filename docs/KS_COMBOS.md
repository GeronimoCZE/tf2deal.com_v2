# Professional Killstreak combos: top, good and bad

Nikolas 2026-11-25: a simplified Professional Killstreak tier list from the backpack.tf forum's chart, in two
categories: good sheen + killstreaker combos at the price we pay now, bad combos for less.

Nikolas 2026-12-03: "create a top tier combos that we buy for same price as good but we sell for slightly more (try to
fit into top 5 sellers still). On site remove Combos selection from item page. And remove tooltip indicators that says
we pay less or more." Then: "weapon the ks kit is used for matter as well. Genuinly primary weapons get the most sales" /
"meaning they can get overpay for good combo" / "and are also more rare" / "Frying pan is an exception since it can get
Australium".

|                          | TS      | VV      | HR      | M    | AE   | DD   | MG   |
|--------------------------|---------|---------|---------|------|------|------|------|
| Fire Horns (FH)          | **top** | **top** | **top** | good | good | good | good |
| Tornado (T)              | **top** | good    | good    | good | bad  | bad  | bad  |
| Flames (F)               | good    | good    | bad     | good | bad  | bad  | bad  |
| Incinerator (I)          | good    | bad     | bad     | bad  | bad  | bad  | bad  |
| Singularity (S)          | good    | bad     | bad     | bad  | bad  | bad  | bad  |
| Cerebral Discharge (CD)  | good    | bad     | bad     | bad  | bad  | bad  | bad  |
| Hypno-Beam (HB)          | bad     | bad     | bad     | bad  | bad  | bad  | bad  |

Sheens: TS Team Shine, VV Villainous Violet, HR Hot Rod, M Manndarin, AE Agonizing Emerald, DD Deadly Daffodil,
MG Mean Green. Top = the chart's dark green (extreme overpay).

## Prices

What a copy costs from the bots (item_manager's defaults):

|            | primary weapon, its Kits (and the Frying Pan) | other weapons and their Kits |
|------------|-----------------------------------------------|------------------------------|
| top combo  | the item's sell + 8 %                         | the item's sell + 5 %        |
| good combo | the item's sell + 3 %                         | the item's sell              |
| bad combo  | the item's sell − 10 %                        | the item's sell − 10 %       |

Every premium stays among the first 5 sellers on backpack.tf (a scrap under the 5th cheapest other seller). Top and good
combos are bought for the item's buy price; bad combos for 10 % less (or not at all).

## Who does what

- **item_manager** owns the tables (settings `ks_bad_combos`, `ks_top_combos`) and the prices:
  - A weapon's Professional Killstreak tier: its `killstreak` entry gets `low_end_sell`, `low_end_buy`, `bad_combos`
    (codes like `VV+CD`), and `top_combos`, `top_combo_sell`, `good_combo_sell` (null when there is none).
  - A Professional Killstreak Kit or Kit Fabricator: the item's `combo_price` with the same fields. It may carry only
    the premium part (the bad part null).
- **bot_manager** prices each copy by its sheen and killstreaker, sends each copy's own price (bad combos marked
  `bad_combo: true`), names the combos in its backpack.tf listing notes and counters offers that ask the good price for a
  bad combo.
- **The site** (this repo) shows it without saying which class a copy is in:
  - `src/public/js/plugins/ks_combos.js`: the table's names and initials, a copy's combo, an item's bad combo price
    (`price_of`, `is_bad`) and a copy's top / primary price (`premium_of`). It imports nothing, so the server
    (`service/buy_link.js`) loads it too.
  - Copy prices (`public/js/plugins/trade.js` `copy_price`, `single_price`, `trade_price`): a copy the bot server marks
    `bad_combo` costs its own price, never the tier's or the item's. Any other copy costs the highest of its own price,
    the tier's / version's price, its top / primary combo price (`premium_of`, for copies that come without their own
    price, like a Kit's copies in the database) and the item's price.
  - Direct buy links (`service/buy_link.js`) price copies the same way.
  - Removed 2026-12-03: the item page's Combo select (and its hint line, `?combo=` links and styles) and the tooltip's
    "we pay less" / "costs less" next to the sheen. The tooltip shows the sheen and the price line only.

The news entry `ks_combos` (2026-11-25) now says that prices follow the combo and every copy shows its own price, in all
8 languages; it no longer promises the select or the tooltip hint.
