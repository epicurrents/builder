/**
 * The montage editor and the montage menu, driven as a reader uses them on a 10-20 recording: a montage built on the
 * head model is previewed on the recording, saved in the browser, pinned to a hotkey and found again after a reload,
 * and the rotate control goes back to the montage shown before it.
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

/** Open the 10-20 fixture as an EEG recording and wait for it to show a montage. */
const openEeg = async (page: Page) => {
    await page.addInitScript(() => {
        delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker
        // The editor opens in Picture-in-Picture where the browser offers it, a window no locator reaches; a user
        // who returned it to the page once has it open there.
        window.localStorage.setItem('epicurrents.window-mode.eeg-montage-editor', 'inline')
    })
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
    await expect.poll(() => activeMontage(page), { timeout: 20_000 }).not.toBeNull()
}

/** Name of the active montage, null for the raw signals. */
const activeMontage = (page: Page) => withRecording(page, r => (r.activeMontage?.name ?? null) as string | null)

/** Names of the active montage's channels that are shown. */
const shownChannels = (page: Page) => withRecording(page, r => (r.activeMontage?.visibleChannels || [])
    .map((c: { name: string }) => c.name) as string[])

/** Choose an item of the montage menu, in a submenu when one is named. */
const chooseFromMontageMenu = async (page: Page, item: string, submenu?: string) => {
    await page.locator('[data-component="menu-control"] button.trigger').click()
    if (submenu) {
        const parent = page.locator('[data-component="menu-control"] wa-dropdown-item', { hasText: submenu }).first()
        await parent.hover()
        await parent.locator('wa-dropdown-item', { hasText: item }).click()
    } else {
        await page.locator('[data-component="menu-control"] wa-dropdown-item', { hasText: item }).first().click()
    }
}

/** Choose an item of the Edit menu's montage section. */
const chooseFromEditMenu = async (page: Page, item: string) => {
    await page.locator('.epicv-menubar wa-button', { hasText: 'Edit' }).click()
    await page.locator('wa-dropdown-item', { hasText: item }).first().click()
}

const editor = (page: Page) => page.locator('[data-component="montage-editor"]')

const electrode = (page: Page, label: string) => {
    return editor(page).locator(`[data-component="montage-head"] g[aria-label="${label}"]`)
}

/** The user's montages as stored in the browser. */
const storedMontages = (page: Page) => page.evaluate(() => {
    const stored = window.localStorage.getItem('epicurrents.montages')
    return (stored ? JSON.parse(stored).montages : []) as { id: string, template: { label: string, name: string } }[]
})

test('a montage built on the head model is previewed, saved, pinned and found again', async ({ page }) => {
    const problems = collectProblems(page)
    await openEeg(page)
    const before = await activeMontage(page)

    await chooseFromEditMenu(page, 'New montage…')
    await expect(editor(page)).toBeVisible()
    await editor(page).locator('.kind', { hasText: 'Grouped' }).click()
    await editor(page).locator('wa-button', { hasText: 'Add a left and right chain' }).click()
    // Bipolar is the default: the active electrode, then its reference; the other side follows.
    await electrode(page, 'Fp1').click()
    await electrode(page, 'F7').click()
    await electrode(page, 'T7').click()

    await expect.poll(() => activeMontage(page)).toBe('user:draft')
    await expect.poll(() => shownChannels(page)).toEqual(['fp1-f7', 'f7-t7', 'fp2-f8', 'f8-t8'])

    const footer = editor(page).locator('footer')
    const height = (await footer.boundingBox())!.height
    await footer.locator('wa-button', { hasText: /^\s*Save\s*$/ }).click()
    await expect.poll(async () => (await storedMontages(page)).length).toBe(1)
    // The Save button shows the montage saved in place of its label, and the footer keeps its height.
    await expect(footer.locator('.saved-mark')).toBeVisible()
    expect((await footer.boundingBox())!.height).toBe(height)
    await expect(footer.locator('.saved-mark')).toHaveCount(0, { timeout: 5_000 })
    const [saved] = await storedMontages(page)
    await expect.poll(() => activeMontage(page)).toBe(saved.template.name)
    expect(await withRecording(page, r => r.montages.some((m: { name: string }) => m.name === 'user:draft')))
        .toBe(false)

    await page.locator('.epicurrents-window__close').click()
    await expect(editor(page)).toHaveCount(0)

    // The rotate control goes back to the montage shown before the editor, and on to the saved one again.
    await page.keyboard.press('Digit0')
    await expect.poll(() => activeMontage(page)).toBe(before)
    await page.keyboard.press('Digit0')
    await expect.poll(() => activeMontage(page)).toBe(saved.template.name)
    expect(unexpectedFailures(problems)).toEqual([])
    await attachWarnings(problems)
})

test('a saved montage opens again from the Edit menu, and closing it with changes asks first', async ({ page }) => {
    const problems = collectProblems(page)
    await openEeg(page)
    await chooseFromEditMenu(page, 'New montage…')
    await editor(page).locator('.kind', { hasText: 'Grouped' }).click()
    await editor(page).locator('wa-button', { hasText: 'Add a left and right chain' }).click()
    await electrode(page, 'Fp1').click()
    await electrode(page, 'F7').click()
    await editor(page).locator('footer wa-button', { hasText: /^\s*Save\s*$/ }).click()
    await expect.poll(async () => (await storedMontages(page)).length).toBe(1)
    const [saved] = await storedMontages(page)
    await page.locator('.epicurrents-window__close').click()
    await expect(editor(page)).toHaveCount(0)

    // The montage shown is the saved one, so the editor opens on it.
    await chooseFromEditMenu(page, 'Edit montages…')
    await expect(editor(page).locator('section.edit')).toBeVisible()
    await electrode(page, 'T7').click()
    await electrode(page, 'P7').click()
    await expect.poll(() => activeMontage(page)).toBe('user:draft')
    // Saving keeps it the same montage rather than storing a copy.
    await editor(page).locator('footer wa-button', { hasText: /^\s*Save\s*$/ }).click()
    await expect.poll(() => activeMontage(page)).toBe(saved.template.name)
    const stored = await storedMontages(page)
    expect(stored.map(m => m.id)).toEqual([saved.id])
    expect(stored[0].template.name).toBe(saved.template.name)
    await electrode(page, 'O1').click()
    await expect.poll(() => activeMontage(page)).toBe('user:draft')
    // Closing with the change unsaved keeps the window open to ask about it.
    await page.locator('.epicurrents-window__close').click()
    await expect(editor(page).locator('.confirm')).toBeVisible()
    await editor(page).locator('.confirm wa-button', { hasText: 'Discard' }).click()
    await expect(editor(page)).toHaveCount(0)
    await expect.poll(() => activeMontage(page)).toBe(saved.template.name)

    // A montage other than the user's opens the list.
    await page.keyboard.press('Digit0')
    await expect.poll(() => activeMontage(page)).not.toBe(saved.template.name)
    await chooseFromEditMenu(page, 'Edit montages…')
    await expect(editor(page).locator('section.list')).toBeVisible()
    expect(unexpectedFailures(problems)).toEqual([])
    await attachWarnings(problems)
})

test('a chain listed between the two sides of a pair is shown between them', async ({ page }) => {
    const problems = collectProblems(page)
    await openEeg(page)
    await chooseFromEditMenu(page, 'New montage…')
    await editor(page).locator('.kind', { hasText: 'Grouped' }).click()
    await editor(page).locator('wa-button', { hasText: 'Add a left and right chain' }).click()
    await electrode(page, 'Fp1').click()
    await electrode(page, 'F7').click()
    await editor(page).locator('wa-button', { hasText: 'Add a midline chain' }).click()
    await electrode(page, 'Fz').click()
    await electrode(page, 'Cz').click()
    await expect.poll(() => shownChannels(page)).toEqual(['fp1-f7', 'fp2-f8', 'fz-cz'])
    // Move the midline chain above the contralateral one.
    await editor(page).locator('.group', { hasText: 'Fz-Cz' }).locator('.group-header wa-button').first().click()
    await expect.poll(() => shownChannels(page)).toEqual(['fp1-f7', 'fz-cz', 'fp2-f8'])
    // Polygraphic signals go into a polygraphic group selected in the list, so until one is, only a new group can be
    // added; they raise no problem on a recording lacking them.
    const menu = editor(page).locator('.polygraphic-menu')
    const signal = (label: string) => menu.locator('wa-dropdown-item', { hasText: label }).first()
    await menu.locator('wa-button[slot="trigger"]').click()
    await expect(signal('RESP')).toHaveAttribute('disabled')
    await signal('Add a new polygraphic group').click()
    await menu.locator('wa-button[slot="trigger"]').click()
    await signal('RESP').click()
    const group = editor(page).locator('.group', { hasText: 'RESP' })
    await expect(group).toBeVisible()
    await menu.locator('wa-button[slot="trigger"]').click()
    // A signal the group has is not offered again.
    await expect(signal('RESP')).toHaveAttribute('disabled')
    await page.keyboard.press('Escape')
    // The preview follows a change after a short wait, and reports its problems once it has.
    await page.waitForTimeout(1_000)
    await expect(editor(page).locator('footer .problems')).toHaveCount(0)

    // Re-referencing every derivation asks first while some are bipolar, and applies at once when none are.
    const referenceAll = (label: string) => editor(page).locator('.apply-all wa-button', { hasText: label }).click()
    const confirm = editor(page).locator('.confirm')
    await referenceAll('common average')
    await expect(confirm).toContainText('2 derivations are bipolar')
    await confirm.locator('wa-button', { hasText: 'Cancel' }).click()
    await expect.poll(() => shownChannels(page)).toEqual(['fp1-f7', 'fz-cz', 'fp2-f8'])
    await referenceAll('common average')
    await confirm.locator('wa-button', { hasText: 'Re-reference them' }).click()
    await expect.poll(() => shownChannels(page)).toEqual(['fp1-avg', 'fz-avg', 'fp2-avg'])
    await referenceAll('recording reference')
    await expect(confirm).toHaveCount(0)
    await expect.poll(() => shownChannels(page)).toEqual(['fp1', 'fz', 'fp2'])
    expect(unexpectedFailures(problems)).toEqual([])
    await attachWarnings(problems)
})

test('pinned montages are selected with Shift and a number, and survive a reload', async ({ page }) => {
    const problems = collectProblems(page)
    // A montage saved and pinned in an earlier session, as the browser keeps it.
    await page.addInitScript(() => {
        if (window.localStorage.getItem('epicurrents.montages')) {
            return
        }
        const derivation = (active: string, reference: string) => ({
            active, label: `${active}-${reference}`, laterality: '', modality: 'eeg', name: `${active}-${reference}`,
            reference: [reference], unit: 'uV',
        })
        window.localStorage.setItem('epicurrents.montages', JSON.stringify({
            deleted: [],
            montages: [{
                id: 'e2e', modifiedAt: 1, pinnedAt: 1, setup: 'default:10-20',
                template: {
                    description: '', label: 'Pinned chain', name: 'user:e2e', reference: null,
                    groups: [{
                        channels: [derivation('fz', 'cz'), derivation('cz', 'pz')], laterality: 'z', name: 'midline',
                    }],
                },
            }],
            version: 1,
        }))
    })
    await openEeg(page)
    expect(await withRecording(page, r => r.montages.some((m: { name: string }) => m.name === 'user:e2e'))).toBe(true)
    await page.keyboard.press('Shift+Digit1')
    await expect.poll(() => activeMontage(page)).toBe('user:e2e')
    await expect.poll(() => shownChannels(page)).toEqual(['fz-cz', 'cz-pz'])
    // A plain number still selects a core montage.
    await page.keyboard.press('Digit1')
    await expect.poll(() => activeMontage(page)).not.toBe('user:e2e')
    expect(unexpectedFailures(problems)).toEqual([])
    await attachWarnings(problems)
})

test('an electrode is left out of the average reference from the signal menu, with its homologue', async ({ page }) => {
    const problems = collectProblems(page)
    await openEeg(page)
    await chooseFromMontageMenu(page, 'Average')
    await expect.poll(() => activeMontage(page)).toMatch(/:avg$/)
    // Right-click the first channel, Fp1-AVG, on the plot.
    const plot = page.locator('[data-component="eeg-plot"]').first()
    const box = (await plot.boundingBox())!
    const fp1Y = await withRecording(page, r => {
        const channel = r.activeMontage.visibleChannels[0]
        return 1 - channel.offset.baseline
    })
    await plot.click({ button: 'right', position: { x: box.width/2, y: box.height*fp1Y } })
    await page.locator('wa-dropdown-item', { hasText: 'Leave Fp1 and Fp2 out of the average reference' }).click()
    await expect.poll(() => withRecording(page, r => r.activeMontage.averageExclusions)).toEqual(['fp1', 'fp2'])
    const reference = await withRecording(page, r => r.activeMontage.config.channels[0].reference as string[])
    expect(reference).not.toContain('fp1')
    expect(reference).not.toContain('fp2')
    expect(unexpectedFailures(problems)).toEqual([])
    await attachWarnings(problems)
})
