/**
 * Magnetoencephalography edition registrar.
 *
 * Composes the study importers for the `meg` modality, each wrapped in a `MegStudyLoader`. A recording opens in the EEG
 * interface and is decoded by the EEG reader worker, so the worker override is keyed `eeg` and this registrar adds no
 * interface module of its own; it relies on the EEG registrar having run, which an edition listing `meg` must do.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import type { SetupContext } from '@epicurrents/interface'
import { EdfExporter, EdfImporter, EdfWorkerSubstitute } from '@epicurrents/edf-reader'
import * as megModule from '@epicurrents/meg-module'
import { edfWorker, edfWriterWorker } from '../workers/edf'

/** Register the EDF/BDF importers of the `meg` modality. */
export const registerMeg = ({ app, useSAB }: SetupContext) => {
    const edfLoader = new EdfImporter()
    edfLoader.setWorkerOverride('eeg', () => {
        const eegSAB = window.__EPICURRENTS__.RUNTIME!.SETTINGS.getFieldValue('eeg.useMemoryManager')
        return useSAB && eegSAB ? edfWorker() : new EdfWorkerSubstitute()
    })
    const edfExporter = new EdfExporter()
    edfExporter.setWorkerOverride(edfWriterWorker)
    const megEdfLoader = new megModule.MegStudyLoader('MegEdfLoader', ['eeg'], edfLoader, edfExporter)
    app.registerStudyImporter('meg/edf-file', 'Open MEG (EDF)', 'file', megEdfLoader)
    app.registerStudyImporter('meg/edf-url', 'Open MEG from URL', 'url', megEdfLoader)
}
