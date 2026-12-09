/**
 * A script knows it was started directly however its path was written, and a remote is compared in its public form.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { isMain, publicRemote } from '../util.mjs'

const started = process.argv[1]
let dir = ''

beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'builder-util-')))
})

afterEach(() => {
    process.argv[1] = started
    fs.rmSync(dir, { force: true, recursive: true })
})

describe('the script node was started with', () => {
    it('is recognised through a symbolic link to its directory', () => {
        fs.mkdirSync(path.join(dir, 'real'))
        const script = path.join(dir, 'real', 'script.mjs')
        fs.writeFileSync(script, '')
        fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'linked'))
        process.argv[1] = path.join(dir, 'linked', 'script.mjs')
        assert.equal(isMain(script), true)
    })

    it('is not a module that another script imported', () => {
        const script = path.join(dir, 'script.mjs')
        fs.writeFileSync(script, '')
        fs.writeFileSync(path.join(dir, 'other.mjs'), '')
        process.argv[1] = path.join(dir, 'other.mjs')
        assert.equal(isMain(script), false)
    })
})

describe('a remote in its public form', () => {
    it('is the HTTPS address of an SSH remote', () => {
        assert.equal(publicRemote('git@github.com:epicurrents/core.git'), 'https://github.com/epicurrents/core')
        assert.equal(publicRemote('ssh://git@github.com/epicurrents/core'), 'https://github.com/epicurrents/core')
    })

    it('is an HTTPS remote without its suffix', () => {
        assert.equal(publicRemote('https://github.com/epicurrents/core.git'), 'https://github.com/epicurrents/core')
    })
})
