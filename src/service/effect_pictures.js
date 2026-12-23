// Unusual effect pictures, served by the site itself: /img/particles/<effect id>_<size>x<size>.png (94, 188 or 380)
//
// backpack.tf draws them and offers them "ready for use on your project", with a credit link to backpack.tf (the
// footer's "Particles used from backpack.tf"); backpack.tf/developer/particles. Since December 2026 browsers don't show backpack.tf's
// pictures inside other sites' pages: backpack.tf answers with "Cross-Origin-Resource-Policy: same-origin" (and a
// Cloudflare check for servers), so unusual cards showed no effect, also with backpack.tf's own address in the page
// (Nikolas, 2026-12-21). The site's server can't download them either: backpack.tf answers it with a Cloudflare check.
//
// So the admin's browser downloads them, once: Admin → Overview → "Unusual effect pictures" asks the admin extension
// (extension/background.js, it may read backpack.tf) for the pictures the site is missing and uploads them here
// (POST /api/admin/effect_pictures). They're kept in EFFECTS_DIR (default <site folder>/cache/effects, which .gitignore
// leaves out, so `git pull` keeps them) and served with a month of browser cache. A picture the site hasn't got sends
// the browser to backpack.tf's own address, which shows wherever backpack.tf allows it. docs/EFFECT_PICTURES.md.
//
// Pages name the addresses with effect_pic / effect_bg (src/fn.js on the server, public/js/plugins/trade.js in the
// browser). The address keeps "particles": scss/partials/_quality.scss tells unusual tiles by it.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

import { item_model } from '../model/Item.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SITE_ROOT = path.resolve(HERE, '../..')

export const FILE_NAME = /^([1-9]\d{0,4})_(94|188|380)x\2\.png$/ // "13_94x94.png"
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
export const MAX_BYTES = 2 * 1024 * 1024 // one picture
const MAX_UPLOAD = 60 // pictures in one upload
// the sizes pages use: 94 on cards and tiles, 188 on the item page's own picture; the home page's promo uses one 380
const PAGE_SIZES = [94, 188]
const ALSO = ['14_380x380.png']

export const dir = () => path.resolve(process.env.EFFECTS_DIR || path.join(SITE_ROOT, 'cache', 'effects'))
export const file_name = (id, size = 94) => `${id}_${size}x${size}.png`
export const source = (name) => `https://backpack.tf/images/440/particles/${name}`

const stored = (name) => fs.existsSync(path.join(dir(), name))

/** GET /img/particles/:file: the stored picture, else backpack.tf's own address */
export const handler = (req, res, next) => {
  const name = String(req.params.file || '')
  if (!FILE_NAME.test(name)) return next()
  if (stored(name)) return res.sendFile(name, { root: dir(), maxAge: '30d', dotfiles: 'deny' })
  // never kept, so the stored copy is used as soon as there is one
  res.setHeader('Cache-Control', 'no-store')
  return res.redirect(302, source(name))
}

/** the pictures pages ask for (every effect in the item database, in the sizes pages use) and which the site has */
export const summary = async () => {
  const ids = (await item_model.distinct('effectID', { effectID: { $gt: 0 } }).maxTimeMS(60 * 1000))
    .map(Number).filter((id) => Number.isInteger(id) && id > 0 && id < 100000).sort((a, b) => a - b)
  const wanted = [...ids.flatMap((id) => PAGE_SIZES.map((size) => file_name(id, size))), ...ALSO]
  const names = new Set((await fs.promises.readdir(dir()).catch(() => [])).filter((name) => FILE_NAME.test(name)))
  const missing = [...new Set(wanted)].filter((name) => !names.has(name))
  return { effects: ids.length, wanted: new Set(wanted).size, stored: names.size, missing, dir: dir() }
}

/** stores pictures the admin's browser downloaded from backpack.tf: [{ name, data (base64 PNG) }] */
export const save_many = async (pictures) => {
  if (!Array.isArray(pictures) || pictures.length > MAX_UPLOAD) return { status: 'error', message: `Send at most ${MAX_UPLOAD} pictures at once.` }
  await fs.promises.mkdir(dir(), { recursive: true })
  let saved = 0
  const rejected = []
  for (const picture of pictures) {
    const name = String(picture?.name || '')
    const buf = typeof picture?.data == 'string' && picture.data.length <= MAX_BYTES * 1.4 ? Buffer.from(picture.data, 'base64') : null
    if (!FILE_NAME.test(name) || !buf || buf.length < PNG.length || buf.length > MAX_BYTES || !buf.subarray(0, PNG.length).equals(PNG)) {
      rejected.push(name.slice(0, 40))
      continue
    }
    const target = path.join(dir(), name)
    const temp = `${target}.${process.pid}.tmp`
    await fs.promises.writeFile(temp, buf)
    await fs.promises.rename(temp, target)
    saved++
  }
  if (saved) console.log(`Effect pictures: ${saved} saved from the admin's browser`)
  return { status: 'ok', saved, rejected }
}
