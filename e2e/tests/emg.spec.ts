/**
 * EMG stored as EDF in an edition that registers it (the full edition): an EDF of one needle channel listed under the
 * `emg/edf-file` importer, as a host lists a converted EMG export, opens in place as an EMG recording and reads its
 * samples at their scale. The fixture is EDF+, so its annotation signal is in the file as well. A WAV listed under
 * `emg/wav-file` opens as it did before the module read EDF.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import { expect, test, type Page } from '@playwright/test'
import { EMG_STUDY_SECONDS, SOUND_SECONDS } from '../global-setup'
import { attachWarnings, collectProblems, settledState, unexpectedFailures, withRecording } from './helpers'

const FIXTURE = 'emg-needle'

/**
 * Load the edition, accept the disclaimer and list a fixture in a dataset of its own under `loader`, with the duration
 * and channel count a host lists a recording with before anything is read. Opening it is left to the caller.
 * @param page - The page to drive.
 * @param file - The fixture's file name.
 * @param loader - The importer to list it under.
 * @param seconds - The duration to list it with.
 */
const listFixture = async (
    page: Page, file = `${FIXTURE}.edf`, loader = 'emg/edf-file', seconds = EMG_STUDY_SECONDS,
) => {
    await page.goto('/')
    await page.locator('#accept-disclaimer-basic-button').click()
    const registered = await page.evaluate(
        loader => (window as any).__EPICURRENTS__.APP.runtime.APP.studyImporters.has(loader),
        loader,
    )
    test.skip(!registered, `The edition does not register ${loader}; run these against the full edition.`)
    const name = file.replace(/\.\w+$/, '')
    const listed = await page.evaluate(({ file, loader, name, seconds }) => {
        const app = (window as any).__EPICURRENTS__.APP
        const dataset = app.createDataset('Electromyography', true)
        // Absolute, as a host gives it: the reader fetches from a worker, which has no base URL.
        const source = new URL(`/fixtures/${file}`, location.href).toString()
        return !!app.listStudy({
            loader,
            name,
            options: { isValidated: true, name },
            properties: [['duration', seconds], ['signals', 1]],
            source,
        }, { dataset })
    }, { file, loader, name, seconds })
    expect(listed).toBe(true)
    return page.locator('[data-component="navigator-item"]', { hasText: name })
}

test('a listed recording opens in place as EMG, its annotation signal hidden', async ({ page }) => {
    const problems = collectProblems(page)
    const item = await listFixture(page)
    await item.click()
    const { state, errorReason } = await settledState(page)
    expect(state, errorReason).toBe('ready')
    const info = await withRecording(page, r => ({
        ctor: r.constructor.name,
        duration: r.dataDuration,
        samplingRate: r.samplingRate,
        channels: r.channels.map((c: { label: string, visible: boolean, samplingRate: number }) => (
            [c.label, c.visible, c.samplingRate]
        )),
    }))
    expect(info.ctor).toBe('EmgRecording')
    expect(info.duration).toBe(EMG_STUDY_SECONDS)
    expect(info.samplingRate).toBe(48000)
    expect(info.channels[0]).toEqual(['EMG', true, 48000])
    expect(info.channels.slice(1).map((c: unknown[]) => c[1])).toEqual([false])
    await page.screenshot({ path: test.info().outputPath('opened.png') })
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})

test('the opened recording reads its samples from the file at their scale', async ({ page }) => {
    const item = await listFixture(page)
    await item.click()
    expect((await settledState(page)).state).toBe('ready')
    const read = () => withRecording(page, async r => {
        const response = await r.getAllRawSignals([2, 3])
        const data = Array.from((response?.signals?.[0]?.data ?? []) as Float32Array)
        let crossings = 0
        for (let j = 1; j < data.length; j++) {
            if ((data[j - 1] < 0) !== (data[j] < 0)) {
                crossings++
            }
        }
        return { length: data.length, crossings, peak: data.length ? Math.max(...data.map(Math.abs)) : 0 }
    })
    // The cache fills after the recording is ready, so the read is retried until it returns the whole second.
    await expect.poll(async () => (await read()).length, { timeout: 15_000 }).toBe(48000)
    const channel = await read()
    // One second of a 100 Hz sine crosses zero two hundred times, and its peak is the fixture's 1000 µV. A reader
    // serves samples in the base unit, volts for a microvolt channel, as the WAV reader does.
    expect(Math.abs(channel.crossings - 200)).toBeLessThanOrEqual(1)
    expect(channel.peak * 1e6).toBeCloseTo(1000, 0)
})

test('a listed WAV still opens as EMG, its channel numbered', async ({ page }) => {
    const problems = collectProblems(page)
    const item = await listFixture(page, 'tone.wav', 'emg/wav-file', SOUND_SECONDS)
    await item.click()
    const { state, errorReason } = await settledState(page)
    expect(state, errorReason).toBe('ready')
    const info = await withRecording(page, r => ({
        ctor: r.constructor.name,
        duration: r.dataDuration,
        channels: r.channels.map((c: { label: string, visible: boolean }) => [c.label, c.visible]),
    }))
    expect(info.ctor).toBe('EmgRecording')
    expect(info.duration).toBe(SOUND_SECONDS)
    expect(info.channels).toEqual([['EMG 1', true]])
    await attachWarnings(problems)
    expect(unexpectedFailures(problems)).toEqual([])
})
