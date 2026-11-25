/**
 * A radiology study shown in a side pane beside the recording it is attached to: offered in the footer, framed beside
 * the recording in its own theme, closed by the framed page's Back, handed between the pane and the radiology view
 * so one viewer page runs at a time, and told the electrodes of the event under the pointer.
 *
 * The viewer page is a stand-in written to the fixtures, so the test needs no DICOM viewer. Run against an edition
 * that registers EEG and radiology, such as `full`.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import fs from 'fs'
import path from 'path'
import { expect, test, type Page } from '@playwright/test'
import { FIXTURE_DIR } from '../global-setup'
import { attachWarnings, collectProblems, settledState, unexpectedFailures } from './helpers'

const VIEWER_PAGE = 'stand-in-viewer.html'

/**
 * A page standing in for a radiology viewer: dark, with a Back button that asks its parent for the way back, and
 * keeping the messages its parent posts to it in `window.received`.
 */
const STAND_IN = `<!doctype html>
<html><head><meta charset="utf-8"><title>Stand-in viewer</title></head>
<body style="margin:0;background:#000;color:#ccc;font:14px sans-serif">
<button id="back" type="button">Back</button>
<script>
window.received = []
window.addEventListener('message', event => {
    if (event.source === window.parent) {
        window.received.push({ data: event.data, origin: event.origin })
    }
})
document.getElementById('back').addEventListener('click', () => {
    window.parent.postMessage({ type: 'epicurrents:radiology:return' }, window.location.origin)
})
</script>
</body></html>
`

test.beforeAll(() => {
    fs.writeFileSync(path.join(FIXTURE_DIR, VIEWER_PAGE), STAND_IN)
})

/** Open the EDF fixture as an EEG recording and list the stand-in study as its child. */
const openRecordingWithStudy = async (page: Page) => {
    await page.addInitScript(() => {
        delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
    })
    await page.goto('/')
    await page.locator('#accept-disclaimer-basic-button').click()
    const registered = await page.evaluate(() => {
        const importers = (window as any).__EPICURRENTS__.APP.runtime.APP.studyImporters as Map<string, unknown>
        return importers.has('eeg/edf-file') && importers.has('rad/viewer-url')
    })
    test.skip(!registered, 'The edition does not register EEG and radiology; run these against the full edition.')
    await page.locator('.epicv-menubar wa-button', { hasText: 'File' }).click()
    const importer = page.locator('wa-dropdown-item', { hasText: 'Open EDF' }).first()
    await importer.hover()
    const chooser = page.waitForEvent('filechooser')
    await importer.locator('wa-dropdown-item', { hasText: 'From file' }).click()
    await (await chooser).setFiles(path.join(FIXTURE_DIR, 'psg-continuous.edf'))
    await page.locator('[data-component="navigator-item"]', { hasText: 'psg-continuous' }).click()
    expect((await settledState(page)).state).toBe('ready')
    const listed = await page.evaluate((source) => {
        const app = (window as any).__EPICURRENTS__.APP
        const recording = app.runtime.APP.activeDataset.activeResources[0]
        return !!app.listStudy({ loader: 'rad/viewer-url', name: 'CT', source }, { parent: recording })
    }, `/fixtures/${VIEWER_PAGE}`)
    expect(listed).toBe(true)
}

/** How many frames hold the stand-in viewer page. */
const viewerFrames = (page: Page) => page.locator(`iframe[src*="${VIEWER_PAGE}"]`).count()

/** The computed background colour of the first element matching `selector`. */
const background = (page: Page, selector: string) =>
    page.locator(selector).first().evaluate(element => getComputedStyle(element).backgroundColor)

test('the study is offered beside the recording and shown in its own theme', async ({ page }) => {
    const problems = collectProblems(page)
    await openRecordingWithStudy(page)
    const viewer = page.locator('[data-component="biosignal-interface"] .viewer').first()
    const fullWidth = (await viewer.boundingBox())!.width
    const toggle = page.locator('.pane-toggle', { hasText: 'Radiology' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    const pane = page.locator('[data-component="radiology-pane"]')
    await expect(pane).toBeVisible()
    await expect(pane).toContainText('CT')
    await expect.poll(() => viewerFrames(page)).toBe(1)
    // The recording keeps the light theme, the pane takes the radiology view's dark one.
    expect(await background(page, '[data-component="biosignal-interface"]')).toBe('rgb(255, 255, 255)')
    expect(await background(page, '[data-component="radiology-pane"]')).toBe('rgb(8, 8, 8)')
    await expect.poll(async () => (await viewer.boundingBox())!.width).toBeLessThan(fullWidth*0.75)
    await page.screenshot({ path: test.info().outputPath('pane.png') })
    // The framed page's Back closes the pane, and the recording takes the width back.
    await page.frameLocator(`iframe[src*="${VIEWER_PAGE}"]`).locator('#back').click()
    await expect(pane).toHaveCount(0)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(async () => (await viewer.boundingBox())!.width).toBeGreaterThan(fullWidth - 2)
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('one viewer page runs at a time between the pane and the radiology view', async ({ page }) => {
    const problems = collectProblems(page)
    await openRecordingWithStudy(page)
    await page.locator('.pane-toggle', { hasText: 'Radiology' }).click()
    await expect.poll(() => viewerFrames(page)).toBe(1)
    await page.locator('[data-component="radiology-pane"] wa-button.open-in-view').click()
    await expect.poll(() => page.evaluate(() => (window as any).__EPICURRENTS__.APP.runtime.APP.view.name))
        .toBe('radiology')
    await expect(page.locator('[data-component="radiology-interface"] iframe')).toHaveCount(1)
    await expect.poll(() => viewerFrames(page)).toBe(1)
    // The pane is not kept behind the radiology view.
    await expect(page.locator('[data-component="radiology-pane"]')).toHaveCount(0)
    // Back to the recording: the pane takes the page back and the radiology view lets it go.
    await page.locator('wa-breadcrumb-item:visible', { hasText: 'psg-continuous' }).click()
    await expect.poll(() => page.evaluate(() => (window as any).__EPICURRENTS__.APP.runtime.APP.view.name))
        .toBe('biosignal')
    await expect(page.locator('[data-component="radiology-pane"] iframe')).toHaveCount(1)
    await expect.poll(() => viewerFrames(page)).toBe(1)
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('the electrodes of the event under the pointer are posted into the pane', async ({ page }) => {
    const problems = collectProblems(page)
    await openRecordingWithStudy(page)
    await page.locator('.pane-toggle', { hasText: 'Radiology' }).click()
    await expect.poll(() => viewerFrames(page)).toBe(1)
    const { electrode, eventId } = await page.evaluate(() => {
        const recording = (window as any).__EPICURRENTS__.APP.runtime.APP.activeDataset.activeResources[0]
        // The record montage lists the setup's channels, and those the file does not carry map to no signal.
        const recorded = recording.recordMontage.channels.find((channel: { active: number }) => channel.active >= 0)
        const [event] = recording.addEventsFromTemplates(null, {
            channels: [recorded.name],
            class: 'event',
            duration: 2,
            priority: 400,
            start: 1,
            value: 'Contact event',
        })
        return { electrode: recorded.name as string, eventId: event.id as string }
    })
    const frame = page.frames().find(f => f.url().includes(VIEWER_PAGE))!
    const received = () => frame.evaluate(() => (window as unknown as { received: unknown[] }).received)
    const label = page.locator(`[data-component="annotation-labels"] [data-annotation-id="${eventId}"] button.label`)
    await label.hover()
    await expect.poll(received).toEqual([
        { data: { contacts: [electrode], type: 'epicurrents:radiology:highlight' }, origin: new URL(page.url()).origin },
    ])
    await page.locator('[data-component="radiology-pane"] .header').hover()
    await expect.poll(async () => (await received()).length).toBe(2)
    expect((await received())[1]).toEqual({
        data: { type: 'epicurrents:radiology:clear' },
        origin: new URL(page.url()).origin,
    })
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})
