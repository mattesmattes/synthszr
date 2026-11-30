/** DIN A2 portrait dimensions in PostScript points (420 × 594 mm at 72 pt/in). */
export const A2_WIDTH_PT = 1190.55
export const A2_HEIGHT_PT = 1683.78

const PAPER_BG = '#F6F5F0'

/**
 * Wraps a JPEG byte stream into a single-page ISO 32000 PDF 1.4 document sized
 * to DIN A2 portrait (`MediaBox [0 0 1190.55 1683.78]`). Zero external deps.
 */
export function buildJpegPdf(
  jpegBytes: Uint8Array,
  imgWidth: number,
  imgHeight: number,
  pageWidthPt: number = A2_WIDTH_PT,
  pageHeightPt: number = A2_HEIGHT_PT,
): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  let byteOffset = 0

  const pushBytes = (bytes: Uint8Array) => {
    parts.push(bytes)
    byteOffset += bytes.byteLength
  }
  const pushAscii = (text: string) => {
    pushBytes(enc.encode(text))
  }

  // PDF header with 4 high-bit binary comment bytes per ISO 32000-1 §7.5.2
  pushBytes(new Uint8Array([...enc.encode('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

  const offsets: number[] = []
  const wStr = pageWidthPt.toFixed(2)
  const hStr = pageHeightPt.toFixed(2)

  // Object 1: Catalog
  offsets.push(byteOffset)
  pushAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')

  // Object 2: Pages
  offsets.push(byteOffset)
  pushAscii('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')

  // Object 3: Page
  offsets.push(byteOffset)
  pushAscii(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wStr} ${hStr}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`,
  )

  // Object 4: Image XObject (DCTDecode / JPEG)
  offsets.push(byteOffset)
  pushAscii(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.byteLength} >>\nstream\n`,
  )
  pushBytes(jpegBytes)
  pushAscii('\nendstream\nendobj\n')

  // Object 5: Page Content Stream (scales image full-bleed onto the A2 MediaBox)
  const contentStream = `q\n${wStr} 0 0 ${hStr} 0 0 cm\n/Im0 Do\nQ\n`
  const contentBytes = enc.encode(contentStream)
  offsets.push(byteOffset)
  pushAscii(`5 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`)
  pushBytes(contentBytes)
  pushAscii('\nendstream\nendobj\n')

  // Cross-reference table
  const xrefOffset = byteOffset
  pushAscii(`xref\n0 ${offsets.length + 1}\n`)
  pushAscii('0000000000 65535 f \n')
  for (const off of offsets) {
    pushAscii(`${String(off).padStart(10, '0')} 00000 n \n`)
  }

  // Trailer
  pushAscii(
    `trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  )

  const out = new Uint8Array(new ArrayBuffer(byteOffset))
  let pos = 0
  for (const chunk of parts) {
    out.set(chunk, pos)
    pos += chunk.byteLength
  }
  return out
}

/**
 * Renders the Momentum Map `<svg>` onto a high-resolution offscreen canvas
 * (~190 DPI at DIN A2 portrait, safely within Safari's 16.7M pixel limit)
 * and packages it as a downloadable DIN A2 PDF Blob.
 */
export async function svgElementToA2PdfBlob(
  svg: SVGSVGElement,
  opts: { scale?: number; quality?: number } = {},
): Promise<Blob> {
  const scale = opts.scale ?? 2.5
  const quality = opts.quality ?? 0.94

  const vb = svg.viewBox?.baseVal
  const vbW = vb && vb.width > 0 ? vb.width : 1260
  const vbH = vb && vb.height > 0 ? vb.height : 1782
  const pixelWidth = Math.round(vbW * scale)
  const pixelHeight = Math.round(vbH * scale)

  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(pixelWidth))
  clone.setAttribute('height', String(pixelHeight))

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' })
  const svgUrl = URL.createObjectURL(svgBlob)

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error('SVG konnte nicht gerendert werden'))
      image.src = svgUrl
    })

    const canvas = document.createElement('canvas')
    canvas.width = pixelWidth
    canvas.height = pixelHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Canvas-Kontext nicht verfügbar')
    }
    ctx.fillStyle = PAPER_BG
    ctx.fillRect(0, 0, pixelWidth, pixelHeight)
    ctx.drawImage(img, 0, 0, pixelWidth, pixelHeight)

    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else reject(new Error('JPEG-Export fehlgeschlagen'))
        },
        'image/jpeg',
        quality,
      )
    })

    const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer())
    const pdfBytes = buildJpegPdf(jpegBytes, pixelWidth, pixelHeight, A2_WIDTH_PT, A2_HEIGHT_PT)
    return new Blob([pdfBytes], { type: 'application/pdf' })
  } finally {
    URL.revokeObjectURL(svgUrl)
  }
}
