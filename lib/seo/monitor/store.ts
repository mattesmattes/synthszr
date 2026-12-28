import { createAdminClient } from '@/lib/supabase/admin'
import { BASELINE, type Crawls, type Day, type Deployment, evaluateExperiment, languages, shift } from './metrics'

export type Sync = {
  started?: string
  finished?: string
  lastImport?: string
  latest?: string
  backlog?: number
  error?: string
  inspectionError?: string
  inspections?: number
  retryAt?: string
}
export type Inspection = { date: string; crawls: Crawls; pending: string[] }

export async function readState<T>(name: string): Promise<T | null> {
  const { data } = await createAdminClient().from('seo_monitor_state').select('data')
    .eq('name', name).maybeSingle().throwOnError()
  return data?.data ?? null
}

export async function writeState(name: string, data: object) {
  await createAdminClient().from('seo_monitor_state').upsert({
    name, data, updated_at: new Date().toISOString(),
  }).throwOnError()
}

export async function claim(now: Date) {
  const id = crypto.randomUUID()
  const { data } = await createAdminClient().from('seo_monitor_state')
    .update({ data: { id }, updated_at: now.toISOString() })
    .eq('name', 'lease').lt('updated_at', new Date(now.getTime() - 600000).toISOString())
    .select('name').throwOnError()
  if (!data.length) return
  return async () => {
    await createAdminClient().from('seo_monitor_state')
      .update({ data: {}, updated_at: new Date(0).toISOString() })
      .eq('name', 'lease').eq('data->>id', id).throwOnError()
  }
}

export async function observeDeployment(now: Date) {
  const id = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL
  const sha = process.env.VERCEL_GIT_COMMIT_SHA
  if (!id || !sha || process.env.VERCEL_ENV !== 'production') return
  await createAdminClient().from('seo_monitor_deployments').upsert({
    id, sha, occurred_at: now.toISOString(), source: 'observed',
  }, { onConflict: 'id', ignoreDuplicates: true }).throwOnError()
}

export async function importedDays(from: string) {
  const { data } = await createAdminClient().from('seo_monitor_days')
    .select('day').eq('source', 'api').gte('day', from).throwOnError()
  return new Set<string>(data.map(d => d.day))
}

export async function saveDay(day: Day) {
  await createAdminClient().from('seo_monitor_days').upsert({
    ...day, imported_at: new Date().toISOString(),
  }).throwOnError()
}

export async function getDashboard() {
  const db = createAdminClient()
  const [{ data: latest }, { data: deployments }, sync, inspection] = await Promise.all([
    db.from('seo_monitor_days').select('day,source,segments').order('day', { ascending: false }).limit(180).throwOnError(),
    db.from('seo_monitor_deployments').select('id,sha,occurred_at,source')
      .order('occurred_at', { ascending: false }).limit(1000).throwOnError(),
    readState<Sync>('sync'), readState<Inspection>('inspection'),
  ])
  const end = latest.find(row => row.source === 'api')?.day
  const { data: samples } = end ? await db.from('seo_monitor_days').select('day,source,tests').eq('source', 'api')
    .or('and(day.gte.' + BASELINE + ',day.lte.' + shift(BASELINE, 6) + '),day.gte.' + shift(end, -27))
    .throwOnError() : { data: [] }
  const tests = languages.map(lang => evaluateExperiment(lang, samples, inspection?.crawls ?? {}))
  return {
    days: latest.reverse() as Omit<Day, 'tests'>[],
    deployments: deployments as Deployment[],
    sync, tests,
  }
}
