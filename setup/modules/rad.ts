/**
 * Radiology edition registrar.
 *
 * The edition reads nothing of a radiology study: the host lists each study by the address of a viewer page it serves,
 * and the radiology view frames that page. This composes only the interface's radiology module; no reader package,
 * worker or core module package is involved.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import type { SetupContext } from '@epicurrents/interface'
import { registerRadiology } from '@epicurrents/interface/modules/rad'

/** Register the radiology view's module and its `rad/viewer-url` importer. */
export const registerRad = (ctx: SetupContext) => registerRadiology(ctx)
