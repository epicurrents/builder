/**
 * Accelerometry in an edition that registers it (the full edition): an EDF of worn sensors listed under the
 * `acc/edf-file` importer, as a host lists a stored recording, opens in place as an accelerometry recording with one
 * sensor per site and side.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import { expect, test, type Page } from '@playwright/test'
import { ACC_STUDY_SECONDS } from '../global-setup'
import { attachWarnings, collectProblems, settledState, unexpectedFailures, withRecording } from './helpers'

const FIXTURE = 'acc-wrists'

/** Standard gravity in m/s², which converts the fixture's g to the unit the module draws in. */
const STANDARD_GRAVITY = 9.80665

/** Each axis channel of the default montage, with its fixture wave's frequency in hertz and amplitude in g. */
const AXIS_WAVES: Record<string, [number, number]> = {
    'L Wrist X': [2, 0.5],
    'L Wrist Y': [3, 0.5],
    'L Wrist Z': [1, 0.2],
    'R Wrist X': [5, 0.5],
    'R Wrist Y': [6, 0.5],
    'R Wrist Z': [2, 0.2],
}

/**
 * Load the edition, accept the disclaimer and list the fixture in a dataset of its own under `acc/edf-file`, with the
 * duration and channel count a host lists a recording with before anything is read. Opening it is left to the caller.
 * @param page - The page to drive.
 */
const listFixture = async (page: Page) => {
    await page.goto('/')
    await page.locator('#accept-disclaimer-basic-button').click()
    const registered = await page.evaluate(
        () => (window as any).__EPICURRENTS__.APP.runtime.APP.studyImporters.has('acc/edf-file'),
    )
    test.skip(!registered, 'The edition does not register accelerometry; run these against the full edition.')
    const listed = await page.evaluate(({ name, seconds }) => {
        const app = (window as any).__EPICURRENTS__.APP
        const dataset = app.createDataset('Accelerometry', true)
        // Absolute, as a host gives it: the reader fetches from a worker, which has no base URL.
        const source = new URL(`/fixtures/${name}.edf`, location.href).toString()
        return !!app.listStudy({
            loader: 'acc/edf-file',
            name,
            options: { isValidated: true, name },
            properties: [['duration', seconds], ['signals', 6]],
            source,
        }, { dataset })
    }, { name: FIXTURE, seconds: ACC_STUDY_SECONDS })
    expect(listed).toBe(true)
    return page.locator('[data-component="navigator-item"]', { hasText: FIXTURE })
}

test('a listed recording opens in place as accelerometry, one sensor per wrist', async ({ page }) => {
    const problems = collectProblems(page)
    const item = await listFixture(page)
    await item.click()
    const { state, errorReason } = await settledState(page)
    expect(state, errorReason).toBe('ready')
    const info = await withRecording(page, r => ({
        ctor: r.constructor.name,
        duration: r.dataDuration,
        groups: r.sensorGroups.map((g: { id: string, laterality: string, axes: Record<string, number | null> }) => ({
            id: g.id,
            laterality: g.laterality,
            axes: Object.values(g.axes).every(index => index !== null),
        })),
    }))
    expect(info.ctor).toBe('AccRecording')
    expect(info.duration).toBe(ACC_STUDY_SECONDS)
    expect(info.groups).toEqual([
        { id: 's_wrist', laterality: 's', axes: true },
        { id: 'd_wrist', laterality: 'd', axes: true },
    ])
    await page.screenshot({ path: test.info().outputPath('opened.png') })
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('the opened recording reads its samples from the file', async ({ page }) => {
    const item = await listFixture(page)
    await item.click()
    expect((await settledState(page)).state).toBe('ready')
    await expect(page.getByText('Please wait...')).toBeHidden({ timeout: 15_000 })
    const channels = await withRecording(page, async r => {
        const signals = await r.activeMontage.getAllSignals([10, 20])
        return r.activeMontage.channels.map((c: { label: string }, i: number) => {
            const data = Array.from(signals.signals[i].data as Float32Array)
            let crossings = 0
            for (let j = 1; j < data.length; j++) {
                if ((data[j - 1] < 0) !== (data[j] < 0)) {
                    crossings++
                }
            }
            return { label: c.label, length: data.length, crossings, peak: Math.max(...data.map(Math.abs)) }
        })
    })
    // Ten seconds of a sine crosses zero twenty times per hertz, and the module draws in m/s², the file's g times
    // standard gravity. The z axes' gravity is filtered out of the default montage, so only their sines are left.
    const axes = channels.filter((c: { label: string }) => !c.label.endsWith('|a|'))
    expect(axes.map((c: { label: string }) => c.label)).toEqual(Object.keys(AXIS_WAVES))
    for (const channel of axes) {
        const [hz, amplitude] = AXIS_WAVES[channel.label]
        expect(channel.length, channel.label).toBe(1000)
        expect(Math.abs(channel.crossings - 20*hz), channel.label).toBeLessThanOrEqual(1)
        expect(channel.peak / (amplitude*STANDARD_GRAVITY), channel.label).toBeCloseTo(1, 1)
    }
})
