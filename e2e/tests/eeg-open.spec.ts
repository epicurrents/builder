/**
 * Opening an EEG recording draws its first page without a failed read: the plot reads nothing before the recording
 * has set up its signal cache and its montages, so the first frame is the one it draws once they are in place.
 *
 * Run against an edition that registers EEG and its EDF importer; `full` does.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import path from 'path'
import { expect, test } from '@playwright/test'
import { FIXTURE_DIR } from '../global-setup'
import { attachWarnings, collectProblems, sectionImporter, unexpectedFailures } from './helpers'

test('an opened EEG recording is drawn with no failed read before it', async ({ page }) => {
    const problems = collectProblems(page)
    await page.addInitScript(() => {
        delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    })
    await page.goto('/')
    await page.locator('#accept-disclaimer-basic-button').click()
    const registered = await page.evaluate(() => {
        const importers = (window as any).__EPICURRENTS__.APP.runtime.APP.studyImporters as Map<string, unknown>
        return importers.has('eeg/edf-file')
    })
    test.skip(!registered, 'The edition does not register EEG; run this against the full edition.')
    await page.locator('.epicv-menubar wa-button', { hasText: 'File' }).click()
    const importer = sectionImporter(page, 'Electroencephalography', 'Open EDF')
    await importer.hover()
    const chooser = page.waitForEvent('filechooser')
    await importer.locator('wa-dropdown-item', { hasText: 'From file' }).click()
    await (await chooser).setFiles(path.join(FIXTURE_DIR, 'eeg-1020.edf'))
    await page.locator('[data-component="navigator-item"]', { hasText: 'eeg-1020' }).click()
    // Every channel of the fixture carries a sine, so a drawn trace holds samples other than zero.
    await expect.poll(() => page.evaluate(() => {
        const plot = (window as any).__EPICURRENTS__.APP.runtime.APP.plots.get('biosignal')
        return (plot?._traces || []).some(
            (trace: { _xyPairs: Float32Array }) => trace._xyPairs.some((v, i) => i % 2 === 1 && v !== 0)
        )
    }), { timeout: 30_000 }).toBe(true)
    await attachWarnings(problems)
    expect(problems.filter(p => p.includes('[EegPlot]'))).toEqual([])
    expect(unexpectedFailures(problems)).toEqual([])
})
