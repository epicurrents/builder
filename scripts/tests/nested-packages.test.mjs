/**
 * A package is refused a build for a nested `@epicurrents` copy it holds, not for an empty directory left where one
 * was deleted.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { nestedEpicurrentsPackages } from '../util.mjs'

let pkgDir = ''

beforeEach(() => {
    pkgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-nested-'))
})

afterEach(() => {
    fs.rmSync(pkgDir, { force: true, recursive: true })
})

describe('nested @epicurrents packages', () => {
    it('finds none in a package with no node_modules', () => {
        assert.deepEqual(nestedEpicurrentsPackages(pkgDir), [])
    })

    it('finds none in an empty @epicurrents directory', () => {
        fs.mkdirSync(path.join(pkgDir, 'node_modules', '@epicurrents'), { recursive: true })
        assert.deepEqual(nestedEpicurrentsPackages(pkgDir), [])
    })

    it('names each package installed in it', () => {
        const scope = path.join(pkgDir, 'node_modules', '@epicurrents')
        fs.mkdirSync(path.join(scope, 'core'), { recursive: true })
        fs.mkdirSync(path.join(scope, 'edf-reader'), { recursive: true })
        assert.deepEqual(nestedEpicurrentsPackages(pkgDir), ['core', 'edf-reader'])
    })
})
