import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

/**
 * Next bündelt jsdom nicht, sondern lädt es zur Laufzeit mit require(). Auf dem
 * Live-Server lädt require() nur CommonJS: Am 2026-12-28 zwang eine Vorgabe in
 * package.json parse5 8 (nur ES-Modul) unter jsdom, und jede Strecke mit jsdom
 * antwortete mit 500 (ERR_REQUIRE_ESM), darunter der Zeitplan
 * /api/cron/scheduled-tasks. Der Test lädt jsdom deshalb so, wie der Server es tut.
 */
const NO_REQUIRE_ESM = ['--no-require-module', '--no-experimental-require-module'].find((flag) =>
  process.allowedNodeEnvironmentFlags.has(flag)
)

const LOAD_AND_PARSE = `
  const { JSDOM } = require('jsdom')
  const dom = new JSDOM('<!doctype html><title>t</title><p>geladen</p>')
  process.stdout.write(dom.window.document.querySelector('p').textContent)
`

describe('jsdom auf dem Server', () => {
  it('lässt sich laden, wenn require() keine ES-Module annimmt', () => {
    // Kennt Node den Schalter nicht mehr, lädt require() dort immer auch ES-Module.
    // Dann zuerst prüfen, ob der Live-Server das ebenfalls tut, und den Test anpassen.
    expect(NO_REQUIRE_ESM, 'Schalter gegen require() von ES-Modulen fehlt in dieser Node-Fassung').toBeTruthy()

    const run = spawnSync(process.execPath, [NO_REQUIRE_ESM as string, '-e', LOAD_AND_PARSE], {
      encoding: 'utf8',
      timeout: 30_000,
    })

    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toBe('geladen')
  }, 40_000)
})
