// Writes the app icons in public/ from favicon.svg: `pnpm icons` after the logo changes, then commit the PNGs.
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const dir = path.join(import.meta.dirname, '../public'), PAPER = '#F6F1E7' // --bg of the light theme
// `logo` is the logo's share of the width. A launcher may crop a maskable icon to a circle 80% wide, so its logo stays well inside; iOS paints transparent pixels black.
const icons = [
  { file: 'icon-192.png', size: 192, logo: 0.92 },
  { file: 'icon-512.png', size: 512, logo: 0.92 },
  { file: 'icon-maskable-512.png', size: 512, logo: 0.52, background: PAPER },
  { file: 'apple-touch-icon.png', size: 180, logo: 0.64, background: PAPER },
]
for (const { file, size, logo, background } of icons) {
  const width = Math.round(size * logo)
  const input = await sharp(path.join(dir, 'favicon.svg'), { density: (72 * width) / 48 }).resize({ width }).png().toBuffer() // the SVG is 48 wide
  const icon = sharp({ create: { width: size, height: size, channels: 4, background: background ?? '#0000' } }).composite([{ input }])
  await (background ? icon.removeAlpha() : icon).png({ compressionLevel: 9 }).toFile(path.join(dir, file))
}
// Android draws the badge in the status bar from its alpha channel alone: the logo's outline in one colour.
const outline = /<path[^>]*? d="([^"]+)"/.exec(fs.readFileSync(path.join(dir, 'favicon.svg'), 'utf8'))![1]
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="-3 -4 54 54"><path fill="#fff" d="${outline}"/></svg>`)).png({ compressionLevel: 9 }).toFile(path.join(dir, 'badge-96.png'))
