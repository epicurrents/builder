/**
 * Electromyography (EMG) edition registrar.
 *
 * Composes the core EMG module, its WAV and EDF study importers, and the interface
 * EMG UI. A WAV is read as a device writes it, and an EDF is what a host stores an
 * EMG export as once converted. See setup/index.ts for why this composition lives
 * in the builder rather than in a package.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import type { SetupContext } from '@epicurrents/interface'
import * as interfaceEmgModule from '@epicurrents/interface/modules/emg'
import * as emgModule from '@epicurrents/emg-module'
import { EdfImporter, EdfWorkerSubstitute } from '@epicurrents/edf-reader'
import { WavImporter, WavWorkerSubstitute } from '@epicurrents/wav-reader'
import { edfWorker } from '../workers/edf'
import { wavWorker } from '../workers/wav'

/** Register the EMG module, its WAV and EDF importers and the interface EMG UI. */
export const registerEmg = ({ app, useSAB, registerInterfaceModule }: SetupContext) => {
    app.registerModule('emg', emgModule)
    const wavImporter = new WavImporter()
    wavImporter.setWorkerOverride('emg', () => {
        const emgSAB = window.__EPICURRENTS__.RUNTIME!.SETTINGS.getFieldValue('emg.useMemoryManager')
        return useSAB && emgSAB ? wavWorker() : new WavWorkerSubstitute()
    })
    const emgLoader = new emgModule.EmgStudyLoader('EmgWavLoader', wavImporter)
    app.registerStudyImporter('emg/wav-file', 'Open WAV file', 'file', emgLoader)
    app.registerStudyImporter('emg/wav-folder', 'Open WAV files from folder', 'folder', emgLoader)
    app.registerStudyImporter('emg/wav-url', 'Open WAV from URL', 'url', emgLoader)
    const edfImporter = new EdfImporter()
    edfImporter.setWorkerOverride('emg', () => {
        const emgSAB = window.__EPICURRENTS__.RUNTIME!.SETTINGS.getFieldValue('emg.useMemoryManager')
        return useSAB && emgSAB ? edfWorker() : new EdfWorkerSubstitute()
    })
    const emgEdfLoader = new emgModule.EmgStudyLoader('EmgEdfLoader', edfImporter)
    app.registerStudyImporter('emg/edf-file', 'Open EDF file', 'file', emgEdfLoader)
    app.registerStudyImporter('emg/edf-folder', 'Open EDF files from folder', 'folder', emgEdfLoader)
    app.registerStudyImporter('emg/edf-url', 'Open EDF from URL', 'url', emgEdfLoader)
    registerInterfaceModule('emg', interfaceEmgModule)
}
