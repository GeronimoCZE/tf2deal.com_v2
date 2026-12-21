import express from 'express'
import dotenv from 'dotenv';
import http from 'http'
import cors from 'cors'
import path from 'path'
import url from 'url'
import passport from 'passport'
import SteamStrategy from 'passport-steam';
import bodyParser from 'body-parser'
import cookieParser from 'cookie-parser'
import session from 'express-session'
import mongoose from 'mongoose'
import rateLimit from 'express-rate-limit'
import compression from 'compression'
import fetch from 'node-fetch'
import EventEmitter from 'events'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'
import fs from 'fs'
import { Server as SocketIOServer } from 'socket.io'

import {router as api} from './api/index.js'
import {router as profileRoute} from './routes/profile.js'

import { bot_socket, createSocket, item_socket } from './service/socket.js'
import * as seasons from './service/season.js'
import * as trade_url from './service/trade_url.js'
import * as site_news from './service/news.js'
import * as news_times from './service/news_times.js'
import { ticket_model } from './model/Ticket.js'
import * as sitemap from './service/sitemap.js'
import * as markdown from './service/markdown.js'
import * as indexnow from './service/indexnow.js'
import * as uploads from './service/uploads.js'
import * as inventory_value from './service/inventory_value.js'
import * as flips from './service/flips.js'
import * as item_lists from './service/item_lists.js'
import * as copy_details from './service/copy_details.js'
import * as kit_pictures from './service/kit_pictures.js'
import * as effect_pictures from './service/effect_pictures.js'
import * as memory from './service/memory.js'
import * as crawlers from './service/crawlers.js'
import * as categories from './service/categories.js'
import { site_version } from './service/site_version.js'
import * as steam_browser from './service/steam_browser.js'
import * as admin_sessions from './service/admin_sessions.js'
import * as assistant from './service/assistant.js'

const DOMAIN = 'localhost' 
const PORT = 8080; // change to 8080
let season = ''; // body class during a TF2 event, see service/season.js

const app = express()
const server = http.createServer(app)

const io = new SocketIOServer(server, {
  maxHttpBufferSize: 5e6, // 5 MB per message (was 100 MB, before anyone is even signed in)
  pingTimeout: 60000
})

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
dotenv.config({ path: path.resolve(__dirname, "config/.env") });

// Every page and API request (not the static files, they come before it): 600 per 10 minutes per visitor, far more
// than browsing needs, but a scraper or a stuck script is stopped for a few minutes instead of hours.
const allRequestsLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 600,
  skip: crawlers.skip, // search engine and AI crawlers whose address checks out (service/crawlers.js)
  standardHeaders: true, // RateLimit-* headers
  legacyHeaders: false,
  handler: (req, res, next, options) => {
    res.status(options.statusCode)
    if (req.method == 'GET' && !req.path.startsWith('/api/') && req.accepts(['html', 'json']) == 'html') {
      return res.render('rate_limited', fn.res_data(!!req.user, req.user, req.user ? req.cookies[`td_${req.user.steamid}`] : undefined, req.__('errors.rate_limited')))
    }
    res.json({ status: 'error', message: req.__('api.too_many_requests') })
  }
});

// One address for the whole site. Nginx answers tf2deal.com and www.tf2deal.com alike (docs/UBUNTU.md), so search
// engines found two copies of every page and listed some under www. A page asked for on www.<site> moves (301) to the
// same path on the site's own address; other requests (the API, sockets) are left alone.
const site_host = new URL(fn.site_url).host
// Bing also listed http://tf2deal.com/ as a page of its own: a page asked for over plain http through Cloudflare (its
// CF-Visitor header says the visitor's scheme) moves to https too. Cloudflare's "Always Use HTTPS" does the same.
const cf_scheme = (req) => {
  try { return JSON.parse(String(req.headers['cf-visitor'] || '{}')).scheme || '' } catch (e) { return '' }
}
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '')
  const page = req.method === 'GET' || req.method === 'HEAD'
  if (page && (host === `www.${site_host}` || (host === site_host && cf_scheme(req) === 'http'))) {
    return res.redirect(301, fn.site_url + req.originalUrl)
  }
  next()
})

// One address per page, by redirect (Bing's webmaster guidelines: redirects, not canonical tags, for the same page at
// two addresses). Express answers /about/, /About and /ABOUT/ like /about; they now move (301) to /about. Only the
// language and the site's own page names are lowercased: item names and blog addresses keep their capitals.
const PAGE_ADDRESS = new RegExp(`^(/(?:${i18n.LANGS.join('|')}))?(/(?:items|trade|keys|about|news|blog|giveaway|terms-of-service|cookies|support|profile))(?=/|$)(.*)$`, 'i')
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  const at = req.originalUrl.indexOf('?')
  const path = at < 0 ? req.originalUrl : req.originalUrl.slice(0, at)
  const query = at < 0 ? '' : req.originalUrl.slice(at)
  let fixed = path
  const page = path.match(PAGE_ADDRESS)
  if (page) fixed = (page[1] || '').toLowerCase() + page[2].toLowerCase() + page[3]
  else if (/^\/[a-z]{2}\/+$/i.test(path) && i18n.LANGS.includes(path.slice(1, 3).toLowerCase())) fixed = path.slice(0, 3).toLowerCase() // /de/ -> /de
  if (page || fixed !== path) fixed = fixed.replace(/\/+$/, '') || '/'
  if (fixed !== path) return res.redirect(301, fixed + query)
  next()
})

// Error pages (404, 410, 500, 503: whatever answers with status 400 or more) are not pages of their own for search
// engines: noindex, and no canonical or hreflang links (views/partials/head.ejs reads error_page).
app.use((req, res, next) => {
  const status = res.status.bind(res)
  res.status = (code) => {
    if (Number(code) >= 400) res.locals.error_page = true
    return status(code)
  }
  next()
})

app.use(compression()) // gzip responses


app.use(cors({
  origin: [`https://tf2deal.com/`, `https://backpack.tf/`],
  methods: ['GET','POST','DELETE','UPDATE','PUT','PATCH'],
  credentials: true,
  optionsSuccessStatus: 200 // some legacy browsers (IE11, various SmartTVs) choke on 204
}))

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// a failed promise somewhere is logged instead of stopping the whole site
process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason?.message || reason))

import localEmitter from './emitter.js'
import { log, profile } from 'console'

/*
app.use(function(req, res, next) {
if (req.secure) {
res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
res.set("Content-Security-Policy", "default-src 'self'");
}
next();
})
*/

// Basic security headers on every response (no CSP: the pages use inline scripts)
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (String(process.env.SITE_URL || '').startsWith('https://')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  // the admin panel and its API: never kept in a cache (the browser's or Cloudflare's), never shown inside a frame
  if (/^\/(admin|login)(\/|$)|^\/api\/admin(\/|$)/.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
  }
  next()
})

// Steam as a bot for the admin (service/steam_browser.js): a window whose requests go to bot_manager. Before the body
// parsers (the request body goes on to Steam as it came) and the rate limit (one Steam page is dozens of requests).
// The random token in the address is what lets a request through; only the admin gets one.
app.all(steam_browser.ROUTE, express.raw({ type: () => true, limit: '20mb' }), (req, res, next) => {
  Promise.resolve(steam_browser.handler(req, res)).catch(next)
})

app.use( bodyParser.json({limit: '1mb'}) );       // to support JSON-encoded bodies
app.use(bodyParser.urlencoded({     // to support URL-encoded bodies
  extended: false, // plain key=value only: no nested objects like password[$ne]=x
  limit: '1mb'
})); 

app.set('views', path.join(__dirname, '/view'));
// Browser libraries come from node_modules (no outside CDN to wait for). The installed version is part of the URL,
// so browsers may keep them for a year and an update still reaches everyone.
const vendor_require = createRequire(import.meta.url)
const vendor = (name, dir, file) => {
  // the package folder: walk up from its main file to its own package.json
  let root = path.dirname(vendor_require.resolve(name))
  const pkg_name = (d) => { try { return JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).name } catch (e) { return null } }
  while (pkg_name(root) != name && path.dirname(root) != root) { root = path.dirname(root) }
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const base = `/vendor/${name}@${version}`
  app.use(base, express.static(path.join(root, dir), { maxAge: '365d', immutable: true, index: false }))
  return `${base}/${file}`
}
app.locals.vendor = {
  jquery: vendor('jquery', 'dist', 'jquery.min.js'),
  micromodal: vendor('micromodal', 'dist', 'micromodal.min.js'),
  tsparticles: vendor('tsparticles', 'dist', 'tsparticles.min.js'),
  socket_io: vendor('socket.io', 'client-dist', 'socket.io.min.js'), // same version as the server
}

// Our own styles and scripts are linked with asset('/css/style.css'), which adds a short hash of the file (?v=…).
// A new file gets a new address, so browsers may keep each version for a year.
const asset_versions = new Map()
app.locals.asset = (file) => {
  const full = path.join(__dirname, 'public', file)
  let stat = null
  try { stat = fs.statSync(full) } catch (e) { return file }
  const known = asset_versions.get(file)
  if (known && known.mtime == stat.mtimeMs && known.size == stat.size) { return known.url }
  const url = `${file}?v=${crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex').slice(0, 10)}`
  asset_versions.set(file, { mtime: stat.mtimeMs, size: stat.size, url })
  return url
}
const static_headers = (res) => {
  const req = res.req
  if (req?.query?.v && req.originalUrl == app.locals.asset(req.path)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  }
}

// the XML sitemap, built from the database on request (before the static files, so old sitemap files left on disk
// are never served)
app.get('/sitemap.xml', sitemap.handler) // the sitemap index
app.get('/sitemaps/:file', sitemap.file)
app.get('/sitemap_index.xml', sitemap.redirect)
app.get('/:file.txt', indexnow.key_file) // the IndexNow key file, when INDEXNOW_KEY is set (service/indexnow.js)

// Fonts and images rarely change, so browsers keep them for a month (give a changed picture a new name); everything
// else is checked on each visit
app.use('/font', express.static(path.join(__dirname, 'public/font'), { maxAge: '30d' }))
// unusual effect pictures: the site's own copies of backpack.tf's (service/effect_pictures.js)
app.get('/img/particles/:file', effect_pictures.handler)
app.use('/img', express.static(path.join(__dirname, 'public/img'), { maxAge: '30d' }))
// pictures uploaded in the admin panel (service/uploads.js): named by their content, so they never change
app.use('/uploads', express.static(uploads.dir(), { maxAge: '365d', immutable: true, index: false, dotfiles: 'deny' }))
app.use(express.static(path.join(__dirname,'public'), { setHeaders: static_headers }));

app.locals.site_url = fn.site_url
app.locals.site_version = site_version // pages and the socket both carry it; a tab older than the server offers a reload
app.locals.item_alt = fn.item_alt // alt text of item pictures: item_alt(item)
app.locals.effect_bg = fn.effect_bg // an unusual's effect picture behind its own: style="<%= effect_bg(item.effectID) %>"
// the item category pages (/items?quality=Unusual, ...), linked from the footer of every page: [{ name, path }], the path
// without the language (views/partials/footer.ejs adds it with lurl)
app.locals.item_categories = categories.CATEGORIES.map((c) => ({ name: c.name, path: categories.path_of(c), param: c.param }))
Object.assign(app.locals, i18n.default_locals) // English for pages rendered before the language middleware
app.set('view engine','ejs');
// Behind Nginx or Cloudflare, set TRUST_PROXY in .env (1 = Nginx only, 2 = Cloudflare + Nginx) so the rate limits
// see each visitor's own IP instead of the proxy's (otherwise everyone shares one limit).
const trust_proxy = String(process.env.TRUST_PROXY || '').trim()
app.set('trust proxy', /^\d+$/.test(trust_proxy) ? Number(trust_proxy) : false)

// 1. Setup serialization
passport.serializeUser((user, done) => {
  done(null, user._json);
});
passport.deserializeUser((obj, done) => {
  done(null, obj);
});

// 2. Use the Steam strategy
const SITE_URL = process.env.SITE_URL || `http://localhost:${PORT}`; // set SITE_URL=https://tf2deal.com in .env for production
passport.use(new SteamStrategy({
  returnURL: `${SITE_URL}/auth/steam/return`,
  realm: SITE_URL,
  apiKey: process.env.API_KEY_STEAM
}, (identifier, profile, done) => {
  return done(null, profile);
}));

// 3. Middleware setup — only one session!
// SESSION_SECRET signs the login cookie. Without it, a random one is made at start (everyone is signed out
// on restart), never a fixed default that anyone could use to forge a login.
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.warn('SESSION_SECRET is missing or shorter than 32 characters in .env; using a random one until restart.')
}
const SESSION_SECRET = (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) ? process.env.SESSION_SECRET : crypto.randomBytes(48).toString('hex')

app.use(cookieParser());
// Sign-ins are kept in memory. That store forgets an expired one only when its browser comes back, so the ones
// nobody comes back to are cleared every hour (all() drops every expired one).
const session_store = new session.MemoryStore()
setInterval(() => session_store.all(() => {}), 60 * 60 * 1000).unref()
admin_sessions.init(session_store) // the admin's unlocked panel ends with its sign-in
const sessionMiddleware = session({
  key: 'session_id',
  store: session_store,
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto', // Secure flag whenever the request came over https
    maxAge: 12 * 60 * 60 * 1000 // 12 hours
  }
});
app.use(sessionMiddleware);

// 4. Initialize Passport
app.use(passport.initialize());
app.use(passport.session());

// The browser socket gets the same session, so "who is this" comes from the signed-in session and not from
// whatever steamid the page sends (service/socket.js)
io.engine.use(sessionMiddleware);
io.engine.use(passport.initialize());
io.engine.use(passport.session());

// WordPress-style admin bar on every page for the admin's Steam account (partials/admin_bar.ejs). The panel itself
// still needs the admin password (/login); until then the bar offers to unlock it.
app.use(async (req, res, next) => {
  if (!req.user?.steamid || !process.env.ADMIN_STEAMID || req.user.steamid !== process.env.ADMIN_STEAMID) return next()
  const unlocked = mw.has_admin_session(req)
  res.locals.admin_bar = { unlocked, until: unlocked ? Number(req.session.admin_until) : 0, tickets_open: null }
  // open tickets for the Tickets link, on pages only (not on API calls)
  if (unlocked && process.db_status?.connected === true && req.method == 'GET' && !req.path.startsWith('/api/') && req.accepts('html')) {
    res.locals.admin_bar.tickets_open = await ticket_model.countDocuments({ status: 'open' }).catch(() => null)
  }
  next()
})

// The look of the page: the theme the visitor picked in the menu (td_theme cookie), or the site's own (the TF2 event
// look, service/season.js). GET /theme/<choice> saves a choice and goes back to the page it was picked on.
app.get('/theme/:choice', (req, res) => {
  const choice = req.params.choice
  if (!seasons.CHOICES.includes(choice)) return res.status(404).send('Not found')
  if (choice == 'auto') res.clearCookie(seasons.THEME_COOKIE, { path: '/' })
  else res.cookie(seasons.THEME_COOKIE, choice, seasons.THEME_COOKIE_OPTIONS)
  // back to the same page on this site (only its path, never another site)
  let back = '/'
  try {
    const from = new URL(req.get('referer') || '')
    if (from.host == req.get('host') && /^\/(?![\/\\])/.test(from.pathname)) back = from.pathname + from.search
  } catch (e) {}
  res.set('X-Robots-Tag', 'noindex')
  res.redirect(303, back)
})
app.locals.season_class = ''
app.locals.look_class = 'lamplight'
app.locals.theme = 'auto'
app.locals.theme_choices = seasons.CHOICES // the theme menus (views/partials/nav.ejs, footer.ejs): auto, off, midnight, white, nebula, seasons
app.locals.news_key = () => site_news.live()?.key || '' // the newest feature for the news window (footer.ejs, public/js/welcome.js)
app.locals.assistant_on = () => assistant.enabled() // the chat helper's button (footer.ejs -> partials/assistant.ejs)
// the admin pages are made for the dark looks: a visitor who picked White sees them in the normal look
const DARK_ONLY_PAGES = /^\/(?:[a-z]{2}\/)?(?:admin|login)(?:\/|$)/
app.use((req, res, next) => {
  res.locals.theme = seasons.theme_choice(req)
  res.locals.season_class = seasons.body_class(res.locals.theme) // '' = the normal look, else season-summer / -halloween / -smissmas, theme-midnight / -white / -nebula
  if (res.locals.season_class == 'theme-white' && DARK_ONLY_PAGES.test(req.path)) { res.locals.season_class = '' }
  // the site's own colours (scss/partials/_lamplight.scss): the normal look, and Smissmas on top of it
  res.locals.look_class = ['', 'season-smissmas'].includes(res.locals.season_class) ? 'lamplight' : ''
  next()
})

// 5. Language (/de/..., /cs/... -> see i18n.js), then SEO data for the page
app.use(i18n.middleware)
app.use(markdown.middleware(fn.site_url)) // pages in Markdown for AI agents (Accept: text/markdown), Link header
app.use((req, res, next) => {
  const page_path = fn.clean_path(req.path)
  res.locals.page_path = page_path
  res.locals.canonical = fn.canonical_url(page_path, req.lang)
  // account/admin/trade-offer pages are kept out of search results
  res.locals.noindex = /^\/(profile|admin|login|support|buy|auth|logout|get_userDB_)(\/|$)/.test(page_path)
  res.locals.login_error = req.query.login_error === 'true' // the Steam sign-in failed (app.js /auth/steam, /get_userDB_)
  next()
})

// A signed-in user without a trade URL gets the trade URL window over every page until they save their own
// (views/partials/trade_url_modal.ejs, public/js/welcome.js); their inventory doesn't load until then (api/routes/user.js).
// needs_trade_url: false, or { accountid, name } for the window (it checks a pasted URL is this account's own).
app.use((req, res, next) => {
  const steamid = req.user?.steamid
  res.locals.needs_trade_url = steamid && !req.path.startsWith('/api/') &&
    !trade_url.is_set(req.cookies?.[`td_${steamid}`]?.user?.tradelink) &&
    !trade_url.FREE_PAGES.test(res.locals.page_path || req.path)
    ? { accountid: trade_url.account_of(steamid), name: String(req.user.personaname || '') }
    : false
  next()
})

// 6. The overall rate limit (after the language, so the "too many requests" page is in the visitor's language).
// Search engine and AI crawlers skip it, and the API's limits too (service/crawlers.js checks their addresses).
app.use(crawlers.middleware)
app.use(allRequestsLimiter)

Date.prototype.toUnixTime = function() { return this.getTime()/1000|0 };
Date.time = function() { return new Date().toUnixTime(); }

process.db_status = { connected: false } ;
const bots_state = {
  trading: false,
  ready: 0,
  total: 0
}

export const fp_data = {
  items: NaN,
  trades: NaN,
  bots: []
}

export const key_price = {metal: null, usd: null, updated: 0};

import { trade_model } from './model/Trade.js';


const connectDB = async () => {
  try {
    mongoose.connect(process.env.DB_CONNECTION, 
      {useNewUrlParser: true, useUnifiedTopology: true, useCreateIndex: true, server: {
        socketOptions: {
          socketTimeoutMS: 0,
          connectionTimeout: 0
        }
      }},
      async(err) => {
        if (err) {
          console.log('Failed to connect to DB:', err.message)
          return
        }
        console.log('connected to DB')
        fn.setup_cache();
        settings.load().catch((e) => console.log('Failed to load site settings', e.message));
        assistant.load().catch((e) => console.log('Chat helper: settings not loaded:', e.message)); // the chat helper (Admin -> Chat helper)
        giveaways.refresh_state().catch((e) => console.log('Failed to load giveaways', e.message));
        translate.sweep().catch((e) => console.log('translate: start failed', e.message)); // AI translations still missing

        item_model.createIndexes({ bp_sku: 1 }).then(() => {
          console.log('Item model indexes created successfully.');
        }).catch((error) => {
          console.error('Error creating Item model indexes:', error);
        });

        trade_model.createIndexes({ partnerSteamID: 1, timestamp: -1 }).then(() => {
          console.log('Trade model indexes created successfully.');
        }).catch((error) => {
          console.error('Error creating Trade model indexes:', error);
        });

        await pure_model.findOne({name: "Mann Co. Supply Crate Key"}).then((pure) => {
          if(pure){
            key_price.metal = pure.value_raw;
            key_price.updated = Date.now();
          }        
        }).catch(() => {
          console.log('Failed to get pure value from DB')
        })
      }
    );
  } catch (err) {
    console.log('Failed to connected to DB')
  }
  
  async function findMatchingMarketItems() {
    try {
      fetch(new URL(`https://api.steamapis.com/market/items/440?api_key=${process.env.API_KEY_STEAM_APIS}`))
        .then((res) => {  
          return res.json()
        })
        .then(async (jsonResponse) => {
          const marketItems = jsonResponse?.data || []

          const steamSkuSet = new Map(); // Using a Set for fast lookups
          const operations = []
  
          console.log("Fetching documents using cursor...");
      
          // Step 1: Use a cursor to process documents in chunks
          const cursor = Instance.find({}, { steam_sku: 1, _id: 0 }).lean().cursor();
      
          for await (const doc of cursor) {
            if (doc.steam_sku) {
              const obj = await marketItems.find(i => i.market_hash_name == doc?.steam_sku)
              if(obj && !steamSkuSet.has(doc?.steam_sku)){
                steamSkuSet.set(doc.steam_sku, obj?.nameID ? obj.nameID:'false');
                operations.push({ updateMany: {
                  filter: { steam_sku: doc?.steam_sku },
                  update: { $set: { "nameid": obj?.nameID ? obj.nameID:'false' } }
                } })
              }
            }
          }
      
          console.log(`Extracted ${steamSkuSet.size} unique steam_sku values.`);

          Instance.bulkWrite(operations).then((res) => {
            console.log(`Updated all nameids`);
          }).catch((e) => {
            console.log(e);
          })
        })
    } catch (error) {
      console.error('Error processing documents:', error);
    }
  }

  // findMatchingMarketItems()

  function handleError(mongoError) {
    // check error reason, increment counters, check if errors limit reached
    console.log(mongoError)
  }
  mongoose.connection.on('error', handleError);

  mongoose.connection.on('disconnected', () => { process.db_status = { connected: false } ;});
  mongoose.connection.on('reconnected', () => { process.db_status = { connected: true } });
  mongoose.connection.on('connected', () => {
    process.db_status = { connected: true }
    // the item list is read before the first visitor asks for /items, then the sitemap is built from it
    item_lists.refresh().then(() => sitemap.warm())
    news_times.record() // when the features on /news went live (service/news_times.js)
  });
}

const isItemserver = (handshake) => {
  if(handshake != undefined){
    if(handshake?.query?.server == 'item_servercdxd' && same_secret(handshake?.auth?.server_token, process.env.SERVER_TOKEN) && same_secret(handshake?.auth?.server_secret, process.env.SERVER_SECRET)){
      return true;
    } else {
      return false
    }
  } else {
    return false;
  }
}

const isBotserver = (handshake) => {
  if(handshake != undefined){
    if(handshake?.query?.server == 'bot_serverxdcd' && same_secret(handshake?.auth?.server_token, process.env.SERVER_TOKEN) && same_secret(handshake?.auth?.server_secret, process.env.SERVER_SECRET)){
      return true;
    } else {
      return false
    }
  } else {
    return false;
  }
}

const site_inventory = {
  time: Date.now(),
  status: "offline",
  bots: []
}

// if bot_server disconnects for more then 10 mins reset site_inventory and get bot inventories again

const user_sockets = new Map()
const trade_states = {
  "1": "error",
  "2": "sent",
  "3": "accepted",
  "4": "declined counter",
  "5": "declined expired",
  "6": "error wrong offer",
  "7": "declined",
  "8": "error missing items",
  "9": "pending",
  "10": "declined",
  "11": "declined trade hold"
}

global.key_price = {metal: 0, usd: '2.20'};

const global_stock_limits = {
  updated: 0,
  data: ["4"]
}

export { io, global_stock_limits }
const bptf_api = { status: false }

import User from './model/User.js'

import * as fn from './fn.js'
import * as mw from './mw.js'
import * as router from './routes/router.js'
import * as giveaways from './service/giveaway.js'
import * as translate from './service/translate.js'
import * as settings from './service/settings.js'
import * as i18n from './i18n.js'
import {item_model as Instance, item_model} from '../src/model/Item.js'

const Item_Server = {
  status: "offline",
  server: {}
};
const Bot_Server = {
  status: "offline",
  server: {}
};

const users = new Map();
const activeTrades = new Map();

global.tradesToday = 0;
global.itemsAvailable = 0;
global.botsRunning = 0;

const Giveaway = {
  active: false,
  item: undefined,
  entries: [],
  end: undefined
};

// on item trasnfer update global and bot inventory!

const trade_offers = new Map(); // on restart load from bots


app.use((req, res, next) => {
  const timeout = 60000; // 60 seconds

  // Set a timeout on the response object
  res.setTimeout(timeout, () => {
    console.warn(`Timed out after ${timeout / 1000} s: ${req.method} ${req.originalUrl}`) // shows which pages answer 504
    if (!res.headersSent) res.status(504).send({status: "error", message: 'Request timed out'});
  });

  next();
});

// bot list for the Bots page: asked from the bot server at most once a minute, everyone else gets the copy
const steambots_cache = { data: null, update: 0, pending: null }
const steambots_limiter = rateLimit({ windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false })
app.post('/get-steambots', steambots_limiter, async (req, res) => {
  if(steambots_cache.data && Date.now() - steambots_cache.update < 60 * 1000){
    return res.json({status: "ok", update: steambots_cache.update, steambots: steambots_cache.data})
  }
  if(!bot_socket.socket){ return res.json({status: "error", update: Date.now()}) }

  if(!steambots_cache.pending){
    steambots_cache.pending = new Promise((resolve) => {
      const socket = bot_socket.socket
      const done = (steambots) => { clearTimeout(timer); resolve(steambots ?? null) }
      const timer = setTimeout(() => { socket.off('res_steambots', done); resolve(null) }, 8000)
      socket.once('res_steambots', done)
      socket.emit('get_steambots')
    }).then((steambots) => {
      if(steambots){ steambots_cache.data = steambots; steambots_cache.update = Date.now() }
      return steambots
    }).finally(() => { steambots_cache.pending = null })
  }

  const steambots = await steambots_cache.pending
  if(res.headersSent){ return }
  if(steambots){ res.json({status: "ok", update: steambots_cache.update, steambots}) }
  else { res.json({status: "error", update: Date.now()}) }
})

/* app.use('/', (req, res, next) => {
  res.render('developm.ejs', fn.res_data(false, req.user, undefined, (req.__ ? req.__('title.development') : 'Website in development - TF2Deal.com'), {view: 'developm'}))
}) */

const update_server = () => {
  // update trade_offers (get from bots)
} 

// Middleware to check if the user is logged in
const checkAuth = (req, res, next) => {
  if (mw.has_admin_session(req)) {
    next();
  } else {
    res.redirect('/login');
  }
};

// constant-time password check, so the response time doesn't hint at how much of the password was right
const same_secret = (given, expected) => {
  if (typeof given != 'string' || typeof expected != 'string' || expected.length == 0) { return false }
  const a = crypto.createHash('sha256').update(given).digest()
  const b = crypto.createHash('sha256').update(expected).digest()
  return crypto.timingSafeEqual(a, b)
}
const login_limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  handler: (req, res) => res.redirect('/login?error=wait') }) // the login page says to wait instead of a bare 429
if (!process.env.ADMIN_PASSWORD) console.warn('ADMIN_PASSWORD is missing in .env: the admin panel can\'t be unlocked.')
else if (process.env.ADMIN_PASSWORD.length < 12) console.warn('ADMIN_PASSWORD in .env is shorter than 12 characters: use a longer one, it guards the admin panel.')
const LOGIN_ERRORS = {
  wrong: "That password isn't right. Try again.",
  wait: 'Too many tries. Wait 15 minutes, then try again.',
}

update_server()
// run everyday at midnight

// Serve the login page
app.get('/login', mw.isLogged, mw.isAdmin, (req, res) => {
  if (mw.has_admin_session(req)) { return res.redirect('/admin') } // already unlocked
  const user_cookie = req.cookies[`td_${req.user.steamid}`];
  res.render('./admin/login', fn.res_data(true, req.user, user_cookie, 'Admin login - tf2deal.com', {
    view: 'admin_login',
    login_error: LOGIN_ERRORS[req.query.error] || '',
  }));
});

// Handle login form submission
app.post('/login', login_limiter, mw.isLogged, mw.isAdmin, (req, res) => {
  if (!mw.same_origin(req)) { return res.status(403).send('Forbidden') } // only the login page itself posts here
  const { password } = req.body;

  if (same_secret(password, process.env.ADMIN_PASSWORD)) {
    admin_sessions.unlock(req, Date.now() + mw.ADMIN_SESSION_MS);
    console.log(`admin: panel unlocked from ${req.ip} (${String(req.get('user-agent') || '').slice(0, 120)})`);
    res.clearCookie('authenticated'); // the old admin cookie isn't used any more
    res.redirect('/admin');
  } else {
    console.log(`admin: wrong admin password from ${req.ip}`);
    res.redirect('/login?error=wrong');
  }
});

// the admin bar's Lock: the panel asks for the password again, and every Steam / Chrome window opened from it as a
// bot closes (service/admin_sessions.js). The Steam sign-in on the site stays.
app.post('/admin/lock', mw.isLogged, (req, res) => {
  if (!mw.same_origin(req)) { return res.status(403).send('Forbidden') }
  admin_sessions.end_request(req, 'locked');
  res.redirect('/');
});

app.get('/', mw.curPath, router.home);
app.get('/trade', mw.curPath, router.trade);
app.get('/items', mw.curPath, router.items);
app.get('/items/:item', mw.curPath, router.item_page);
app.get('/buy/:itemid', mw.curPath, router.buy_link);

app.get('/giveaway', mw.curPath, router.giveaway);
app.get('/giveaway/:number(\\d+)', mw.curPath, router.giveaway); // one giveaway's own page: the link its Share button gives
app.get(/^\/og\/giveaway-(\d{1,9})\.png$/, router.giveaway_card); // its share picture (service/giveaway_og.js)
app.get('/blog', mw.curPath, router.blog);
app.get('/blog/:slug', mw.curPath, router.blog_page);
app.get('/about', mw.curPath, router.about);
app.get('/keys', mw.curPath, router.keys); // key banking: keys for metal with a bank bot (service/key_bank.js)
app.get('/news', mw.curPath, router.news); // the updates page: every feature of service/news.js
app.get('/terms-of-service', router.terms_of_service);
app.get('/cookies', router.cookies);
app.get('/support', mw.curPath, mw.isLogged, router.create_ticket);
// app.get('/premium', view_limiter, mw.curPath, router.premium); 
app.get('/updates', mw.curPath, router.updates);
app.get('/posts', mw.curPath, router.posts);

app.use('/profile', profileRoute)
app.use('/api', api);

import { router as adminRouter } from './routes/admin.js'
import { pure_model } from './model/Pure.js';
app.use('/admin', checkAuth, adminRouter);


app.get('/get_userDB_', mw.isLogged, async (req, res) => {
  if(req.cookies[`td_${req.user.steamid}`] == undefined ){
    update_cookie(req, res)
  } 
  else {
    if(req.cookies[`td_${req.user.steamid}`].hasOwnProperty('update')){
      if(Number(req.cookies[`td_${req.user.steamid}`].update) > Date.now()){
        res.redirect(req.cookies['td_current_url'] || '/trade')
      } else {
        update_cookie(req, res)
      }
    } else {
      update_cookie(req, res)
    }
  }

  async function update_cookie(req, res){
    await User.findOne({steamid: req.user.steamid}).then((user) => {
      /* req.user.data = user; */
      if(user == null){
        let saveUser = new User({
          steamid: req.user.steamid,
          firstlogin: Date.now()
        })
  
        saveUser.save().then(() => {
          const tradeOffer = (trade_offers.get(req.user.steamid) == undefined) ? {}:{id: trade_offers.get(req.user.steamid).id}
          const cookie = fn.user_cookie(req.user.steamid, saveUser, tradeOffer)
          res.cookie(cookie.name, cookie.value, cookie.setting).redirect(req.cookies['td_current_url'] || '/') // the page asks for the trade URL itself
        }).catch((error) => {
          console.log(`Sign-in: new user ${req.user.steamid} not saved:`, error?.message || error)
          res.redirect('/logout?login_error=true')
        })
      } else {
        const tradeOffer = (trade_offers.get(req.user.steamid) == undefined) ? {}:{id: trade_offers.get(req.user.steamid).id}
        const cookie = fn.user_cookie(req.user.steamid, user, tradeOffer)
        res.cookie(cookie.name, cookie.value, cookie.setting).redirect(req.cookies['td_current_url'] || '/trade')
      }
    }).catch((error) => {
      console.log(`Sign-in: user ${req.user.steamid} not read:`, error?.message || error)
      res.redirect('/logout?login_error=true')
    })
  }
})

app.get(/^\/auth\/steam(\/return)?$/, passport.authenticate('steam', {
  failureRedirect: '/',
}), (req, res) => {
  res.redirect('/get_userDB_');
}, (err, req, res, next) => {
  // Steam didn't answer, the Steam API key was refused, the sign-in link was opened twice (back button), ...: the
  // reason goes to the log and the visitor gets "sign-in didn't work, try again" instead of an error page
  console.log(`Steam sign-in failed on ${req.path}:`, err?.message || err, err?.openidError?.message || err?.openidError || '')
  res.redirect('/logout?login_error=true')
});

app.get('/logout', (req, res, next) => {
  admin_sessions.end_request(req, 'logout'); // the admin panel and every window opened from it as a bot end too
  req.logout(function(err) {
    if (err) { return next(err); }
    let login_error = (req.query['login_error'] == 'true') ? '?login_error=true':'' 
    res.redirect('/' + login_error);
  });
});

/* handling wrong paths */
app.use((req, res, next) => {
  if(req.user){
    const user_cookie = req.cookies[`td_${req.user.steamid}`];
    res.status(404).render('404', fn.res_data(true, req.user, user_cookie, (req.__ ? req.__('title.not_found') : '404 - Not found - TF2deal.com')))
  } else {
    res.status(404).render('404', fn.res_data(false, req.user, undefined, (req.__ ? req.__('title.not_found') : '404 - Not found - TF2deal.com')))
  }
})

let date = new Date().getDate();
let updating_items = false;
let sitemap_updated = new Date(Date.now()).toLocaleDateString();
let translations_checked = Date.now(); // AI translations: retry failed ones every hour (service/translate.js)

setInterval(async () => {
  if(key_price.updated <= Date.now() - 60*60*1000){
    await pure_model.findOne({name: "Mann Co. Supply Crate Key"}).then((pure) => {
          if(pure){
            key_price.metal = pure.value_raw;
            key_price.updated = Date.now();
          }        
        }).catch(() => {
          console.log('Failed to get pure value from DB')
        })
  }

  if(process.db_status.connected == true && sitemap_updated != new Date(Date.now()).toLocaleDateString()){
    sitemap_updated = new Date(Date.now()).toLocaleDateString();
    await item_model.bulkWrite([
        { updateMany: {
            filter: { "status": { $in: [1, 2] }, "type": { $not: /warpaint|skin/i }, $expr: { $lte: [ "$updated", Date.now() - 7*24*60*60*1000 ] }},
            update: { $set: { status: 0, buy: 0 } }
        } },
        { updateMany: {
            filter: { "status": { $in: [1, 2] }, "type": /warpaint|skin/i, $expr: { $lte: [ "$updated", Date.now() - 31*24*60*60*1000 ] }},
            update: { $set: { status: 0, buy: 0 } }
        } }
    ])

    await item_lists.refresh() // items that went inactive leave the list and the search suggestions now
    sitemap.clear()
  }

  // ends giveaways whose time is up and draws the winners
  if(process.db_status.connected == true){
    await giveaways.finish_due().catch((e) => console.log('Failed to finish giveaways', e.message))
  }

  if(process.db_status.connected == true && translations_checked <= Date.now() - 60*60*1000){
    translations_checked = Date.now();
    translate.sweep({ quiet: true }).catch((e) => console.log('translate: retry failed', e.message));
  }

  if(item_socket.socket){
    item_socket.socket.emit('get_status')
  }

  if(bot_socket.socket){
    bot_socket.socket.emit('get_active_trades')
  }

  season = seasons.body_class(); // TF2 event look (service/season.js)
}, 60 * 1000);

seasons.start(); // reads this year's TF2 event dates from teamfortress.com
inventory_value.start(); // Admin -> Inventory value: what the bots hold, measured every 15 minutes
flips.start(); // Admin -> Flips: each copy the bots sold against what they paid for it, every 2 minutes
copy_details.start(); // remembers the details (paint, spells, parts, killstreaker) of the bots' copies for finished trades
kit_pictures.start(); // the Kit each Kit Fabricator makes, as a small picture on the fabricator's (service/kit_pictures.js)
effect_pictures.start(); // stores backpack.tf's unusual effect pictures on the site (service/effect_pictures.js)
memory.start(); // gives memory the site no longer uses back to the server (service/memory.js)
item_lists.start(); // stock counts on /items between full reads of the item list (service/item_lists.js stock pass)
crawlers.start(); // reads the crawlers' published address lists, then once a day (service/crawlers.js)
news_times.start(); // writes down when each feature on /news went live
sitemap.start(); // the sitemap follows the items traded now: built again when the item list changes (service/sitemap.js)

app.use((err, req, res, next) => {
  console.log(`Error on ${req.method} ${req.originalUrl}:`, err) // the address, so a 500 can be traced back to a page
  if (res.headersSent) return next(err)
  if (req.xhr) return res.status(500).send({ status: "error", error: 'Something failed!' })
  res.status(500)
  const title = req.__ ? req.__('title.error') : 'Error - TF2Deal.com'
  let data
  try {
    data = req.user
      ? fn.res_data(true, req.user, req.cookies?.[`td_${req.user.steamid}`], title, {view: 'error'})
      : fn.res_data(false, undefined, undefined, title, {view: 'error'})
  } catch (data_error) {
    data = null
    console.log('Error page data failed:', data_error)
  }
  // if the error page itself can't be drawn, a line of text instead of a second error
  const plain = () => res.type('text/plain').send('Something went wrong on TF2Deal.com. Please go back and try again.')
  if (!data) return plain()
  res.render('error.ejs', data, (render_error, html) => {
    if (render_error) {
      console.log('Error page failed:', render_error)
      return plain()
    }
    res.send(html)
  })
})

export {
  bots_state,
  activeTrades,
  trade_offers as offers,
  Bot_Server as bot_server,
  Giveaway as giveaway,
  users,
  mongoose,
  site_inventory,
  season,
  bptf_api
}

connectDB().then(() => {
  createSocket(io)
  server.listen(process.env.PORT || PORT, () => console.log(`running on URL localhost:${PORT}`)); 
})