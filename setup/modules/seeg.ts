/**
 * Stereo-EEG edition registrar.
 *
 * Composes the study importers for the `seeg` modality, each wrapped in a `SeegStudyLoader`, and the interface's
 * stereo-EEG presentation. A recording opens in the EEG interface and is decoded by the EEG reader worker, so the
 * worker override is keyed `eeg` and this registrar adds no interface module of its own: the presentation is
 * registered with the EEG interface module instead, keyed by the recording's setup. It relies on the EEG registrar
 * having run, which an edition listing `seeg` must do.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import type { SetupContext } from '@epicurrents/interface'
import { EdfExporter, EdfImporter, EdfWorkerSubstitute } from '@epicurrents/edf-reader'
import * as seegModule from '@epicurrents/seeg-module'
import { registerSeegPresentation } from '@epicurrents/interface/modules/seeg'
import { edfWorker, edfWriterWorker } from '../workers/edf'

/** Register the EDF/BDF importers of the `seeg` modality and its presentation in the EEG viewer. */
export const registerSeeg = ({ app, useSAB }: SetupContext) => {
    const edfLoader = new EdfImporter()
    edfLoader.setWorkerOverride('eeg', () => {
        const eegSAB = window.__EPICURRENTS__.RUNTIME!.SETTINGS.getFieldValue('eeg.useMemoryManager')
        return useSAB && eegSAB ? edfWorker() : new EdfWorkerSubstitute()
    })
    const edfExporter = new EdfExporter()
    edfExporter.setWorkerOverride(edfWriterWorker)
    const seegEdfLoader = new seegModule.SeegStudyLoader('SeegEdfLoader', ['eeg'], edfLoader, edfExporter)
    app.registerStudyImporter('seeg/edf-file', 'Open stereo-EEG (EDF)', 'file', seegEdfLoader)
    app.registerStudyImporter('seeg/edf-url', 'Open stereo-EEG from URL', 'url', seegEdfLoader)
    registerSeegPresentation()
}
