import SteamID from 'steamid'
import * as app from './app.js'
import { localize_path, DEFAULT_LANG, t_for } from './i18n.js'
import { bot_socket } from './service/socket.js'
import * as settings from './service/settings.js'
import { url } from 'inspector'

/* =======================
   CORE HELPERS
======================= */

// Public address of the site: used for canonical URLs, social tags and the sitemaps (service/sitemap.js).
const site_url = 'https://tf2deal.com'

// '/items/' -> '/items' (one URL per page for search engines)
const clean_path = (pathname = '/') => String(pathname).replace(/\/+$/, '') || '/'

// an http:// picture address as https:// (Steam's item pictures are stored as http:// in places and are served on
// https:// too): a page on https shows no insecure content, and share cards and structured data get a secure picture
const https_url = (url) => typeof url === 'string' ? url.replace(/^http:\/\//i, 'https://') : url
// a picture address as a full https URL (og:image and structured data need one; stored ones may be a site path)
const absolute_url = (url) => !url ? undefined : https_url(/^https?:\/\//i.test(url) ? url : site_url + '/' + String(url).replace(/^\/+/, ''))

// full canonical URL of a page in a language: no query string, no trailing slash
const canonical_url = (pathname = '/', lang = 'en') => site_url + localize_path(lang, clean_path(pathname))

const res_data = (auth, user, user_db, title, info, datas) => {
  // lazy imports (keeps circular deps safe)
  const trades = app.offers
  const giveaway = app.giveaway
  const bot_server_status = bot_socket.socket ? 'online':"offline";
  const bots_state = bot_socket.socket ? 'online':"offline"
  const bptf_api_status = app.bptf_api?.status

  const data = datas

  const obj = {
    user,
    data,
    title,
    info,
    trade: false,
    ...(info?.trade && { trade: info.trade }),
    giveaway: giveaway.active,
    trading: bot_server_status,
    bptf_api: bptf_api_status,
    bots: bots_state,
    site_settings: settings.public_view() // trading on/off + announcement banner (live: 'site_settings' socket event)
  }

  // the season class on <body> comes from res.locals.season_class (app.js: the visitor's theme, or the TF2 event)
  if (!info) {
    obj.info = { view: undefined, message: '' }
  } else {
    if (!obj.info.view) obj.info.view = undefined
  }

  if (auth === true && user?.steamid) {
    if (trades.has(user.steamid)) {
      obj.trade = true
    }

    const sid = new SteamID(user.steamid)

    // No td_ cookie yet: a new user between the Steam sign-in and /get_userDB_ (app.js), or a page rendered for an
    // error on the way. Every field head.ejs reads has to be here, or the page (even the error page) fails to render.
    if (!user_db || user_db.user == null) {
      user_db = {
        user: {
          tradelink: '',
          role: 1,
          email: '',
          firstlogin: '',
          accountid: '',
          trades: 0,
          giveaways: { entries: 0, won: 0 },
          wishlist: []
        },
        trade_offer: {}
      }
    }
    if (!Array.isArray(user_db.user.wishlist)) user_db.user.wishlist = []

    user_db.user.accountid = sid.accountid
    obj.user_db = user_db
  }

  return obj
}

/* =======================
   COOKIE / TRADE
======================= */

const user_cookie = (steamid, user_db, trade_offer) => {
  const user_cookie_setting = {
    httpOnly: true,
    maxAge: 365 * 24 * 60 * 60 * 1000, // 1 year (Date.now(x) ignores x, so this was ~56 years)
    secure: true
  }

  return {
    name: `td_${steamid}`,
    value: {
      user: user_db,
      trade_offer,
      update: Date.now() + 1000 * 60 * 60 * 2
    },
    setting: user_cookie_setting
  }
}

const trade_offer_obj = (trade_id, trade_url) => ({
  id: trade_id,
  url: trade_url
})

/* =======================
   UTILITIES
======================= */

const round_ref = (refs) => {
  // less than a scrap (half-scrap weapons, 0.055 ref) stays as it is instead of rounding to 0
  if (refs > 0 && refs < 0.11) return Number(refs.toFixed(3))
  const ref = Math.trunc(refs)
  let ref_float = refs - ref
  ref_float = Number(ref_float.toFixed(5))

  const float = [0, 0.11, 0.22, 0.33, 0.44, 0.55, 0.66, 0.77, 0.88, 1]
    .reduce((a, b) =>
      Math.abs(b - ref_float) < Math.abs(a - ref_float) ? b : a
    )

  return ref + float
}

/* =======================
   PLACEHOLDERS
======================= */

const setup_cache = () => {}

const item_check = async () => {
  // checks if bots own item
}

/* =======================
   SOCKET CALLBACK
======================= */

const socketCallback = (onSuccess, onTimeout, timeout) => {
  let called = false

  const timer = setTimeout(() => {
    if (called) return
    called = true
    onTimeout()
  }, timeout)

  return (...args) => {
    if (called) return
    called = true
    clearTimeout(timer)
    onSuccess(...args)
  }
}

/* =======================
   ITEMS: WHAT SEARCH ENGINES GET
======================= */

// An item page is shown when the item has a price and the bots trade it (status 1 or 2) or hold copies of it
// (routes/router.js find_page_item). It belongs in search results, and in the sitemap, only when the bots really
// trade the item:
//   - it is in stock, or
//   - the bots buy it (status 1) and it is a basic variant, not an unusual effect combination.
// Unusual effect combinations count only while one is in stock: there are thousands of them, and without stock
// their pages are the same text with another effect name. The other item pages still work, with `noindex`.
// The sitemap takes its items from service/item_lists.js, which applies this rule to every item it reads, or from the
// database with the same rule (ITEMS_QUERY in service/sitemap.js).
const item_in_stock = (item) => Number(item?.stock?.cur) > 0 || (Array.isArray(item?.stock?.items) && item.stock.items.length > 0)
const item_indexable = (item, in_stock = item_in_stock(item)) => Boolean(item) &&
  Number(item.buy) > 0 && Number(item.sell) > 0 &&
  (Boolean(in_stock) || (Number(item.status) === 1 && !(Number(item.effectID) > 0)))

// TF2 quality names (item words stay English on every language version, like the item names)
const QUALITY_NAMES = { 0: 'Normal', 1: 'Genuine', 3: 'Vintage', 5: 'Unusual', 6: 'Unique', 7: 'Community', 8: 'Valve', 9: 'Self-Made', 11: 'Strange', 13: 'Haunted', 14: "Collector's", 15: 'Decorated Weapon' }
const quality_name = (qualityID) => QUALITY_NAMES[qualityID] || ''

// Alt text of an item picture: the item's full name (it already holds the unusual effect, killstreak, wear, ...), plus
// the quality when the name doesn't say it: "Burning Flames Team Captain (Unusual)". Unique, the default quality,
// isn't named, as in TF2. The same rule is item_alt in public/js/plugins/trade.js.
const item_alt = (item) => {
  const name = String(item?.bp_sku || item?.name || '')
  const quality = quality_name(item?.qualityID)
  return (quality && quality !== 'Unique' && !name.includes(quality.replace(' Weapon', ''))) ? `${name} (${quality})` : name
}

// An unusual effect's picture from backpack.tf, drawn behind the item's own picture. Only an effect id above 0 has one
// (0 or none = no effect, no picture). backpack.tf's own address (Nikolas 2026-12-21: "just use backpack images with
// their url"; the old api.backpack.tf address only redirects there). The same rule is effect_pic in
// public/js/plugins/trade.js and admin.js. Sizes backpack.tf has: 94, 188, 380.
const EFFECT_PICTURES = 'https://backpack.tf/images/440/particles/'
const effect_pic = (effectID, size = 94) => {
  const id = Number(effectID)
  return (Number.isInteger(id) && id > 0) ? `${EFFECT_PICTURES}${id}_${size}x${size}.png` : ''
}
// the CSS for a style attribute: background-image: url(...); or '' without an effect
const effect_bg = (effectID, size = 94) => {
  const url = effect_pic(effectID, size)
  return url ? `background-image: url('${url}');` : ''
}

// item type -> translation key under item_types (the same list as itemAttr.Types in partials/head.ejs)
const TYPE_KEYS = {
  'cosmetic': 'cosmetic', 'taunt': 'taunt', 'action': 'action', 'crate': 'crate', 'tool': 'tool',
  'weapon primary': 'primary_weapon', 'weapon secondary': 'secondary_weapon', 'weapon melee': 'melee_weapon',
  'weapon pda': 'pda_weapon', 'weapon pda2': 'pda2_weapon', 'weapon building': 'building_weapon',
  'australium weapon primary': 'primary_weapon', 'australium weapon secondary': 'secondary_weapon', 'australium weapon melee': 'melee_weapon',
  'weapon primary skin': 'primary_weapon_skin', 'weapon secondary skin': 'secondary_weapon_skin', 'weapon melee skin': 'melee_weapon_skin',
  'weapon primary skin warpaint': 'primary_weapon_skin', 'weapon secondary skin warpaint': 'secondary_weapon_skin', 'weapon melee skin warpaint': 'melee_weapon_skin',
  'warpaint': 'war_paint', 'tool unusualifier': 'unusualifier', 'tool strangifier': 'strangifier', 'tool key': 'key',
  'tool strange filter': 'strange_filter', 'tool strange part': 'strange_part', 'tool paint': 'paint', 'tool kit': 'kit',
  'tool chemistry set': 'chemistry_set', 'tool kit fabricator': 'kit_fabricator'
}
// "weapon primary" -> "Primary Weapon" in the page language; an unknown type is shown as it is
const item_type_text = (type, __) => TYPE_KEYS[String(type || '').toLowerCase()] ? __('item_types.' + TYPE_KEYS[String(type).toLowerCase()]) : String(type || '')

const CLASSES = ['Scout', 'Soldier', 'Pyro', 'Demoman', 'Heavy', 'Engineer', 'Medic', 'Sniper', 'Spy']
// ['Soldier'] -> ['Soldier'] in the page language; all nine -> ['All classes']
const class_names = (classes, __) => {
  const list = (Array.isArray(classes) ? classes : String(classes || '').split(',')).map((c) => String(c).trim()).filter(Boolean)
  if (list.length === CLASSES.length) return [__('classes.all')]
  return list.map((c) => CLASSES.includes(c) ? __('classes.' + c.toLowerCase()) : c)
}

// A price in ref as whole keys and metal, at the key price it was priced with (public/js/plugins/trade.js key_split
// does the same in the browser). item_manager saves prices in ref rounded to scrap, so a price of whole keys comes back
// a little off: 285 keys at 65.385 ref is saved as 18634.66 and 216 keys as 14123.22. Split as they are, those read
// "284 key 65.33 ref" and "216 key 0.06 ref" where backpack.tf says 285 and 216 keys. So metal within KEY_SNAP of a
// whole key counts as that key, and with keys a remainder under it is no metal. Under a key, half-scrap items keep
// their 0.055 ref.
const KEY_SNAP = 0.1
const key_split = (ref, key_price) => {
  const key = Number(key_price) || 0
  const value = Math.max(0, Number(ref) || 0)
  if (!(key > 0)) return { keys: 0, metal: Number(round_ref(value).toFixed(3)) }
  let keys = Math.floor(value / key)
  let rest = value - keys * key
  if (key - rest < KEY_SNAP) { keys++; rest = 0 } else if (keys > 0 && rest < KEY_SNAP) rest = 0
  // with keys, metal comes in whole scraps (0.11 at least)
  const metal = (keys > 0 && rest > 0) ? Math.max(round_ref(rest), 0.11) : round_ref(rest)
  return { keys, metal: Number(metal.toFixed(3)) }
}

// Price as the item pages and the item list show it: "2 key 10.33 ref", "285 keys" or "10.33 ref"
// (public/js/plugins/trade.js list_price)
const list_price_text = (ref, key_price) => {
  const { keys, metal } = key_split(ref, key_price)
  if (keys > 0 && metal === 0) return `${keys} ${keys === 1 ? 'key' : 'keys'}`
  return keys > 0 ? `${keys} key ${metal} ref` : `${metal} ref`
}

// The item page's price history, newest first: one row per day (the newest entry of the day), and only when the
// price changed since the row before (the same rows public/js used to build). Entries are "buy|sell|key|time".
const price_history_rows = (history, limit = 30) => {
  const text = (ref, key) => (key > 0 && ref / key >= 1) ? `${(ref / key).toFixed(2)} keys` : `${Number(round_ref(ref).toFixed(3))} ref`
  const rows = []
  let last = null
  for (const entry of [...(Array.isArray(history) ? history : [])].reverse()) {
    const [buy, sell, key, time] = String(entry).split('|').map(Number)
    if (!(time > 0) || !Number.isFinite(buy) || !Number.isFinite(sell)) continue
    const row = { buy: text(buy, key), sell: text(sell, key), time, day: new Date(time).toISOString().slice(0, 10) }
    if (last && (last.day === row.day || (last.buy === row.buy && last.sell === row.sell))) continue
    rows.push(row)
    last = row
    if (rows.length >= limit) break
  }
  return rows
}

/* =======================
   TEXT (blog / tickets)
======================= */

const escape_html = (text) => String(text ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;')

const safe_url = (url) => /^(https?:\/\/|\/)[^\s"'<>]*$/i.test(url) ? url : '#'

// Small markdown subset for blog posts. Everything is HTML-escaped first, so posts can't inject HTML.
//   # / ## / ### headings, - lists, > quotes, **bold**, *italic*, `code`, [link](url), ![image](url)
// A picture written without alt text (![](url)) gets fallback_alt, the post title, so no picture is without one.
const render_markdown = (md, fallback_alt = '') => {
  const inline = (text) => escape_html(text)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => `<img src="${safe_url(url)}" alt="${alt.trim() || escape_html(fallback_alt)}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => url.startsWith('/')
      ? `<a href="${safe_url(url)}">${label}</a>` // own pages: normal link, so search engines follow it
      : `<a href="${safe_url(url)}" target="_blank" rel="noopener">${label}</a>`)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')

  return String(md || '').replace(/\r\n/g, '\n').split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').filter((line) => line.trim() !== '')
    if (lines.length === 0) return ''

    const heading = lines[0].match(/^(#{1,3})\s+(.*)$/)
    if (heading && lines.length === 1) {
      const level = heading[1].length + 1 // # -> h2 (the post title is the h1)
      return `<h${level}>${inline(heading[2])}</h${level}>`
    }
    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      return `<ul>${lines.map((line) => `<li>${inline(line.replace(/^\s*[-*]\s+/, ''))}</li>`).join('')}</ul>`
    }
    if (lines.every((line) => /^>\s?/.test(line))) {
      return `<blockquote>${lines.map((line) => inline(line.replace(/^>\s?/, ''))).join('<br>')}</blockquote>`
    }
    return `<p>${lines.map(inline).join('<br>')}</p>`
  }).join('\n')
}

// "2 keys 10.33 ref" from a price in refined metal
const price_text = (ref, key_price) => {
  if (typeof ref !== 'number' || !(ref > 0)) return ''
  const { keys, metal } = key_split(ref, key_price)
  if (keys === 0) return `${metal} ref`
  return `${keys} ${keys === 1 ? 'key' : 'keys'}${metal > 0 ? ` ${metal} ref` : ''}`
}

// Meta description for an item page: real prices and stock, so every item page has its own text.
// `__` translates (req.__ for the page language); prices stay in keys/ref.
// An item page's title, at most TITLE_MAX characters when the name allows: Bing's SEO report flags longer titles and
// Google cuts them. "Buy & Sell {name} – TF2 Price | TF2Deal.com", then without "– TF2 Price", then "Buy {name} | ...";
// a name too long for even that is the title on its own.
const TITLE_MAX = 70
const item_title = (name, __ = t_for(DEFAULT_LANG)) =>
  ['title.item', 'title.item_short', 'title.item_shorter'].map((key) => __(key, { name })).find((title) => title.length <= TITLE_MAX) || String(name)

// the first of these titles that fits search results (TITLE_MAX), else the last one
const fitting_title = (keys, vars, __ = t_for(DEFAULT_LANG)) =>
  keys.map((key) => __(key, vars)).find((title) => title.length <= TITLE_MAX) || __(keys[keys.length - 1], vars)

const item_description = (item, __ = t_for(DEFAULT_LANG)) => {
  const name = item.bp_sku
  const key = Number(item.bptf_data?.update_key_price) || 0
  const buy = price_text(item.sell, key)  // the visitor buys from us at our sell price
  const sell = price_text(item.buy, key)  // ... and sells to us at our buy price
  const stock = item.stock?.cur || 0

  const first = (buy && sell) ? __('desc.item_buy_sell', { name, buy, sell })
    : buy ? __('desc.item_buy', { name, buy })
    : sell ? __('desc.item_sell', { name, sell })
    : __('desc.item_trade', { name })
  return first + ' ' + (stock > 0 ? __('desc.item_stock', { count: stock }) : __('desc.item_no_stock'))
}

// The questions on an item page (view/item_page.ejs "<name> price and trading"): what people search about an item
// (what it's worth, whether they can sell it, whether it's in stock, how often it sells), answered from the item's own
// prices, stock and sales, so every item page says something of its own. Prices as the page shows them ("1 key 5 ref").
//   buying: the bots take this item (status 1); manual: a price set by hand (not from backpack.tf)
const DAY_MS = 24 * 60 * 60 * 1000
const item_faq = ({ name, buy, sell, stock, can_sell, buying, manual, price_history, trade_history }, __ = t_for(DEFAULT_LANG)) => {
  const faq = []
  // what a copy cost about a month ago: the newest price entry ("buy|sell|key|time", oldest first) at least 30 days old
  let old = ''
  const month_ago = Date.now() - 30 * DAY_MS
  for (const entry of [...(Array.isArray(price_history) ? price_history : [])].reverse()) {
    const [, our_sell, key, time] = String(entry).split('|').map(Number)
    if (time > 0 && time <= month_ago) {
      if (our_sell > 0) old = list_price_text(our_sell, key)
      break
    }
  }
  const worth = [__('item.faq_worth_a', { name, buy, sell })]
  if (!manual) worth.push(__('item.faq_worth_market'))
  if (old && old !== buy) worth.push(__('item.faq_worth_month', { old }))
  faq.push({ q: __('item.faq_worth_q', { name }), a: worth.join(' ') })

  faq.push({
    q: __('item.faq_sell_q', { name }),
    a: !buying ? __('item.faq_sell_no', { name }) : can_sell > 0 ? __('item.faq_sell_yes', { count: can_sell, sell }) : __('item.faq_sell_full')
  })
  faq.push({ q: __('item.faq_stock_q', { name }), a: stock > 0 ? __('item.faq_stock_yes', { count: stock, buy }) : __('item.faq_stock_no') })

  // copies the bots sold in the last 30 days (trade_history: one entry per UTC day, { date: "YYYY-MM-DD", volume })
  const since = new Date(month_ago).toISOString().slice(0, 10)
  const sold = (Array.isArray(trade_history) ? trade_history : [])
    .filter((day) => String(day?.date || '') >= since)
    .reduce((sum, day) => sum + (Number(day?.volume) || 0), 0)
  if (sold > 0) faq.push({ q: __('item.faq_sold_q', { name }), a: __('item.faq_sold_a', { count: sold }) })
  return faq
}

// The home page FAQ (views/home.ejs: the same questions, in the same order) as schema.org FAQPage, in the page language
const HOME_FAQ = [['how_q', 'how_a'], ['bot_q', 'bot_a'], ['sell_q', 'sell_a'], ['limits_q', 'limits_a'], ['pure_q', 'pure_a_html'], ['money_q', 'money_a_html'],
  ['deposits_q', 'deposits_a_html'], ['refunds_q', 'refunds_a_html'], ['legit_q', 'legit_a_html'], ['owner_q', 'owner_a']]
const plain_text = (html) => String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').replace(/\s+([.,;:!?。，；：！？])/g, '$1').trim()
const faq_json_ld = (__) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: HOME_FAQ.map(([q, a]) => ({
    '@type': 'Question',
    name: plain_text(__('faq.' + q)),
    acceptedAnswer: { '@type': 'Answer', text: plain_text(__('faq.' + a, { link: '' })) } // {link}: the [1] source link in the page
  }))
})

// Plain-text start of a markdown post (for the meta description when a post has no excerpt)
const markdown_excerpt = (md, length = 155) => {
  const text = String(md || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')     // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')  // links -> their label
    .replace(/^\s*(#{1,3}|[-*]|>)\s+/gm, '')  // headings, list bullets, quotes
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > length ? text.slice(0, length - 1).replace(/\s+\S*$/, '') + '…' : text
}

const slugify = (text) => String(text || '')
  .toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 80)

/* =======================
   EXPORTS
======================= */

export {
  res_data,
  effect_pic,
  effect_bg,
  user_cookie,
  trade_offer_obj,
  round_ref,
  setup_cache,
  item_check,
  socketCallback,
  escape_html,
  render_markdown,
  slugify,
  site_url,
  clean_path,
  https_url,
  absolute_url,
  canonical_url,
  price_text,
  item_description,
  item_faq,
  item_title,
  fitting_title,
  markdown_excerpt,
  item_in_stock,
  item_indexable,
  quality_name,
  item_alt,
  faq_json_ld,
  item_type_text,
  class_names,
  key_split,
  list_price_text,
  price_history_rows
}
