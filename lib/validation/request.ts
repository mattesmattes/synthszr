import { NextResponse } from 'next/server'
import { z } from 'zod'

export type ParseJsonResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse }

/**
 * Parses a JSON request body and validates it against a Zod schema.
 * Returns a consistent 400 NextResponse on malformed JSON or validation errors.
 */
export async function parseJsonBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<ParseJsonResult<z.infer<T>>> {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Ungültiges JSON' }, { status: 400 }),
    }
  }

  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Ungültige Eingabe', details: z.flattenError(parsed.error) },
        { status: 400 },
      ),
    }
  }

  return { ok: true, data: parsed.data }
}
