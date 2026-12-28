import { getAdminOAuth2Client, getAdminTokensFromCode, getGoogleUserInfo, isAllowedAdmin } from '@/lib/auth/google'
import { decrypt, encrypt } from '@/lib/crypto'
import { SearchError, verifyProperty } from './google'
import { readState, writeState } from './store'

export const OWNER = 'mattes@gmail.com'
export const STATE_COOKIE = 'seo_oauth_state'

interface Connection {
  refresh: string
  connected: string
}

export async function connectSearch(code: string) {
  const tokens = await getAdminTokensFromCode(code)
  if (!tokens.refresh_token || !tokens.access_token) return 'token'
  const profile = await getGoogleUserInfo(tokens.access_token)
  if (profile?.email.toLowerCase() !== OWNER || !isAllowedAdmin(OWNER)) return 'owner'
  await verifyProperty(tokens.access_token)
  await writeState('google', {
    refresh: encrypt(tokens.refresh_token), connected: new Date().toISOString(),
  })
  return 'connected'
}

export async function connectionDate() {
  return (await readState<Connection>('google'))?.connected
}

export async function getSearchAccess() {
  const connection = await readState<Connection>('google')
  if (!connection) return null
  try {
    const client = getAdminOAuth2Client()
    client.setCredentials({ refresh_token: decrypt(connection.refresh) })
    const { token } = await client.getAccessToken()
    if (token) return token
  } catch {
    // Never propagate provider errors containing credentials or authorization headers.
  }
  throw new SearchError('Google-Anmeldung fehlgeschlagen. Bitte Verbindung prüfen.')
}
