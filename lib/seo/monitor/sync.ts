import { getSearchAccess } from './access'
import { getPropertyDays, inspectTitles, loadDay, SearchError } from './google'
import { BASELINE, searchDay, shift, testPaths } from './metrics'
import { claim, importedDays, observeDeployment, readState, saveDay, writeState, type Inspection, type Sync } from './store'

function message(e: unknown) {
  return e instanceof SearchError ? e.message : 'Abruf fehlgeschlagen'
}

export function queueDays(available: string[], imported: Set<string>) {
  // Prioritize the current comparison and the fixed baseline on first connect.
  const missing = available.filter(day => !imported.has(day)).sort().reverse()
  return [...new Set([...missing.slice(0, 14),
    ...missing.filter(day => day >= BASELINE && day <= shift(BASELINE, 6)), ...missing])]
}

async function importDays(token: string, sync: Sync, now: Date, deadline: number) {
  const until = shift(searchDay(now), -1)
  const start = shift(until, -94)
  const [property, known] = await Promise.all([getPropertyDays(token, start, until), importedDays(start)])
  const dates = [...property.keys()].sort()
  sync.latest = dates.at(-1)
  const todo = queueDays(dates, known)
  sync.backlog = todo.length
  for (const day of todo) {
    if (Date.now() > deadline) break
    await saveDay(await loadDay(token, day, property.get(day)!))
    sync.backlog--
  }
  sync.lastImport = new Date().toISOString()
  delete sync.error
}

async function checkTests(token: string, sync: Sync, today: string, deadline: number) {
  const previous = await readState<Inspection>('inspection')
  const crawls = previous?.crawls ?? {}
  const pending = previous?.date === today ? previous.pending : [...testPaths].filter(path => !crawls[path])
  try {
    await inspectTitles(token, crawls, pending, deadline)
    delete sync.inspectionError
  } catch (error) {
    sync.inspectionError = message(error)
  }
  sync.inspections = pending.length
  await writeState('inspection', { date: today, crawls, pending })
}

export async function runMonitor(force = false) {
  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  await observeDeployment(now)
  const last = await readState<Sync>('sync')
  if (!force && last?.retryAt && last.retryAt > now.toISOString()) return 'waiting'
  if (!force && last?.finished && (last.finished.startsWith(today) || now.getUTCHours() < 8)
    && !last.backlog && !last.inspections && !last.error && !last.inspectionError) return 'idle'

  const release = await claim(now)
  if (!release) return 'busy'
  try {
    const sync: Sync = { ...last, started: now.toISOString() }
    delete sync.retryAt
    try {
      const token = await getSearchAccess()
      if (!token) return 'disconnected'
      await writeState('sync', sync)
      if (force || sync.backlog || sync.error || !sync.lastImport?.startsWith(today)) {
        await importDays(token, sync, now, now.getTime() + 120000)
        await writeState('sync', sync)
      }
      await checkTests(token, sync, today, now.getTime() + 230000)
    } catch (error) {
      sync.error = message(error)
    }
    if (sync.error || sync.inspectionError) {
      sync.retryAt = new Date(Date.now() + 3600000).toISOString()
    } else if (!sync.backlog && !sync.inspections) {
      sync.finished = new Date().toISOString()
    }
    await writeState('sync', sync)
    return sync.error || sync.inspectionError ? 'error' : sync.backlog || sync.inspections ? 'partial' : 'complete'
  } finally {
    await release()
  }
}
