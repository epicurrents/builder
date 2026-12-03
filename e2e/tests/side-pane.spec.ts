/**
 * A radiology study shown in a side pane beside the recording it is attached to: offered in the footer, framed beside
 * the recording in its own theme, closed by the framed page's Back, handed between the pane and the radiology view
 * so one viewer page runs at a time, told the electrodes of the event under the pointer, resized over its frame,
 * giving the keyboard back to the recording, and leaving the recording's plot a WebGL context.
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
import { attachWarnings, collectProblems, sectionImporter, settledState, unexpectedFailures } from './helpers'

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
    const importer = sectionImporter(page, 'Electroencephalography', 'Open EDF')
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

/**
 * Where the pane's divider is: the innermost split panel holding the pane, since a view's own panel holds it further
 * down. The divider is drawn 0 px wide and grabbed by its hit area, so this is a position to press, not an element.
 */
const paneDivider = (page: Page) => page.evaluate(() => {
    let found = null as { x: number, y: number } | null
    const find = (root: Document | ShadowRoot) => {
        for (const element of root.querySelectorAll('*')) {
            if (element.tagName === 'WA-SPLIT-PANEL' && element.querySelector('[data-component="radiology-pane"]')) {
                const rect = element.shadowRoot!.querySelector('[part~="divider"]')!.getBoundingClientRect()
                found = { x: rect.x + rect.width/2, y: rect.y + rect.height/2 }
            }
            if (element.shadowRoot) {
                find(element.shadowRoot)
            }
        }
    }
    find(document)
    return found!
})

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

test('the divider follows the pointer over the pane\'s frame and lets go there', async ({ page }) => {
    const problems = collectProblems(page)
    await openRecordingWithStudy(page)
    await page.locator('.pane-toggle', { hasText: 'Radiology' }).click()
    await expect.poll(() => viewerFrames(page)).toBe(1)
    const pane = page.locator('[data-component="radiology-pane"]')
    const width = async () => Math.round((await pane.boundingBox())!.width)
    const before = await width()
    const { x, y } = await paneDivider(page)
    // Narrowing the pane takes the pointer over the frame, which would take the drag's pointer events.
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 200, y, { steps: 10 })
    await expect.poll(width).toBeLessThan(before - 150)
    await page.mouse.up()
    const released = await width()
    // Released over the frame, the drag is over: moving back leaves the divider where it was let go.
    await page.mouse.move(x - 200, y, { steps: 10 })
    await page.waitForTimeout(300)
    expect(await width()).toBe(released)
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('a press on the recording takes the keyboard back from the pane\'s frame', async ({ page }) => {
    const problems = collectProblems(page)
    await openRecordingWithStudy(page)
    await page.locator('.pane-toggle', { hasText: 'Radiology' }).click()
    await expect.poll(() => viewerFrames(page)).toBe(1)
    const viewStart = () => page.evaluate(() =>
        (window as any).__EPICURRENTS__.APP.runtime.APP.activeDataset.activeResources[0].viewStart as number
    )
    // Focus the framed page, as a click into a radiology viewer does.
    await page.frameLocator(`iframe[src*="${VIEWER_PAGE}"]`).locator('#back').focus()
    const start = await viewStart()
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(300)
    expect(await viewStart()).toBe(start)
    const viewer = (await page.locator('[data-component="biosignal-interface"] .viewer').first().boundingBox())!
    await page.mouse.click(viewer.x + viewer.width*0.4, viewer.y + viewer.height*0.5)
    await page.keyboard.press('ArrowRight')
    await expect.poll(viewStart).toBeGreaterThan(start)
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('the recording\'s plot takes a new WebGL context when the browser drops its own', async ({ page }) => {
    const problems = collectProblems(page)
    await openRecordingWithStudy(page)
    /** The signal plot's state: a live context on a canvas in the page, and how many traces it draws. */
    const plotState = () => page.evaluate(() => {
        const plot = (window as any).__EPICURRENTS__.APP.runtime.APP.plots.get('biosignal')
        return {
            connected: plot._canvas.isConnected as boolean,
            lost: plot._context.isContextLost() as boolean,
            traces: plot._traces.length as number,
        }
    })
    const before = await plotState()
    expect(before).toMatchObject({ connected: true, lost: false })
    expect(before.traces).toBeGreaterThan(0)
    // A framed radiology viewer creates contexts in the same renderer process; Chrome drops the oldest, the plot's.
    await page.evaluate(() => {
        (window as any).heldContexts = Array.from({ length: 20 }, () =>
            document.createElement('canvas').getContext('webgl2')
        )
    })
    await expect.poll(plotState).toEqual({ ...before, lost: false })
    await attachWarnings(problems)
    expect(unexpectedFailures(problems).filter(problem =>
        !/Too many active WebGL contexts|lost its WebGL context/.test(problem)
    )).toEqual([])
    expect(problems.some(problem => /lost its WebGL context/.test(problem))).toBe(true)
})
