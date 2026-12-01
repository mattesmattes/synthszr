import { GoogleGenAI } from '@google/genai'

let cachedClient: GoogleGenAI | null = null

/**
 * Shared singleton GoogleGenAI client using GOOGLE_GENERATIVE_AI_API_KEY.
 * Replaces legacy @google/generative-ai and @ai-sdk/google usages.
 */
export function getGoogleGenAI(): GoogleGenAI {
  if (!cachedClient) {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || ''
    cachedClient = new GoogleGenAI({ apiKey })
  }
  return cachedClient
}
