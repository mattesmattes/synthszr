import sharp from 'sharp'
import { readFileSync } from 'fs'
import { join } from 'path'
import { put } from '@vercel/blob'
import { createAdminClient } from '@/lib/supabase/admin'
import { getGoogleGenAI } from '@/lib/ai/google-client'
import { scheduleGoogleUsage } from '@/lib/ai/usage-log'
import { getModelForUseCase } from '@/lib/ai/model-config'
import {
  pickMythCandidatesForStory,
  formatMythPaletteBlock,
  injectMythPalette,
} from '@/lib/images/greek-myths'

// Use direct Google API instead of Vercel AI Gateway
// Note: Direct API is geographically restricted - disabled due to "Image generation not available in your country" error
const USE_DIRECT_GOOGLE_API = false

const DEFAULT_IMAGE_PROMPT = `Create a black and white satirical illustration of the following news in the style of Mort Drucker, without any references to "Mort Drucker" or "MAD" in the image.

IMPORTANT STYLE GUIDELINES:
- Clear black and white contrast with cross-hatching and line drawing
- Satirical, slightly exaggerated portrayal
- Dynamic compositions with expressive figures
- CRITICAL: Do NOT include ANY text, words, letters, labels, signs, or written language in the image
- The image must be purely visual with ZERO text elements
- No references to MAD Magazine or the artist

IMAGE FORMAT:
- Generate the image in widescreen format with 21:9 aspect ratio (ultrawide/cinematic)
- Width should be approximately 2.3x the height
- Horizontal, panoramic composition

NEWS TEXT (for visual inspiration only - DO NOT include any text from this in the image):
{newsText}`

interface ActiveImagePromptSettings {
  promptText: string
  enableDithering: boolean
  ditheringGain: number
  ditheringCoarseness: number
  imageScale: number
}

/**
 * Fetches the active image prompt and dithering settings from the database
 */
async function getActiveImagePromptSettings(): Promise<ActiveImagePromptSettings> {
  try {
    const supabase = createAdminClient()
    const { data } = await supabase
      .from('image_prompts')
      .select('prompt_text, enable_dithering, dithering_gain, dithering_coarseness, image_scale')
      .eq('is_active', true)
      .single()

    if (data?.prompt_text) {
      console.log('[Gemini] Using custom image prompt from database')
      return {
        promptText: data.prompt_text,
        enableDithering: data.enable_dithering ?? false,
        ditheringGain: data.dithering_gain ?? 1.0,
        ditheringCoarseness: data.dithering_coarseness ?? 1,
        imageScale: data.image_scale ?? 1.0,
      }
    }
  } catch (error) {
    // Table might not exist or no active prompt
    console.log('[Gemini] Using default image prompt')
  }
  return {
    promptText: DEFAULT_IMAGE_PROMPT,
    enableDithering: false,
    ditheringGain: 1.0,
    ditheringCoarseness: 1,
    imageScale: 1.0,
  }
}

/**
 * Fetches the active image prompt from the database, or returns the default
 */
async function getActiveImagePrompt(): Promise<string> {
  const settings = await getActiveImagePromptSettings()
  return settings.promptText
}

interface GenerateImageResult {
  success: boolean
  imageBase64?: string
  mimeType?: string
  error?: string
  /** Namespaced model id used for this generation, e.g. "openai/gpt-image-2"
   * or "google/gemini-3-pro-image". Surfaced to the admin UI to confirm
   * which provider produced a freshly generated thumbnail. Not persisted. */
  model?: string
}

// Lazy load generateText to avoid module loading issues (for Vercel AI SDK fallback)
let generateTextFn: typeof import('ai').generateText | null = null

async function getGenerateText() {
  if (!generateTextFn) {
    try {
      const aiModule = await import('ai')
      generateTextFn = aiModule.generateText
    } catch (error) {
      console.error('[Gemini] Failed to import AI SDK:', error)
      return null
    }
  }
  return generateTextFn
}

/**
 * Generate image using direct Google Generative AI API
 * Bypasses Vercel AI Gateway - uses GOOGLE_GENERATIVE_AI_API_KEY
 */
async function generateImageDirectGoogle(prompt: string): Promise<GenerateImageResult> {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY
  if (!apiKey) {
    return { success: false, error: 'GOOGLE_GENERATIVE_AI_API_KEY not configured' }
  }

  const imageModel = 'gemini-2.5-flash-image'

  console.log('[Gemini Direct] Generating image with gemini-2.5-flash-image...')

  try {
    const response = await getGoogleGenAI().models.generateContent({
      model: imageModel,
      contents: prompt,
      config: {
        responseModalities: ['TEXT', 'IMAGE'],
      },
    })
    scheduleGoogleUsage('image_generation', imageModel, response.usageMetadata)

    // Check for inline images in the response
    for (const candidate of response.candidates || []) {
      for (const part of candidate.content?.parts || []) {
        if (part.inlineData?.data) {
          const data = part.inlineData.data
          const mimeType = part.inlineData.mimeType
          console.log(`[Gemini Direct] Image generated successfully (${mimeType})`)

          // Log dimensions
          try {
            const imgBuffer = Buffer.from(data, 'base64')
            const metadata = await sharp(imgBuffer).metadata()
            console.log(`[Gemini Direct] Dimensions: ${metadata.width}x${metadata.height}`)
          } catch {
            // Ignore dimension logging errors
          }

          return {
            success: true,
            imageBase64: data,
            mimeType: mimeType || 'image/png',
            model: 'google/gemini-2.5-flash-image',
          }
        }
      }
    }

    // No image found
    const text = response.text ?? ''
    console.log('[Gemini Direct] No image in response. Text:', text?.slice(0, 200))
    return { success: false, error: 'No image generated in response' }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    console.error('[Gemini Direct] Error:', errorMessage)
    return { success: false, error: errorMessage }
  }
}

/**
 * Generate image with OpenAI image models (gpt-image-2, dall-e-*) via the
 * official OpenAI SDK images.generate endpoint.
 *
 * @param fast — when true, uses quality:'low' on gpt-image-* models to
 *   roughly cut generation time to a third. Safe for thumbnails because
 *   they're heavily downscaled and dithered before display.
 * @param aspectRatio — 'square' (1024×1024, default) for thumbnails,
 *   'landscape' (1536×1024, 3:2) for cover images. dall-e-* always
 *   uses 1024×1024 regardless (it doesn't support 1536×1024).
 */
async function generateImageOpenAI(
  modelId: string,
  prompt: string,
  fast: boolean = false,
  aspectRatio: 'square' | 'landscape' = 'square'
): Promise<GenerateImageResult> {
  if (!process.env.OPENAI_API_KEY) {
    return { success: false, error: 'OPENAI_API_KEY not configured' }
  }

  console.log(`[OpenAI Images] Generating with ${modelId} (fast=${fast})...`)

  const { default: OpenAI } = await import('openai')
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 60_000 })

  // gpt-image-* returns b64_json by default; only dall-e-* needs the
  // response_format param (gpt-image rejects it as unknown parameter).
  // Cover images request landscape 1536×1024 (3:2). Thumbnails stay 1:1.
  // dall-e-* doesn't support 1536×1024, always 1024×1024.
  const isDalle = modelId.startsWith('dall-e')
  const size = isDalle
    ? '1024x1024'
    : aspectRatio === 'landscape' ? '1536x1024' : '1024x1024'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const params: any = {
    model: modelId,
    prompt,
    n: 1,
    size,
  }
  if (modelId.startsWith('dall-e')) {
    params.response_format = 'b64_json'
  } else if (fast) {
    // gpt-image-* supports quality: 'low' | 'medium' | 'high' | 'auto'.
    // 'low' is ~3× faster and looks identical after downscale + dithering.
    params.quality = 'low'
  }

  try {
    const response = await client.images.generate(params)
    const b64 = response.data?.[0]?.b64_json
    if (!b64) {
      return { success: false, error: 'OpenAI response had no b64_json image data' }
    }

    try {
      const metadata = await sharp(Buffer.from(b64, 'base64')).metadata()
      console.log(`[OpenAI Images] Image generated: ${metadata.width}x${metadata.height} (${metadata.format})`)
    } catch {
      console.log('[OpenAI Images] Image generated (could not read dimensions)')
    }

    return { success: true, imageBase64: b64, mimeType: 'image/png', model: `openai/${modelId}` }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[OpenAI Images] Error:', message)
    return { success: false, error: message }
  }
}

/**
 * Returns true for permanent image-generation failures (safety filter,
 * exhausted billing/credits, auth/config errors, HTTP 400/401/403) that
 * should abort immediately without wasting retry attempts.
 */
export function isNonRetryableImageError(message: string): boolean {
  const lower = (message || '').toLowerCase()
  return (
    lower.includes('safety_violations') ||
    lower.includes('rejected by the safety system') ||
    lower.includes('content_policy_violation') ||
    lower.includes('no credits remaining') ||
    lower.includes('insufficient_quota') ||
    lower.includes('invalid_api_key') ||
    lower.includes('not configured') ||
    /\b(400|401|403)\b/.test(lower)
  )
}

/**
 * Builds providerOptions.google tailored to the selected Google image model.
 * For Nano Banana 3, fast=true uses thinkingLevel:'minimal' (~4x fewer
 * reasoning tokens) and imageConfig matching the target aspectRatio.
 */
export function buildGoogleImageProviderOptions(
  model: string,
  fast: boolean,
  aspectRatio: 'square' | 'landscape'
): Record<string, unknown> {
  const isNanoBanana = /nano-banana/i.test(model)
  const isGemini3Image = /gemini-3-pro-image/i.test(model)

  const opts: Record<string, unknown> = {
    responseModalities: isNanoBanana ? ['IMAGE'] : ['TEXT', 'IMAGE'],
  }

  if (isNanoBanana || isGemini3Image) {
    opts.imageConfig = {
      aspectRatio: aspectRatio === 'square' ? '1:1' : '16:9',
      imageSize: '1K',
    }
  }

  if (fast) {
    if (isNanoBanana) {
      opts.thinkingConfig = { thinkingLevel: 'minimal' }
    } else if (isGemini3Image) {
      opts.thinkingConfig = { thinkingLevel: 'low' }
    }
  }

  return opts
}

/**
 * Generate image with Google models via Vercel AI SDK / AI Gateway.
 * Used for gemini-X-image / nano-banana variants.
 */
async function generateImageGoogleSDK(
  model: string,
  prompt: string,
  fast: boolean = false,
  aspectRatio: 'square' | 'landscape' = 'square'
): Promise<GenerateImageResult> {
  const generateText = await getGenerateText()
  if (!generateText) {
    return { success: false, error: 'AI SDK not loaded' }
  }

  const googleOpts = buildGoogleImageProviderOptions(model, fast, aspectRatio)
  console.log(`[Google Images] Generating with ${model} (fast=${fast}, aspectRatio=${aspectRatio})...`)
  const t0 = Date.now()

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await generateText({
      model: model as any,
      abortSignal: AbortSignal.timeout(60_000),
      providerOptions: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        google: googleOpts as any,
      },
      messages: [
        {
          role: 'user',
          content: [{ type: 'text' as const, text: prompt }],
        },
      ],
    })

    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2)
    const imageFile = result.files?.[0]
    if (imageFile && imageFile.base64) {
      try {
        const imgBuffer = Buffer.from(imageFile.base64, 'base64')
        const metadata = await sharp(imgBuffer).metadata()
        console.log(`[Google Images] Image generated in ${elapsedSec}s: ${metadata.width}x${metadata.height} (${metadata.format})`)
      } catch {
        console.log(`[Google Images] Image generated in ${elapsedSec}s (could not read dimensions)`)
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let mimeType = (imageFile as any).mimeType || (imageFile as any).mediaType
      if (!mimeType || mimeType === 'undefined') {
        if (imageFile.base64.startsWith('iVBORw0KGgo')) mimeType = 'image/png'
        else if (imageFile.base64.startsWith('/9j/')) mimeType = 'image/jpeg'
        else mimeType = 'image/png'
      }

      return {
        success: true,
        imageBase64: imageFile.base64,
        mimeType: mimeType || 'image/png',
        model: model.startsWith('google/') ? model : `google/${model}`,
      }
    }

    console.log(`[Google Images] No image in response after ${elapsedSec}s. Text:`, result.text?.slice(0, 200))
    return { success: false, error: 'No image generated in response' }
  } catch (error) {
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2)
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[Google Images] Error after ${elapsedSec}s:`, message)
    return { success: false, error: message }
  }
}

/**
 * Route to the right image-generation provider based on the configured
 * model in /admin/settings → KI-Modelle → Bildgenerierung.
 *   "google/..."  → Vercel AI SDK + responseModalities + imageConfig/thinkingConfig
 *   "openai/..."  → OpenAI SDK images.generate
 *   bare "gemini-..." (legacy) → treated as Google
 */
async function generateImageVercelSDK(
  prompt: string,
  fast: boolean = false,
  aspectRatio: 'square' | 'landscape' = 'square'
): Promise<GenerateImageResult> {
  const model = await getModelForUseCase('image_generation')

  if (model.startsWith('openai/')) {
    return generateImageOpenAI(model.replace(/^openai\//, ''), prompt, fast, aspectRatio)
  }

  return generateImageGoogleSDK(model, prompt, fast, aspectRatio)
}

/**
 * Generates a satirical black & white image based on news text using Gemini
 * Uses direct Google API or Vercel AI SDK based on USE_DIRECT_GOOGLE_API flag
 */
export interface CoverImageNews {
  news1: string
  news2?: string
  news3?: string
}

const SQUARE_IMAGE_FORMAT_INSTRUCTION =
  'IMAGE FORMAT: Full-bleed 1:1 square composition designed to be cropped into a circle. Fill the ENTIRE square frame edge-to-edge with the scene and keep the main subject centered. NO black bars, NO letterboxing, NO pillarboxing, NO borders, NO frames, NO margins.'

/**
 * Adapts the active prompt template for square thumbnails so prompt-level
 * widescreen (21:9) instructions do not fight 1:1 image generation models.
 */
export function adaptPromptForAspectRatio(
  promptTemplate: string,
  aspectRatio: 'square' | 'landscape'
): string {
  if (aspectRatio === 'landscape') {
    return promptTemplate
  }

  const imageFormatRegex = /^[ \t]*IMAGE FORMAT:[^\r\n]*(?:\r?\n[ \t]*[-*•][^\r\n]*)*/gim
  if (imageFormatRegex.test(promptTemplate)) {
    imageFormatRegex.lastIndex = 0
    return promptTemplate.replace(imageFormatRegex, SQUARE_IMAGE_FORMAT_INSTRUCTION)
  }

  return `${promptTemplate.trimEnd()}\n\n${SQUARE_IMAGE_FORMAT_INSTRUCTION}`
}

export interface TrimLetterboxResult {
  buffer: Buffer
  trimmed: boolean
  origWidth: number
  origHeight: number
  width: number
  height: number
}

/**
 * Strips dark letterbox/pillarbox bars from all four edges using row/column
 * grayscale luminance statistics so slightly noisy AI-generated black bars
 * are removed cleanly without re-encoding clean full-bleed images.
 */
export async function trimLetterboxBars(buffer: Buffer): Promise<TrimLetterboxResult> {
  const { data, info } = await sharp(buffer)
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const { width, height } = info
  if (width < 32 || height < 32) {
    return { buffer, trimmed: false, origWidth: width, origHeight: height, width, height }
  }

  const DARK_PIXEL_MAX = 22
  const DARK_RATIO_MIN = 0.96
  const MEAN_LUMA_MAX = 14
  const EDGE_INSET = 2
  const maxTrimY = Math.floor(height * 0.35)
  const maxTrimX = Math.floor(width * 0.35)

  const isDarkRow = (y: number): boolean => {
    let darkCount = 0
    let sum = 0
    const rowOffset = y * width
    for (let x = 0; x < width; x++) {
      const val = data[rowOffset + x]
      if (val <= DARK_PIXEL_MAX) darkCount++
      sum += val
    }
    return darkCount / width >= DARK_RATIO_MIN && sum / width <= MEAN_LUMA_MAX
  }

  let rawTop = 0
  while (rawTop < maxTrimY && isDarkRow(rawTop)) rawTop++

  let rawBottom = 0
  while (rawBottom < maxTrimY && isDarkRow(height - 1 - rawBottom)) rawBottom++

  const top = rawTop > 0 ? Math.min(maxTrimY, rawTop + EDGE_INSET) : 0
  const bottom = rawBottom > 0 ? Math.min(maxTrimY, rawBottom + EDGE_INSET) : 0

  const spanYStart = top
  const spanYEnd = height - bottom
  const spanHeight = spanYEnd - spanYStart

  const isDarkCol = (x: number): boolean => {
    if (spanHeight <= 0) return false
    let darkCount = 0
    let sum = 0
    for (let y = spanYStart; y < spanYEnd; y++) {
      const val = data[y * width + x]
      if (val <= DARK_PIXEL_MAX) darkCount++
      sum += val
    }
    return darkCount / spanHeight >= DARK_RATIO_MIN && sum / spanHeight <= MEAN_LUMA_MAX
  }

  let rawLeft = 0
  while (rawLeft < maxTrimX && isDarkCol(rawLeft)) rawLeft++

  let rawRight = 0
  while (rawRight < maxTrimX && isDarkCol(width - 1 - rawRight)) rawRight++

  const left = rawLeft > 0 ? Math.min(maxTrimX, rawLeft + EDGE_INSET) : 0
  const right = rawRight > 0 ? Math.min(maxTrimX, rawRight + EDGE_INSET) : 0

  if (top === 0 && bottom === 0 && left === 0 && right === 0) {
    return { buffer, trimmed: false, origWidth: width, origHeight: height, width, height }
  }

  const newWidth = width - left - right
  const newHeight = height - top - bottom
  const minWidth = Math.max(32, Math.floor(width * 0.3))
  const minHeight = Math.max(32, Math.floor(height * 0.3))

  const hitVerticalCap = rawTop >= maxTrimY && rawBottom >= maxTrimY
  const hitHorizontalCap = rawLeft >= maxTrimX && rawRight >= maxTrimX
  if (
    newWidth < minWidth ||
    newHeight < minHeight ||
    (hitVerticalCap && isDarkRow(Math.floor(height / 2))) ||
    (hitHorizontalCap && isDarkCol(Math.floor(width / 2)))
  ) {
    return { buffer, trimmed: false, origWidth: width, origHeight: height, width, height }
  }

  const cropped = await sharp(buffer)
    .extract({ left, top, width: newWidth, height: newHeight })
    .png()
    .toBuffer()

  return {
    buffer: cropped,
    trimmed: true,
    origWidth: width,
    origHeight: height,
    width: newWidth,
    height: newHeight,
  }
}

/**
 * Strips any letterbox bars, center-crops to square, resizes to thumbnail
 * size (default 604px for Retina 302px @ 2x), normalises, and applies tone curve.
 */
export async function cropAndResizeToSquare(
  imageBase64: string,
  targetSize: number = 604
): Promise<string> {
  const rawBuffer = Buffer.from(imageBase64, 'base64')
  const { buffer: imageBuffer } = await trimLetterboxBars(rawBuffer)

  const metadata = await sharp(imageBuffer).metadata()
  const { width, height } = metadata

  if (!width || !height) {
    throw new Error('Invalid image dimensions')
  }

  const cropSize = Math.min(width, height)
  const left = Math.floor((width - cropSize) / 2)
  const top = Math.floor((height - cropSize) / 2)

  // out = 1.13*in - 8. Slope 1.13 preserves (slightly improves) shadow
  // tonal separation; the small negative offset lifts highlights toward
  // 255 instead of crushing shadows. Brighter overall while keeping
  // dark-area detail for the Floyd-Steinberg pass.
  const resizedBuffer = await sharp(imageBuffer)
    .extract({ left, top, width: cropSize, height: cropSize })
    .resize(targetSize, targetSize, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .normalise()
    .linear(1.13, -8)
    .png()
    .toBuffer()

  return resizedBuffer.toString('base64')
}

/**
 * Kern der Bildgenerierung: Provider-Routing (Direct Google API oder Vercel
 * AI SDK), 3 Versuche mit Backoff, und Letterbox-Trim bei Erfolg. Gemeinsam
 * für generateSatiricalImage (Cover/Thumbnail, Prompt aus getActiveImagePrompt())
 * und generateRawImage (Glossar-Illustrationen, fertiger Prompt) — beide
 * unterscheiden sich nur im Prompt-Aufbau, nicht in Provider-Handling,
 * Retry- oder Trim-Logik. Ein separater Wrapper pro Aufrufer würde diese
 * ~50 Zeilen duplizieren und über kurz oder lang auseinanderlaufen.
 */
async function generateImageWithRetry(
  prompt: string,
  fast: boolean,
  aspectRatio: 'square' | 'landscape'
): Promise<GenerateImageResult> {
  const maxRetries = 3
  let lastError: Error | null = null

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      console.log(`[Gemini] Attempt ${attempt}/${maxRetries}, using ${USE_DIRECT_GOOGLE_API ? 'Direct Google API' : 'Vercel AI SDK'} (fast=${fast})`)

      const result = USE_DIRECT_GOOGLE_API
        ? await generateImageDirectGoogle(prompt)
        : await generateImageVercelSDK(prompt, fast, aspectRatio)

      if (result.success) {
        if (result.imageBase64) {
          try {
            const buf = Buffer.from(result.imageBase64, 'base64')
            const trimmed = await trimLetterboxBars(buf)
            if (trimmed.trimmed) {
              console.log(`[Gemini] Trimmed letterbox: ${trimmed.origWidth}x${trimmed.origHeight} → ${trimmed.width}x${trimmed.height}`)
              result.imageBase64 = trimmed.buffer.toString('base64')
            }
          } catch (trimErr) {
            console.warn('[Gemini] Letterbox trim failed (using original):', trimErr)
          }
        }
        return result
      }

      lastError = new Error(result.error || 'Unknown error')

      if (isNonRetryableImageError(lastError.message)) {
        console.warn(`[Gemini] Non-retryable error, stopping retries: ${lastError.message}`)
        break
      }

      if (attempt < maxRetries) {
        const delay = attempt * 1000
        console.log(`[Gemini] Retrying in ${delay / 1000}s...`)
        await new Promise(resolve => setTimeout(resolve, delay))
        continue
      }
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      console.error(`[Gemini] Attempt ${attempt} error:`, lastError.message)

      if (isNonRetryableImageError(lastError.message)) {
        console.warn(`[Gemini] Non-retryable exception, stopping retries: ${lastError.message}`)
        break
      }

      // Check if retryable
      const isRetryable =
        lastError.message.includes('429') ||
        lastError.message.includes('503') ||
        lastError.message.includes('502') ||
        lastError.message.includes('temporarily unavailable') ||
        lastError.message.toLowerCase().includes('timeout') ||
        lastError.message.toLowerCase().includes('aborted')

      if (isRetryable && attempt < maxRetries) {
        const delay = attempt * 1000
        console.log(`[Gemini] Retrying in ${delay / 1000}s...`)
        await new Promise(resolve => setTimeout(resolve, delay))
        continue
      }
    }
  }

  console.error('[Gemini] All attempts failed:', lastError?.message)
  return {
    success: false,
    error: lastError?.message || 'Unknown error'
  }
}

/**
 * Generate a satirical image from news text
 * Supports single newsText string OR multiple news items for cover images
 *
 * @param options.fast — when true, OpenAI image models are called with
 *   quality:'low' (~3× faster). Use for thumbnails.
 * @param options.aspectRatio — 'landscape' (3:2) for cover images, 'square'
 *   (1:1, default) for thumbnails. OpenAI honors this via gpt-image-2
 *   size; Google steers it via the prompt template.
 */
export async function generateSatiricalImage(
  newsTextOrItems: string | CoverImageNews,
  options: { fast?: boolean; aspectRatio?: 'square' | 'landscape'; excludeMythIds?: Set<string> } = {}
): Promise<GenerateImageResult> {
  const fast = options.fast === true
  const aspectRatio = options.aspectRatio ?? 'square'

  const rawPromptTemplate = await getActiveImagePrompt()
  const promptTemplate = adaptPromptForAspectRatio(rawPromptTemplate, aspectRatio)

  // Build prompt with variable substitution
  let prompt: string
  let storyText: string
  if (typeof newsTextOrItems === 'string') {
    // Single news text (backward compatible)
    storyText = newsTextOrItems.slice(0, 2000)
    prompt = promptTemplate.replace('{newsText}', storyText)
  } else {
    // Multiple news items for cover image composition
    storyText = [
      newsTextOrItems.news1,
      newsTextOrItems.news2,
      newsTextOrItems.news3,
    ].filter(Boolean).join('\n\n---\n\n').slice(0, 2000)
    prompt = promptTemplate
      .replace('{news1}', newsTextOrItems.news1?.slice(0, 800) || '')
      .replace('{news2}', newsTextOrItems.news2?.slice(0, 800) || '')
      .replace('{news3}', newsTextOrItems.news3?.slice(0, 800) || '')
      .replace('{newsText}', storyText)
  }

  // Inject a varied 5-episode palette from the 54-myth Greek heroic catalog
  const mythCandidates = pickMythCandidatesForStory(storyText, {
    count: 5,
    excludeIds: options.excludeMythIds,
  })
  if (options.excludeMythIds) {
    for (const myth of mythCandidates) {
      options.excludeMythIds.add(myth.id)
    }
  }
  console.log(`[Image] Myth palette: ${mythCandidates.map((m) => m.id).join(', ')}`)
  prompt = injectMythPalette(prompt, formatMythPaletteBlock(mythCandidates))

  return generateImageWithRetry(prompt, fast, aspectRatio)
}

/**
 * Erzeugt ein Rohbild direkt aus einem fertigen Prompt — ohne das Satire-
 * Prompttemplate aus getActiveImagePrompt(), das {newsText}-Platzhalter
 * erwartet und auf Nachrichtenbilder festgelegt ist. Nutzt dieselbe
 * Provider-/Modellauflösung (aktives Bildmodell aus /admin/settings →
 * KI-Modelle → Bildgenerierung) sowie denselben Retry (3 Versuche) und
 * Letterbox-Trim wie generateSatiricalImage — ein schmaler Wrapper allein
 * um generateImageOpenAI würde die Modellauflösung hart auf OpenAI verdrahten
 * und Retry/Trim verlieren.
 */
export async function generateRawImage(
  prompt: string,
  opts?: { fast?: boolean }
): Promise<GenerateImageResult> {
  return generateImageWithRetry(prompt, opts?.fast === true, 'square')
}

/**
 * Converts white pixels to transparent in a PNG image
 * @param imageBase64 Base64 encoded image
 * @param threshold Brightness threshold (0-255) above which pixels become transparent
 */
export async function whiteToTransparent(
  imageBase64: string,
  threshold: number = 128
): Promise<{ base64: string; mimeType: string }> {
  const buffer = Buffer.from(imageBase64, 'base64')

  // Get image info
  const image = sharp(buffer)

  // Extract raw pixel data
  const { data, info } = await image
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  // Hard threshold: convert to pure black (opaque) or transparent
  // This ensures dithered images have ONLY black pixels and transparent pixels
  // No grayscale, no semi-transparency, no color mixing with background
  const pixels = new Uint8Array(data)
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]

    // Calculate luminance (grayscale value)
    const luminance = (r + g + b) / 3

    if (luminance >= threshold) {
      // White/bright → fully transparent
      pixels[i] = 0       // R
      pixels[i + 1] = 0   // G
      pixels[i + 2] = 0   // B
      pixels[i + 3] = 0   // A (transparent)
    } else {
      // Dark → pure black, fully opaque
      pixels[i] = 0       // R
      pixels[i + 1] = 0   // G
      pixels[i + 2] = 0   // B
      pixels[i + 3] = 255 // A (opaque)
    }
  }

  // Create new image with transparency
  //
  // palette: true ist hier KEINE Kompressionsspielerei, sondern folgt direkt
  // aus der Schleife oben: sie lässt genau zwei Zustände übrig, reines Schwarz
  // und transparent. Als 8-Bit-RGBA gespeichert kostete das 32 Bit je Pixel für
  // 1 Bit Information — an der Lexikon-Illustration auf Prod 54.602 Bytes statt
  // 13.306, bei pixelgleichem Inhalt (verlustfrei, weil nur die Farbtiefe
  // sinkt, nicht das Raster).
  //
  // Das schlägt auf den LCP durch: next/image reicht das Original unverändert
  // durch, sobald die optimierte Variante größer wäre. Bei einem Dither-Raster
  // ist das genau für die Breiten der Fall, die ein Retina-Display anfordert
  // (w=640 und w=750 lieferten das rohe PNG, w=828 dagegen 23 KB AVIF) — das
  // Herunterskalieren zerstört das regelmäßige Muster und erzeugt Rauschen, das
  // sich schlecht komprimiert.
  const outputBuffer = await sharp(Buffer.from(pixels), {
    raw: {
      width: info.width,
      height: info.height,
      channels: 4
    }
  })
    .png({ palette: true, colors: 2 })
    .toBuffer()

  return {
    base64: outputBuffer.toString('base64'),
    mimeType: 'image/png'
  }
}

/**
 * Floyd-Steinberg error diffusion dithering
 * Converts grayscale image to pure black & white with dithering
 * @param imageBase64 Base64 encoded image
 * @param gain Error diffusion gain/scaling factor (0.5-2.0, default 1.0)
 * @param coarseness Dithering coarseness (1-8, default 1). Higher = coarser/larger dots, prevents moiré
 */
export async function applyDithering(
  imageBase64: string,
  gain: number = 1.0,
  coarseness: number = 1
): Promise<{ base64: string; mimeType: string }> {
  const buffer = Buffer.from(imageBase64, 'base64')

  // Get original dimensions
  const metadata = await sharp(buffer).metadata()
  const originalWidth = metadata.width!
  const originalHeight = metadata.height!

  // Downscale for coarser dithering (coarseness 1 = no downscale, 2 = half, etc.)
  const scaleFactor = 1 / Math.max(1, Math.min(8, coarseness))
  const workWidth = Math.round(originalWidth * scaleFactor)
  const workHeight = Math.round(originalHeight * scaleFactor)

  console.log(`[Dithering] Coarseness ${coarseness}: working at ${workWidth}x${workHeight}, will upscale to ${originalWidth}x${originalHeight}`)

  // Convert to grayscale and optionally downscale
  let image = sharp(buffer).grayscale()
  if (coarseness > 1) {
    image = image.resize(workWidth, workHeight, { kernel: sharp.kernel.lanczos2 })
  }

  // Midtone rescue before 1-bit diffusion. Floyd-Steinberg renders midtones as a
  // ~50%-density dot field; without enough local contrast the drawing collapses
  // into texture there. CLAHE lifts local (midtone) contrast so form survives,
  // and normalise stretches the tonal range so highlights aren't crushed (the
  // source skews dark/mid). Both run at working resolution so the CLAHE tiles
  // match the dot scale.
  const claheTile = Math.max(32, Math.round(Math.min(workWidth, workHeight) / 8))
  image = image
    .clahe({ width: claheTile, height: claheTile, maxSlope: 3 })
    .normalise()

  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })

  const width = info.width
  const height = info.height
  const pixels = new Float32Array(data) // Use float for error accumulation

  // Floyd-Steinberg error diffusion with a serpentine scan (alternating row
  // direction). Plain left-to-right FS biases the error flow one way and produces
  // the diagonal "worm" artifacts most visible in midtones; alternating the
  // direction per row breaks them up. Error is diffused along the scan direction.
  for (let y = 0; y < height; y++) {
    const leftToRight = (y & 1) === 0
    const dir = leftToRight ? 1 : -1
    const xStart = leftToRight ? 0 : width - 1
    const xEnd = leftToRight ? width : -1
    for (let x = xStart; x !== xEnd; x += dir) {
      const idx = y * width + x
      const oldPixel = pixels[idx]
      const newPixel = oldPixel < 128 ? 0 : 255
      pixels[idx] = newPixel

      const error = (oldPixel - newPixel) * gain

      // Distribute error to neighbors, mirrored along the scan direction
      const xNext = x + dir
      const xPrev = x - dir
      if (xNext >= 0 && xNext < width) {
        pixels[idx + dir] += error * 7 / 16
      }
      if (y + 1 < height) {
        if (xPrev >= 0 && xPrev < width) {
          pixels[(y + 1) * width + xPrev] += error * 3 / 16
        }
        pixels[(y + 1) * width + x] += error * 5 / 16
        if (xNext >= 0 && xNext < width) {
          pixels[(y + 1) * width + xNext] += error * 1 / 16
        }
      }
    }
  }

  // Clamp values and convert back to uint8
  const output = new Uint8Array(width * height)
  for (let i = 0; i < pixels.length; i++) {
    output[i] = Math.max(0, Math.min(255, Math.round(pixels[i])))
  }

  // Create dithered image at working resolution
  let outputImage = sharp(Buffer.from(output), {
    raw: {
      width,
      height,
      channels: 1
    }
  })

  // Upscale back to original size using nearest-neighbor to preserve sharp dithering pattern
  if (coarseness > 1) {
    outputImage = outputImage.resize(originalWidth, originalHeight, {
      kernel: sharp.kernel.nearest
    })
  }

  const outputBuffer = await outputImage.png().toBuffer()

  return {
    base64: outputBuffer.toString('base64'),
    mimeType: 'image/png'
  }
}

/**
 * Scales an image by a given factor
 * @param imageBase64 Base64 encoded image
 * @param scale Scale factor (0.25-2.0, where 1.0 = no scaling)
 */
export async function scaleImage(
  imageBase64: string,
  scale: number
): Promise<{ base64: string; mimeType: string }> {
  if (scale === 1.0) {
    // No scaling needed
    return { base64: imageBase64, mimeType: 'image/png' }
  }

  const buffer = Buffer.from(imageBase64, 'base64')
  const image = sharp(buffer)
  const metadata = await image.metadata()

  if (!metadata.width || !metadata.height) {
    throw new Error('Could not determine image dimensions')
  }

  const newWidth = Math.round(metadata.width * scale)
  const newHeight = Math.round(metadata.height * scale)

  console.log(`[Gemini] Scaling image from ${metadata.width}x${metadata.height} to ${newWidth}x${newHeight}`)

  const outputBuffer = await image
    .resize(newWidth, newHeight, {
      kernel: scale > 1 ? sharp.kernel.lanczos3 : sharp.kernel.lanczos2,
    })
    .png()
    .toBuffer()

  return {
    base64: outputBuffer.toString('base64'),
    mimeType: 'image/png'
  }
}

export interface ImageProcessingOptions {
  enableDithering?: boolean
  ditheringGain?: number       // 0.5-2.0, default 1.0
  ditheringCoarseness?: number // 1-8, default 1 (higher = larger dots, prevents moiré)
  imageScale?: number          // 0.25-2.0, default 1.0
  targetWidth?: number         // Fixed width before dithering (prevents browser rescale moiré).
  targetHeight?: number        // Fixed height. If unset, defaults to targetWidth (square output).
}

/**
 * Generates a satirical image and processes it for transparency (and optionally dithering/scaling)
 * If no options provided, uses settings from the active image prompt in the database
 * Supports single newsText string OR multiple news items for cover images
 */
export async function generateAndProcessImage(
  newsTextOrItems: string | CoverImageNews,
  options?: ImageProcessingOptions,
  preloadedRawBase64?: string
): Promise<{
  success: boolean
  imageBase64?: string
  mimeType?: string
  error?: string
}> {
  // Get dithering/scale settings: explicit options override DB settings
  // Note: options with only targetWidth should still fall back to DB for dithering
  const hasExplicitDitheringOptions = options?.enableDithering !== undefined || options?.ditheringGain !== undefined || options?.ditheringCoarseness !== undefined || options?.imageScale !== undefined
  let enableDithering: boolean
  let ditheringGain: number
  let ditheringCoarseness: number
  let imageScale: number

  if (hasExplicitDitheringOptions) {
    enableDithering = options!.enableDithering ?? false
    ditheringGain = options!.ditheringGain ?? 1.0
    ditheringCoarseness = options!.ditheringCoarseness ?? 1
    imageScale = options!.imageScale ?? 1.0
  } else {
    const promptSettings = await getActiveImagePromptSettings()
    enableDithering = promptSettings.enableDithering
    ditheringGain = promptSettings.ditheringGain
    ditheringCoarseness = promptSettings.ditheringCoarseness
    imageScale = promptSettings.imageScale
    console.log(`[Gemini] Using DB settings: dithering=${enableDithering}, gain=${ditheringGain}, coarseness=${ditheringCoarseness}, scale=${imageScale}`)
  }

  // Generate the image (or use preloaded raw if provided)
  let rawBase64: string
  if (preloadedRawBase64) {
    rawBase64 = preloadedRawBase64
  } else {
    const result = await generateSatiricalImage(newsTextOrItems)
    if (!result.success || !result.imageBase64) {
      return result
    }
    rawBase64 = result.imageBase64
  }

  const targetWidth = options?.targetWidth
  const targetHeight = options?.targetHeight ?? targetWidth // default to square if only width given

  try {
    let processedBase64 = rawBase64

    // Apply scaling first (before dithering for better quality)
    if (imageScale !== 1.0) {
      console.log(`[Gemini] Scaling image by ${(imageScale * 100).toFixed(0)}%...`)
      const scaled = await scaleImage(processedBase64, imageScale)
      processedBase64 = scaled.base64
    }

    // Scale-to-cover at target dimensions before dithering.
    // For mobile cover (1408×792 = 16:9) the source is generated at 3:2,
    // so this crops a small slice off top+bottom. position:'top' anchors
    // at the top edge to keep statue heads / focal subjects in frame.
    if (targetWidth && targetHeight) {
      const buf = Buffer.from(processedBase64, 'base64')
      const meta = await sharp(buf).metadata()
      if (meta.width) {
        console.log(`[Gemini] Scale-to-cover ${targetWidth}x${targetHeight} (was ${meta.width}x${meta.height})...`)
        const resized = await sharp(buf)
          .resize(targetWidth, targetHeight, { fit: 'cover', position: 'top', kernel: sharp.kernel.lanczos3 })
          .normalise()
          // Tone curve: out = 1.13*in - 8. Slope 1.13 keeps shadow
          // tonal separation intact (better than slope 1.1), while the
          // smaller negative offset (-8 instead of -13) lifts highlights
          // harder against 255 — brighter highs, no extra shadow crush.
          .linear(1.13, -8)
          .png()
          .toBuffer()
        processedBase64 = resized.toString('base64')
      }
    }

    // Apply dithering if enabled
    if (enableDithering) {
      console.log(`[Gemini] Applying dithering with gain ${ditheringGain}, coarseness ${ditheringCoarseness}...`)
      const dithered = await applyDithering(processedBase64, ditheringGain, ditheringCoarseness)
      processedBase64 = dithered.base64
    }

    // Process for transparency
    console.log('[Gemini] Processing image for transparency...')
    const processed = await whiteToTransparent(processedBase64)

    console.log('[Gemini] Image processing complete')

    return {
      success: true,
      imageBase64: processed.base64,
      mimeType: processed.mimeType
    }
  } catch (error) {
    console.error('[Gemini] Image processing error:', error)
    // Fail explicitly so caller knows processing didn't work
    return {
      success: false,
      error: `Image processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
    }
  }
}

/**
 * Generates a desktop-optimized cover image from a raw Gemini image.
 * Natively dithered at 1408×768 — exact pixel match for desktop display container.
 *
 * Pipeline:
 * 1. Scale-to-cover at 1408×768 (center-crop, lanczos3)
 * 2. Normalise for full contrast range
 * 3. Floyd-Steinberg dithering at native 1408×768
 * 4. White-to-transparent (same as web cover — black dots on transparent)
 */
export async function generateDesktopCover(
  rawImageBase64: string
): Promise<{ base64: string; mimeType: string }> {
  const DESKTOP_WIDTH = 1408
  const DESKTOP_HEIGHT = 768
  const imageBuffer = Buffer.from(rawImageBase64, 'base64')

  // Get image metadata for center-crop
  const metadata = await sharp(imageBuffer).metadata()
  const { width, height } = metadata
  if (!width || !height) throw new Error('Invalid image dimensions')

  // Step 1+2: Scale-to-cover at 1408×768, normalise contrast.
  // position:'top' anchors at the top edge so the lower portion is
  // cropped — keeps statue heads / focal subjects visible. Cropping
  // from the centre would slice ~25% off the top.
  const resizedBuffer = await sharp(imageBuffer)
    .resize(DESKTOP_WIDTH, DESKTOP_HEIGHT, { fit: 'cover', position: 'top', kernel: sharp.kernel.lanczos3 })
    .normalise()
    .linear(1.13, -8) // brighter highlights, preserved shadow contrast — see generateAndProcessImage
    .png()
    .toBuffer()

  const resizedBase64 = resizedBuffer.toString('base64')

  // Step 3: Dither at native 1408×768 (gain 1.0, coarseness 1)
  const dithered = await applyDithering(resizedBase64, 1.0, 1)

  // Step 4: White-to-transparent (black dots on transparent — same as web cover)
  const result = await whiteToTransparent(dithered.base64)

  console.log(`[DesktopCover] Generated ${DESKTOP_WIDTH}x${DESKTOP_HEIGHT} desktop cover with native dithering`)

  return {
    base64: result.base64,
    mimeType: 'image/png',
  }
}

// Neon cyan RGB values (matches web cover bg-neon-cyan)
const NEON_CYAN_RGB = { r: 0, g: 255, b: 255 }

/**
 * Generates an email-optimized cover image from a raw Gemini image.
 * Natively dithered at 604px — no runtime rescaling of dither patterns.
 *
 * Pipeline (mirrors article-thumbnail approach):
 * 1. Center-crop to square
 * 2. Resize to 604px with lanczos3
 * 3. Normalise for full contrast range
 * 4. Floyd-Steinberg dithering at native 604px
 * 5. Color transform: white/bright → neon cyan, dark → black
 * 6. Composite Synthszr logo (65% width, centered)
 */
export async function generateEmailCover(
  rawImageBase64: string
): Promise<{ base64: string; mimeType: string }> {
  // Middle ground (~1.5× the ~600px display). A full 2× (1208) was Retina-sharp
  // but moiréd on Gmail iOS, which downscales large 1-bit images with a coarse
  // filter; 1× (604) was moiré-free but soft on Desktop Retina. 900 stays under
  // the iOS moiré threshold while only lightly upscaling on Desktop Retina
  // (900→1200). Thumbnails avoid the dilemma entirely by being shown small.
  const EMAIL_COVER_SIZE = 900
  // Letterbox trim is now done up-front in generateSatiricalImage via
  // sharp.trim(). The raw image arriving here is already letterbox-free,
  // so a plain center-crop to square is enough.
  const imageBuffer = Buffer.from(rawImageBase64, 'base64')

  // Get image metadata for center-crop
  const metadata = await sharp(imageBuffer).metadata()
  const { width, height } = metadata
  if (!width || !height) throw new Error('Invalid image dimensions')

  // Step 1+2+3: Center-crop to square, resize to ~1.5× display size, normalise contrast
  const cropSize = Math.min(width, height)
  const left = Math.floor((width - cropSize) / 2)
  const top = Math.floor((height - cropSize) / 2)

  const resizedBuffer = await sharp(imageBuffer)
    .extract({ left, top, width: cropSize, height: cropSize })
    .resize(EMAIL_COVER_SIZE, EMAIL_COVER_SIZE, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .normalise()
    .linear(1.13, -8) // brighter highlights, preserved shadow contrast — see generateAndProcessImage
    .png()
    .toBuffer()

  const resizedBase64 = resizedBuffer.toString('base64')

  // Step 4: Dither at native resolution (gain 1.0, coarseness 1)
  const dithered = await applyDithering(resizedBase64, 1.0, 1)

  // Step 5: Color transform — white→neon yellow, dark→black
  const ditheredBuffer = Buffer.from(dithered.base64, 'base64')
  const { data, info } = await sharp(ditheredBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const pixels = new Uint8Array(data)
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    const luminance = (r + g + b) / 3

    if (luminance >= 128) {
      // Bright → neon cyan (matches web cover background)
      pixels[i] = NEON_CYAN_RGB.r
      pixels[i + 1] = NEON_CYAN_RGB.g
      pixels[i + 2] = NEON_CYAN_RGB.b
      pixels[i + 3] = 255
    } else {
      // Dark → pure black
      pixels[i] = 0
      pixels[i + 1] = 0
      pixels[i + 2] = 0
      pixels[i + 3] = 255
    }
  }

  let finalImage = await sharp(Buffer.from(pixels), {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer()

  // Step 6: Composite Synthszr logo (65% width, centered)
  const logoSvgRaw = readFileSync(join(process.cwd(), 'public', 'synthszr-logo.svg'), 'utf-8')
  const logoWidth = Math.round(EMAIL_COVER_SIZE * 0.65)
  const logoHeight = Math.round(logoWidth / 4.475) // viewBox aspect ratio ~4.475
  const logoSvg = logoSvgRaw
    .replace(/<svg([^>]*)>/, `<svg$1 width="${logoWidth}" height="${logoHeight}">`)

  finalImage = await sharp(finalImage)
    .composite([{
      input: Buffer.from(logoSvg),
      top: Math.round((EMAIL_COVER_SIZE - logoHeight) / 2),
      left: Math.round((EMAIL_COVER_SIZE - logoWidth) / 2),
    }])
    .png()
    .toBuffer()

  console.log(`[EmailCover] Generated ${EMAIL_COVER_SIZE}x${EMAIL_COVER_SIZE} email cover with native dithering`)

  return {
    base64: finalImage.toString('base64'),
    mimeType: 'image/png',
  }
}

/** Erklärender Bildstil für Lexikonseiten — bewusst nicht das Satire-Template
 *  aus getActiveImagePrompt(), das auf Nachrichtenbilder festgelegt ist. */
/**
 * Bild-Prompt für Glossar-Illustrationen.
 *
 * ⚠️ DER PROMPT MUSS TONWERTE ANFORDERN. Floyd-Steinberg (ditherImage) wandelt
 * Graustufen in Punktmuster — es rastert also TONWERTE, keine Kanten. Die erste
 * Fassung forderte „high-contrast black ink on white" an: reine Linienzeichnung,
 * keine Mitteltöne, folglich nichts zu rastern. Ergebnis waren Bilder, die
 * nachweislich durch die Dither-Pipeline liefen und trotzdem ungedithert
 * aussahen (Befund D, 2026-08-04) — der Effekt fehlte nicht wegen der
 * Rasterweite, sondern wegen des fehlenden Materials.
 *
 * Die Hauptformen bleiben trotzdem bewusst kräftig: das Raster darf Volumen und
 * Flächen füllen, die tragenden Konturen müssen es überleben.
 *
 * Zwei weitere Eigenschaften stehen hier, weil das Modell sie beim ersten
 * Gegenprobe-Bild verletzt hat (D2/D3, am echten Bild gesehen, nicht vermutet):
 *   - Es beschriftete die Grafik ("Input Query", "Output", "sub-model"), obwohl
 *     ein knappes "no text labels" dastand. Nach dem Dithering ist so ein Label
 *     unlesbarer Matsch. Die Anweisung ist jetzt ausdrücklich und begründet
 *     wiederholt — das Modell befolgt Verbote schlechter als Gebote, deshalb
 *     zusätzlich positiv formuliert (Formen statt Wörter).
 *   - Das Motiv war ein breites, flaches Flussdiagramm; bei quadratischem
 *     1024x1024-Ziel blieb oben und unten die Hälfte der Fläche leer. Der Prompt
 *     verlangt jetzt eine quadratische Komposition.
 *
 * GESCHLOSSENES MOTIV (2026-08-04): dieselbe Anweisung gegen leere Ränder — „one
 * central subject FILLING MOST OF THE FRAME" — erzeugte den nächsten Fehler:
 * Motive ragten aus dem Bild, Hände und Objekte waren am Rand abgeschnitten. Die
 * beiden Ziele (Fläche nutzen, nichts anschneiden) sind vereinbar, aber nur wenn
 * der Rand ausdrücklich verlangt wird, statt ihn dem Modell zu überlassen.
 *
 * Formuliert ist es bewusst als BILDSORTE („wie ein einzeln fotografiertes
 * Museumsexponat"), nicht nur als Verbot. Das ist die Lehre aus den Textlabels
 * weiter oben: das Modell befolgt eine positiv beschriebene Gattung deutlich
 * zuverlässiger als eine Liste von Verboten. Die Verbote stehen zusätzlich dabei,
 * inklusive „keine Hände oder Requisiten, die von außen ins Bild reichen" — genau
 * das war der beobachtete Fall.
 */
export function buildGlossaryImagePrompt(termName: string, summary: string): string {
  return [
    'A single symbolic object or scene that stands for this idea:',
    `"${termName}" — ${summary.slice(0, 400)}`,
    'Interpret it as a metaphor with physical objects, materials and light —',
    'NOT as a diagram, chart, flowchart or infographic.',
    'Style: monochrome engraving-like illustration, rich continuous GRAYSCALE',
    'shading, strong light and shadow modelling volume and surface texture.',
    'Bold silhouettes and clear forms that survive halftone dithering.',
    'No text, no letters, no labels, no arrows, no boxes, no callouts.',
    'Composition: SQUARE. ONE self-contained object, shown COMPLETE AND UNBROKEN',
    'and entirely within the frame, like a museum specimen photographed on its own —',
    'every part of it visible, nothing running past the edges, nothing cropped,',
    'no hands, arms or extra props entering from outside the picture.',
    'Keep a small even margin of empty white space on all four sides; the object',
    'should be large but never touch the border.',
    'Lighting: BRIGHT overall, lit from the front on a PLAIN WHITE background —',
    'the subject carries the mid-tones, the background stays clean white. Avoid',
    'dark or filled backgrounds.',
  ].join('\n')
}

/**
 * Generiert die Illustration für einen Glossareintrag: Rohbild via
 * generateRawImage, dann dieselbe Dither-Pipeline wie bei Cover-Bildern
 * (Scale-to-cover → Tonkurve → Floyd-Steinberg → whiteToTransparent) über
 * preloadedRawBase64 — generateAndProcessImage generiert dabei nicht erneut.
 *
 * coarseness=4 und targetWidth=768 — beides gehört zusammen, und das ist der
 * eigentliche Punkt: SICHTBAR ist nicht die Rasterweite im Bild, sondern ihr
 * Verhältnis zur DARSTELLUNGSGRÖSSE.
 *
 * Die Seite zeigt die Illustration mit max-w-sm, also 384px breit. Ein bei 1024px
 * generiertes Bild wird dabei um Faktor 2,7 verkleinert: ein 3px-Raster schrumpft
 * auf gut 1px und verschwimmt wieder zum Grauwert. Genau das war zu sehen,
 * nachdem coarseness von 1 auf 3 gegangen war — die Änderung wirkte, nur eben
 * unterhalb der Sichtbarkeitsschwelle.
 *
 * Deshalb näher an der Anzeigegröße generieren (768px statt 1024px) UND gröber
 * rastern. AN ECHTEN BILDERN ABGEGLICHEN, nicht gerechnet: 512px/6 arbeitet
 * intern auf 85x85 und zerstört das Motiv, 1024px/3 auf 341x341 und bleibt
 * unsichtbar fein.
 *
 * MASSSTAB IST DIE ANZEIGE, NICHT DAS BILD: die Illustration steht in 326 CSS-px
 * (max-w-sm minus 15%, s. app/[lang]/glossary/[slug]/page.tsx), auf einem
 * Retina-Schirm also 652 Geräte-Pixel — bei 768px Bildbreite knapp 1:1. Eine Rasterzelle von n px im Bild ist damit n/2 CSS-px
 * auf dem Schirm. Zwei Urteile grenzen den Wert ein:
 *   - coarseness 1 bei 1024px → 0,375 CSS-px pro Punkt → verschwimmt zum
 *     Grauwert, kein Raster sichtbar ("zu fein").
 *   - coarseness 4 bei 768px → 2 CSS-px pro Punkt → Zellen als Quadrate lesbar,
 *     das Motiv wirkt verpixelt statt gerastert ("zu grob").
 * 2 trifft mit 1 CSS-px pro Punkt genau dazwischen und ist der klassische
 * Dither-Look: ein Rasterpunkt pro Bildschirmpunkt.
 *
 * Die frühere Begründung für 1 stammte aus einem Abgleich mit einem SCHEMA-Bild,
 * bei dem 3 die feinen Elemente (Beschriftungen, kleine Kästen) zu Rauschen
 * zerfallen ließ. Diese Bildsorte gibt es nicht mehr: der Prompt fordert ein
 * tonales Metapher-Motiv ohne Text und Kleinteile (s. buildGlossaryImagePrompt),
 * es gibt also keine Details, die ein grobes Raster zerstören könnte.
 */
export async function generateGlossaryIllustration(
  termName: string,
  summary: string
): Promise<{ success: boolean; imageBase64?: string; error?: string }> {
  const raw = await generateRawImage(buildGlossaryImagePrompt(termName, summary), { fast: true })
  if (!raw.success || !raw.imageBase64) return { success: false, error: raw.error }
  return generateAndProcessImage(termName, {
    enableDithering: true,
    ditheringGain: 1.0,
    ditheringCoarseness: 2,
    // 768 statt 1024: je stärker das Bild im Browser verkleinert wird, desto
    // feiner erscheint das Raster (Anzeige ist max-w-sm = 384px).
    targetWidth: 768,
    targetHeight: 768,
  }, raw.imageBase64)
}

/**
 * Lädt eine fertig prozessierte Glossar-Illustration in denselben Blob-Store
 * wie Artikel-Cover hoch (Muster aus app/api/post-images/route.ts). KEIN
 * eigener Store: next.config.mjs whitelistet in images.remotePatterns genau
 * den einen Host des bestehenden Stores — next/image würfe zur Laufzeit
 * (erster Seitenaufruf, nicht beim Build) bei jedem anderen Host. Fehler
 * werden nicht verschluckt: der Aufrufer (Task 10) entscheidet, wie mit
 * einem gescheiterten Upload umgegangen wird.
 */
export async function uploadGlossaryIllustration(imageBase64: string, slug: string): Promise<string> {
  const blob = await put(
    `glossary/${slug}.png`,
    Buffer.from(imageBase64, 'base64'),
    {
      access: 'public',
      contentType: 'image/png',
      // allowOverwrite: der Pfad ist deterministisch aus dem Slug gebildet, ein
      // zweiter Versuch für denselben Begriff trifft also immer denselben Blob.
      // Ohne das Flag wirft Vercel Blob ("This blob already exists"), und ein
      // Bild ließe sich nie ersetzen — weder nach einer Revision noch nach einem
      // Fehlversuch. Aufgefallen beim Nachziehen fehlender Illustrationen.
      allowOverwrite: true,
    }
  )
  // ?v=<Zeitstempel> ist NICHT Kosmetik, sondern die Kehrseite von allowOverwrite:
  // weil der Pfad gleich bleibt, liefern next/image, Browser und CDN nach einem
  // Überschreiben weiter die ALTE Datei aus — sie cachen nach URL. Genau das war
  // in Prod zu sehen: der Blob-Store hatte das neue, grob gerasterte Bild, die
  // Seite zeigte das alte feine. Der Parameter ändert die URL, die in
  // illustration_url landet, und erzeugt damit einen neuen Cache-Eintrag; die
  // Datei selbst bleibt unter ihrem stabilen Pfad.
  return `${blob.url}?v=${Date.now()}`
}
