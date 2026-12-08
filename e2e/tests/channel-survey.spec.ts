/**
 * The channel survey and the analysis window's selections, driven on a 10-20 recording whose every channel carries a
 * 30 µV sine of its own frequency (8 Hz plus a quarter hertz per channel, in the fixture's channel order) over a shared
 * 20 µV wave at 0.5 Hz, so the dominant frequency the survey reports can be checked channel by channel.
 *
 * Run against an edition that registers EEG and its EDF importer; `full` does.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import path from 'path'
import { expect, test, type Page } from '@playwright/test'
import { FIXTURE_DIR } from '../global-setup'
import {
    attachWarnings,
    collectProblems,
    sectionImporter,
    settledState,
    unexpectedFailures,
    withRecording,
} from './helpers'

const FIXTURE = 'eeg-1020.edf'
/** The fixture's electrodes in channel order; channel `i` carries a sine of `8 + i/4` Hz. */
const ELECTRODES = [
    'Fp1', 'Fp2', 'F3', 'F4', 'C3', 'C4', 'P3', 'P4', 'O1', 'O2', 'F7', 'F8', 'T7', 'T8', 'P7', 'P8', 'Fz', 'Cz', 'Pz',
]

/**
 * Open the 10-20 fixture as an EEG recording, which shows on the montage of its recorded channels.
 * @param settings - User settings the page starts with, by their dotted field, e.g. `eeg.trace.colorSides`.
 */
const openEegAsRecorded = async (page: Page, settings: Record<string, unknown> = {}) => {
    await page.addInitScript((stored) => {
        delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
        // The analysis window opens in Picture-in-Picture where the browser offers it, a window no locator reaches.
        window.localStorage.setItem('epicurrents.window-mode.eeg-analysis-tools', 'inline')
        if (Object.keys(stored).length) {
            window.sessionStorage.setItem('epicurrents', JSON.stringify({ settings: stored }))
        }
    }, settings)
    await page.goto('/')
    await page.locator('#accept-disclaimer-basic-button').click()
    const registered = await page.evaluate(() => {
        const importers = (window as any).__EPICURRENTS__.APP.runtime.APP.studyImporters as Map<string, unknown>
        return importers.has('eeg/edf-file')
    })
    test.skip(!registered, 'The edition does not register EEG; run these against the full edition.')
    await page.locator('.epicv-menubar wa-button', { hasText: 'File' }).click()
    const importer = sectionImporter(page, 'Electroencephalography', 'Open EDF')
    await importer.hover()
    const chooser = page.waitForEvent('filechooser')
    await importer.locator('wa-dropdown-item', { hasText: 'From file' }).click()
    await (await chooser).setFiles(path.join(FIXTURE_DIR, FIXTURE))
    await page.locator('[data-component="navigator-item"]', { hasText: 'eeg-1020' }).click()
    expect((await settledState(page)).state).toBe('ready')
    await expect.poll(
        () => withRecording(page, r => (r.activeMontage?.visibleChannels || []).length),
        { timeout: 20_000 },
    ).toBe(ELECTRODES.length)
    await expect(page.locator('[data-component="plot-yaxis"] .label').first()).toHaveText(/-REF$/)
}

/** The index of the fixture channel a row's label (`Fp1-REF`) names. */
const channelIndex = (label: string) => ELECTRODES.indexOf(label.replace(/-REF$/, ''))

/** The plot area, where drags are made. */
const plotArea = (page: Page) => page.locator('[data-component="eeg-viewer"] .main').first()

/** Drag with the main button from one point to another, given as fractions of the plot area. */
const dragOnPlot = async (page: Page, from: [number, number], to: [number, number], steps = 12) => {
    const box = (await plotArea(page).boundingBox())!
    await page.mouse.move(box.x + box.width*from[0], box.y + box.height*from[1])
    await page.mouse.down()
    await page.mouse.move(box.x + box.width*to[0], box.y + box.height*to[1], { steps })
    await page.mouse.up()
}

/** Drag an element horizontally by `dx` pixels from its centre. */
const dragBy = async (page: Page, selector: string, dx: number) => {
    const box = (await page.locator(selector).first().boundingBox())!
    const [x, y] = [box.x + box.width/2, box.y + box.height/2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 12 })
    await page.mouse.up()
}

const results = (page: Page) => page.locator('[data-component="survey-results"]')

/** The survey's rows once measured, as label, amplitude and frequency text. */
const measuredRows = async (page: Page) => {
    await expect(results(page)).not.toHaveClass(/loading/)
    return results(page).locator('.row').evaluateAll(rows => rows.map(row => ({
        amplitude: row.querySelector('.amplitude')?.textContent?.trim() ?? '',
        frequency: row.querySelector('.frequency')?.textContent?.trim() ?? '',
        label: row.getAttribute('title') ?? '',
    })))
}

test('the survey measures every channel and follows its range as it is moved and resized', async ({ page }) => {
    const problems = collectProblems(page)
    await openEegAsRecorded(page)
    // The column comes with the tool, with a hint, laid over the end of the plot, which keeps its width and timescale.
    const plot = (await plotArea(page).boundingBox())!
    const timescale = await withRecording(page, r => r.viewStart as number)
    await page.keyboard.press('s')
    await expect(results(page).locator('.hint')).toBeVisible()
    const column = (await results(page).boundingBox())!
    expect((await plotArea(page).boundingBox())!.width).toBe(plot.width)
    expect(Math.abs(column.x + column.width - (plot.x + plot.width))).toBeLessThan(2)
    expect(column.height).toBeGreaterThan(plot.height - 2)
    expect(await results(page).evaluate(e => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    expect(await withRecording(page, r => r.viewStart as number)).toBe(timescale)
    await dragOnPlot(page, [0.2, 0.5], [0.5, 0.5])
    await expect(results(page).locator('.row')).toHaveCount(ELECTRODES.length)
    // Black traces give the rows no colour of their own.
    expect(await results(page).locator('.row').first().evaluate(e => e.style.color)).toBe('')
    await expect.poll(async () => (await measuredRows(page)).every(r => r.frequency.endsWith('Hz'))).toBe(true)
    const rows = await measuredRows(page)
    for (const row of rows) {
        const i = channelIndex(row.label)
        expect(i, `channel ${row.label}`).toBeGreaterThanOrEqual(0)
        // The spectrum's bins are 0.5 Hz apart, so the nearest bin is at most a quarter hertz off. Below 10 Hz the bin
        // is shown as it is; from 10 Hz on it is rounded to the whole hertz, up to half a hertz more.
        const hz = 8 + i/4
        const tolerance = hz < 10 ? 0.26 : 0.76
        expect(Math.abs(parseFloat(row.frequency) - hz), `frequency of ${row.label}`).toBeLessThanOrEqual(tolerance)
        // A 30 µV sine over a 20 µV one at 0.5 Hz: 100 µV peak to peak, less what the high-pass filter takes.
        expect(row.amplitude, `amplitude of ${row.label}`).toMatch(/^\d+(\.\d)? µV$/)
        expect(parseFloat(row.amplitude), `amplitude of ${row.label}`).toBeGreaterThan(85)
        expect(parseFloat(row.amplitude), `amplitude of ${row.label}`).toBeLessThan(110)
    }
    const band = page.locator('[data-component="survey-range"] .band')
    const before = (await band.boundingBox())!
    // Moving the range keeps its length.
    await dragBy(page, '[data-component="survey-range"] .band', 150)
    const moved = (await band.boundingBox())!
    expect(moved.x - before.x).toBeGreaterThan(100)
    expect(Math.abs(moved.width - before.width)).toBeLessThan(2)
    // Dragging the end lengthens it, and the range is measured again.
    await dragBy(page, '[data-component="survey-range"] .handle.end', 120)
    const resized = (await band.boundingBox())!
    expect(Math.abs(resized.x - moved.x)).toBeLessThan(2)
    expect(resized.width - moved.width).toBeGreaterThan(80)
    // Dragging the start shortens it.
    await dragBy(page, '[data-component="survey-range"] .handle.start', 60)
    const shortened = (await band.boundingBox())!
    expect(shortened.width).toBeLessThan(resized.width - 40)
    await expect.poll(async () => (await measuredRows(page)).every(r => r.frequency.endsWith('Hz'))).toBe(true)
    // The amplitude switches to RMS: the root of 30²/2 + 20²/2, about 25.5 µV.
    await results(page).locator('button.mode').click()
    await expect(results(page).locator('button.mode')).toHaveText('RMS')
    for (const row of await measuredRows(page)) {
        expect(parseFloat(row.amplitude), `RMS amplitude of ${row.label}`).toBeGreaterThan(20)
        expect(parseFloat(row.amplitude), `RMS amplitude of ${row.label}`).toBeLessThan(30)
    }
    await results(page).locator('button.mode').click()
    await expect(results(page).locator('button.mode')).toHaveText('p-p')
    // Turning the tool off removes the survey.
    await page.keyboard.press('s')
    await expect(results(page)).toHaveCount(0)
    await expect(page.locator('[data-component="survey-range"]')).toHaveCount(0)
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('the survey shows each channel in the colour of its trace', async ({ page }) => {
    const problems = collectProblems(page)
    await openEegAsRecorded(page, { 'eeg.trace.colorSides': true })
    await page.keyboard.press('s')
    await dragOnPlot(page, [0.2, 0.5], [0.5, 0.5])
    await expect(results(page).locator('.row')).toHaveCount(ELECTRODES.length)
    /** The [r, g, b] a row is shown in, from its computed colour. */
    const rowColor = (label: string) => results(page).locator(`.row[title="${label}"]`).evaluate(
        e => (getComputedStyle(e).color.match(/\d+(\.\d+)?/g) || []).slice(0, 3).map(Number)
    )
    // With sides coloured, the left side is drawn in red, the right in blue and the midline in green.
    const [left, right, mid] = await Promise.all(['Fp1-REF', 'Fp2-REF', 'Fz-REF'].map(rowColor))
    expect(left[0]).toBeGreaterThan(Math.max(left[1], left[2]))
    expect(right[2]).toBeGreaterThan(Math.max(right[0], right[1]))
    expect(mid[1]).toBeGreaterThan(Math.max(mid[0], mid[2]))
    await expect(results(page)).not.toHaveClass(/loading/)
    await page.screenshot({ path: test.info().outputPath('survey-colours.png') })
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('the analysis window opens on any of more than three selections', async ({ page }) => {
    const problems = collectProblems(page)
    await openEegAsRecorded(page)
    // Five selections on every third channel, made with Ctrl held after the first.
    const box = (await plotArea(page).boundingBox())!
    const channels = await withRecording(page, r => r.activeMontage.visibleChannels.map(
        (c: { label: string, offset: { baseline: number } }) => ({ baseline: c.offset.baseline, label: c.label })
    )) as { baseline: number, label: string }[]
    for (let i = 0; i < 5; i++) {
        const y = box.y + box.height*(1 - channels[i*3].baseline)
        if (i) {
            await page.keyboard.down('Control')
        }
        await page.mouse.move(box.x + box.width*0.3, y)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width*0.45, y, { steps: 10 })
        await page.mouse.up()
    }
    await page.keyboard.up('Control')
    await expect(page.locator('.selection-area')).toHaveCount(5)
    // Opening the window on the fifth selection compares it with the first two.
    await page.locator('#signal-selection-4').click()
    const tools = page.locator('[data-component="eeg-analysis-tools"]')
    await expect(tools).toBeVisible({ timeout: 10_000 })
    const legend = tools.locator('.legend > div')
    await expect(legend).toHaveCount(3)
    await expect(legend.nth(2)).toHaveText(channels[12].label)
    await expect(legend.nth(2)).not.toHaveClass(/epicv-inactive/)
    await expect(tools.locator('[data-component="fft-tool"]')).toBeVisible()
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})
