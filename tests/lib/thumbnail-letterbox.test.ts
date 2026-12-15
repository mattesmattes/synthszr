import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  adaptPromptForAspectRatio,
  trimLetterboxBars,
  cropAndResizeToSquare,
} from '@/lib/gemini/image-generator'

async function makeLetterboxedPng(options: {
  width: number
  height: number
  topBar: number
  bottomBar: number
  noisyBars?: boolean
  contentColor?: { r: number; g: number; b: number }
}): Promise<Buffer> {
  const {
    width,
    height,
    topBar,
    bottomBar,
    noisyBars = false,
    contentColor = { r: 210, g: 210, b: 210 },
  } = options

  const channels = 3
  const raw = Buffer.alloc(width * height * channels)

  for (let y = 0; y < height; y++) {
    const inBar = y < topBar || y >= height - bottomBar
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels
      if (inBar) {
        if (noisyBars) {
          // Simulates JPEG/AI dark border noise (0–15) plus ~1.5% faint compression specks
          const isSpeck = (x * 31 + y * 17) % 67 === 0
          const val = isSpeck ? 40 : (x * 7 + y * 13) % 14
          raw[idx] = val
          raw[idx + 1] = val
          raw[idx + 2] = val
        } else {
          raw[idx] = 0
          raw[idx + 1] = 0
          raw[idx + 2] = 0
        }
      } else {
        // Textured content strip so normalise() in cropAndResizeToSquare works predictably
        const wave = ((x + y) % 2) === 0 ? 0 : 25
        raw[idx] = Math.min(255, contentColor.r + wave)
        raw[idx + 1] = Math.min(255, contentColor.g - wave)
        raw[idx + 2] = contentColor.b
      }
    }
  }

  return sharp(raw, { raw: { width, height, channels } }).png().toBuffer()
}

describe('adaptPromptForAspectRatio', () => {
  it('replaces single-line DB 21:9 widescreen format with full-bleed 1:1 instructions for square thumbnails', () => {
    const dbPrompt = `Create a hyper-photorealistic image.\n\nSTORY:{newsText}\n\n  IMAGE FORMAT: Widescreen 21:9 aspect ratio (ultrawide/cinematic).`
    const adapted = adaptPromptForAspectRatio(dbPrompt, 'square')

    expect(adapted).not.toMatch(/21:9|ultrawide/i)
    expect(adapted).toContain('Full-bleed 1:1 square composition')
    expect(adapted).toContain('NO black bars, NO letterboxing')
    expect(adapted).toContain('STORY:{newsText}')
  })

  it('replaces multi-line bullet IMAGE FORMAT block while keeping NEWS TEXT section', () => {
    const defaultPrompt = `STYLE:\n- High contrast\n\nIMAGE FORMAT:\n- Generate the image in widescreen format with 21:9 aspect ratio (ultrawide/cinematic)\n- Width should be approximately 2.3x the height\n- Horizontal, panoramic composition\n\nNEWS TEXT (for visual inspiration only):\n{newsText}`
    const adapted = adaptPromptForAspectRatio(defaultPrompt, 'square')

    expect(adapted).not.toMatch(/21:9|2\.3x|panoramic/i)
    expect(adapted).toContain('Full-bleed 1:1 square composition')
    expect(adapted).toContain('NEWS TEXT (for visual inspiration only):\n{newsText}')
  })

  it('appends full-bleed 1:1 instructions when prompt has no IMAGE FORMAT header', () => {
    const customPrompt = 'Marble statues fighting.\nSTORY:{newsText}'
    const adapted = adaptPromptForAspectRatio(customPrompt, 'square')

    expect(adapted).toContain('Marble statues fighting.\nSTORY:{newsText}')
    expect(adapted).toContain('IMAGE FORMAT: Full-bleed 1:1 square composition')
  })

  it('leaves prompt unchanged for landscape covers', () => {
    const dbPrompt = `STORY:{newsText}\n\n  IMAGE FORMAT: Widescreen 21:9 aspect ratio (ultrawide/cinematic).`
    expect(adaptPromptForAspectRatio(dbPrompt, 'landscape')).toBe(dbPrompt)
  })
})

describe('trimLetterboxBars', () => {
  it('trims pure black 21:9 top/bottom letterbox bars inside a 1024x1024 square', async () => {
    const buf = await makeLetterboxedPng({
      width: 1024,
      height: 1024,
      topBar: 260,
      bottomBar: 260,
      noisyBars: false,
    })

    const result = await trimLetterboxBars(buf)
    expect(result.trimmed).toBe(true)
    expect(result.origWidth).toBe(1024)
    expect(result.origHeight).toBe(1024)
    expect(result.width).toBe(1024)
    // 1024 - 2*(260 + 2px safety inset) = 500
    expect(result.height).toBe(500)
  })

  it('trims noisy near-black letterbox bars with faint compression specks', async () => {
    const buf = await makeLetterboxedPng({
      width: 400,
      height: 400,
      topBar: 100,
      bottomBar: 100,
      noisyBars: true,
    })

    const result = await trimLetterboxBars(buf)
    expect(result.trimmed).toBe(true)
    expect(result.width).toBe(400)
    expect(result.height).toBeLessThanOrEqual(200)
    expect(result.height).toBeGreaterThanOrEqual(190)
  })

  it('leaves clean full-bleed dark/moody images untouched without re-encoding', async () => {
    const buf = await makeLetterboxedPng({
      width: 400,
      height: 400,
      topBar: 0,
      bottomBar: 0,
      contentColor: { r: 45, g: 45, b: 45 },
    })

    const result = await trimLetterboxBars(buf)
    expect(result.trimmed).toBe(false)
    expect(result.width).toBe(400)
    expect(result.height).toBe(400)
    expect(result.buffer).toBe(buf)
  })

  it('never over-crops a completely black image (guardrail)', async () => {
    const blackBuf = await sharp({
      create: { width: 400, height: 400, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .png()
      .toBuffer()

    const result = await trimLetterboxBars(blackBuf)
    expect(result.trimmed).toBe(false)
    expect(result.width).toBe(400)
    expect(result.height).toBe(400)
  })
})

describe('cropAndResizeToSquare', () => {
  it('removes noisy black letterboxes before cropping to 604x604 so top/bottom edges are not black', async () => {
    const buf = await makeLetterboxedPng({
      width: 400,
      height: 400,
      topBar: 100,
      bottomBar: 100,
      noisyBars: true,
      contentColor: { r: 190, g: 190, b: 190 },
    })

    const squaredBase64 = await cropAndResizeToSquare(buf.toString('base64'))
    const outBuf = Buffer.from(squaredBase64, 'base64')
    const { data, info } = await sharp(outBuf)
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true })

    expect(info.width).toBe(604)
    expect(info.height).toBe(604)

    let topRowSum = 0
    let bottomRowSum = 0
    for (let x = 0; x < info.width; x++) {
      topRowSum += data[x]
      bottomRowSum += data[(info.height - 1) * info.width + x]
    }
    const topMean = topRowSum / info.width
    const bottomMean = bottomRowSum / info.width

    expect(topMean).toBeGreaterThan(50)
    expect(bottomMean).toBeGreaterThan(50)
  })
})
