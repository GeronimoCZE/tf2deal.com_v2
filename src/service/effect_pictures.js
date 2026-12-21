// Unusual effect pictures, served by the site itself: /img/particles/<effect id>_<size>x<size>.png (94, 188 or 380)
//
// backpack.tf draws them and offers them for other projects to use, with a credit link to backpack.tf (the footer's
// "Particles used from backpack.tf"); it asks projects to download them rather than load them from its servers, "to
// offset bandwidth costs" (backpack.tf/developer/particles). Pages used to load them from backpack.tf on every view:
// api.backpack.tf/images/... now only redirects to backpack.tf, and backpack.tf can answer another site's picture
// request with a Cloudflare check sent with "Cross-Origin-Resource-Policy: same-origin", which browsers refuse to show.
// Unusual cards and tiles lost their effect (Nikolas, 2026-12-21).
//
// So the site keeps its own copy of each picture:
//   1. a stored copy is served from EFFECTS_DIR (default <site folder>/cache/effects, which .gitignore leaves out, so
//      `git pull` keeps it), cached by browsers for a month;
//   2. a picture the site hasn't got yet is fetched from backpack.tf by the server, once, and stored;
//   3. while the server can't get pictures from backpack.tf (blocked, down), the address sends the browser to
//      backpack.tf's own address, as pages did before, and the server tries again after BLOCKED_PAUSE.
// After the start, and every 6 hours, the server fetches the small picture of every effect in the item database that
// it hasn't got, one at a time, and logs how it went ("Effect pictures: 212 stored, 5 fetched now").
// Pictures can also be put in the folder by hand, named as above (docs/EFFECT_PICTURES.md).
//
// Pages name the addresses with effect_pic / effect_bg (src/fn.js on the server, public/js/plugins/trade.js in the
// browser). The address keeps "particles": scss/partials/_quality.scss tells unusual tiles by it.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import fetch from 'node-fetch'

import { item_model } from '../model/Item.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SITE_ROOT = path.resolve(HERE, '../..')

export const SIZES = [94, 188, 380]
const FILE_NAME = /^([1-9]\d{0,4})_(94|188|380)x\2\.png$/ // "13_94x94.png"
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MAX_BYTES = 2 * 1024 * 1024
const FETCH_TIMEOUT = 10 * 1000
const AT_ONCE = 3 // fetches from backpack.tf at the same time
const BLOCKED_PAUSE = 30 * 60 * 1000 // backpack.tf refused the server: no more tries for this long
const NOT_THERE_PAUSE = 24 * 60 * 60 * 1000 // backpack.tf has no such picture: asked again after this
const FILL_EVERY = 6 * 60 * 60 * 1000
const FILL_DELAY = 30 * 1000 // the first fill waits for the site to start
const FILL_GAP = 400 // between two fetches of a fill

export const dir = () => path.resolve(process.env.EFFECTS_DIR || path.join(SITE_ROOT, 'cache', 'effects'))
export const file_name = (id, size = 94) => `${id}_${size}x${size}.png`
export const source = (id, size = 94) => `https://backpack.tf/images/440/particles/${file_name(id, size)}`

const site_host = () => {
  try { return new URL(process.env.SITE_URL || 'https://tf2deal.com').host } catch (error) { return 'tf2deal.com' }
}
const USER_AGENT = () => `TF2Deal.com effect pictures (+https://${site_host()})`

const state = {
  stored: 0,          // pictures in the folder after the last fill
  fetched: 0,         // fetched from backpack.tf since the start
  blocked_until: 0,   // while backpack.tf refuses the server
  blocked_reason: '', // what it answered
  last_fill: 0,
  last_logged: 0,
  refusal_logged: 0
}
const not_there = new Map() // file name -> when backpack.tf said it has no such picture
const running = new Map()   // file name -> promise of the fetch
const waiting = []          // fetches waiting for a free slot
let active = 0

const blocked = () => Date.now() < state.blocked_until
const stored = (name) => fs.existsSync(path.join(dir(), name))

// one slot of AT_ONCE
const slot = () => new Promise((resolve) => {
  if (active < AT_ONCE) { active++; return resolve() }
  waiting.push(resolve)
})
const free = () => {
  const next = waiting.shift()
  if (next) next()
  else active--
}

// backpack.tf's picture, as a PNG buffer; { missing } when it has none, { refused } when it didn't give it
const download = async (id, size) => {
  const res = await fetch(source(id, size), {
    timeout: FETCH_TIMEOUT,
    size: MAX_BYTES,
    headers: { 'User-Agent': USER_AGENT(), Accept: 'image/png,image/*;q=0.8' }
  })
  if (res.status == 404 || res.status == 410) return { missing: true }
  if (!res.ok) return { refused: `HTTP ${res.status}${res.headers.get('cf-mitigated') ? ' (a Cloudflare check)' : ''}` }
  const buf = await res.buffer()
  if (buf.length < PNG.length || !buf.subarray(0, PNG.length).equals(PNG)) return { refused: `not a picture (${res.headers.get('content-type') || 'no type'})` }
  return { buf }
}

const save = async (name, buf) => {
  await fs.promises.mkdir(dir(), { recursive: true })
  const target = path.join(dir(), name)
  const temp = `${target}.${process.pid}.tmp`
  await fs.promises.writeFile(temp, buf)
  await fs.promises.rename(temp, target)
}

/** Fetches a picture the site hasn't got from backpack.tf and stores it. true when the site has it now. */
export const fetch_one = async (id, size = 94) => {
  const name = file_name(id, size)
  if (!FILE_NAME.test(name)) return false
  if (stored(name)) return true
  if (blocked()) return false
  const gone = not_there.get(name)
  if (gone && Date.now() - gone < NOT_THERE_PAUSE) return false
  if (running.has(name)) return running.get(name)

  const job = (async () => {
    await slot()
    try {
      if (stored(name)) return true
      if (blocked()) return false
      const got = await download(id, size)
      if (got.missing) { not_there.set(name, Date.now()); return false }
      if (got.refused) { refuse(got.refused); return false }
      await save(name, got.buf)
      state.fetched++
      return true
    } catch (error) {
      refuse(error?.type == 'max-size' ? 'a picture too big' : (error?.message || String(error)))
      return false
    } finally {
      free()
    }
  })().finally(() => running.delete(name))
  running.set(name, job)
  return job
}

// backpack.tf didn't give the server a picture: pages link to backpack.tf's own address for a while
const refuse = (reason) => {
  if (!blocked() && Date.now() - state.refusal_logged > FILL_EVERY) { // in the log once every 6 hours at most
    state.refusal_logged = Date.now()
    console.log(`Effect pictures: backpack.tf didn't give the server a picture (${reason}). Pages use backpack.tf's own address for ${BLOCKED_PAUSE / 60000} minutes; pictures can also be put in ${dir()} by hand (docs/EFFECT_PICTURES.md).`)
  }
  state.blocked_until = Date.now() + BLOCKED_PAUSE
  state.blocked_reason = reason
}

/** GET /img/particles/:file: the stored picture; else fetched now; else backpack.tf's own address. */
export const handler = async (req, res, next) => {
  const match = FILE_NAME.exec(String(req.params.file || ''))
  if (!match) return next()
  const id = Number(match[1]), size = Number(match[2])
  const name = file_name(id, size)
  try {
    if (stored(name) || await fetch_one(id, size)) {
      return res.sendFile(name, { root: dir(), maxAge: '30d', dotfiles: 'deny' })
    }
  } catch (error) {
    // falls through to backpack.tf's address
  }
  const gone = not_there.get(name)
  if (gone && Date.now() - gone < NOT_THERE_PAUSE) {
    res.setHeader('Cache-Control', 'public, max-age=3600')
    return res.status(404).end()
  }
  // not on the site (yet): backpack.tf's address, never kept, so the stored copy is used as soon as there is one
  res.setHeader('Cache-Control', 'no-store')
  return res.redirect(302, source(id, size))
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let filling = false

/** Fetches the small picture of every effect in the item database that the site hasn't got. */
export const fill = async () => {
  if (filling) return
  filling = true
  try {
    const ids = (await item_model.distinct('effectID', { effectID: { $gt: 0 } }).maxTimeMS(60 * 1000))
      .map(Number).filter((id) => Number.isInteger(id) && id > 0 && id < 100000)
    let fetched = 0, missing = 0
    for (const id of ids) {
      if (stored(file_name(id))) continue
      if (blocked()) { missing++; continue }
      if (await fetch_one(id)) fetched++
      else missing++
      await sleep(FILL_GAP)
    }
    state.stored = (await fs.promises.readdir(dir()).catch(() => [])).filter((name) => FILE_NAME.test(name)).length
    state.last_fill = Date.now()
    if (fetched || missing || !state.last_logged) {
      console.log(`Effect pictures: ${state.stored} stored, ${fetched} fetched from backpack.tf now${missing ? `, ${missing} of the item database's ${ids.length} effects still missing${blocked() ? ` (backpack.tf: ${state.blocked_reason})` : ''}` : ''}`)
      state.last_logged = Date.now()
    }
  } catch (error) {
    console.log(`Effect pictures: the effects of the item database not read: ${error?.message || error}`)
  } finally {
    filling = false
  }
}

export const start = () => {
  setTimeout(fill, FILL_DELAY).unref?.()
  setInterval(fill, FILL_EVERY).unref?.()
}

export const status = () => ({ ...state, blocked: blocked(), dir: dir() })
