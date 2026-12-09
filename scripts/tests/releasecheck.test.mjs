/**
 * A release is refused from a checkout that is not on its branch, not clean or not level with its remote.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { checkoutProblems, releaseSources } from '../releasecheck.mjs'

let base = ''
let origin = ''
let work = ''

/** Run git in `cwd` without the user's signing or hooks, which a throwaway repository has no use for. */
const git = (cwd, ...args) => execFileSync('git', [
    '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'user.name=Test',
    '-c', 'user.email=test@example.invalid',
    ...args,
], { cwd, stdio: 'pipe' }).toString()

/** Commit a change to `file` in `cwd`. */
const commit = (cwd, file = 'a.txt') => {
    fs.appendFileSync(path.join(cwd, file), 'x\n')
    git(cwd, 'add', file)
    git(cwd, 'commit', '-q', '-m', 'change')
}

beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-release-'))
    origin = path.join(base, 'origin.git')
    work = path.join(base, 'work')
    git(base, 'init', '-q', '--bare', '-b', 'main', origin)
    git(base, 'clone', '-q', origin, work)
    git(work, 'checkout', '-q', '-b', 'main')
    commit(work)
    git(work, 'push', '-q', '-u', 'origin', 'main')
})

afterEach(() => {
    fs.rmSync(base, { force: true, recursive: true })
})

describe('a checkout a release may build from', () => {
    it('passes when on main, clean and level with origin', () => {
        assert.deepEqual(checkoutProblems(work, 'main'), [])
    })

    it('ignores what .gitignore leaves out', () => {
        fs.writeFileSync(path.join(work, '.gitignore'), 'dist\n')
        git(work, 'add', '.gitignore')
        git(work, 'commit', '-q', '-m', 'ignore')
        git(work, 'push', '-q')
        fs.mkdirSync(path.join(work, 'dist'))
        fs.writeFileSync(path.join(work, 'dist', 'out.js'), '')
        assert.deepEqual(checkoutProblems(work, 'main'), [])
    })
})

describe('a checkout a release may not build from', () => {
    it('is on another branch', () => {
        git(work, 'checkout', '-q', '-b', 'feat/x')
        assert.match(checkoutProblems(work, 'main').join('\n'), /on feat\/x, not main/)
    })

    it('is detached', () => {
        git(work, 'checkout', '-q', '--detach')
        assert.match(checkoutProblems(work, 'main').join('\n'), /detached/)
    })

    it('has a modified file', () => {
        fs.appendFileSync(path.join(work, 'a.txt'), 'y\n')
        assert.match(checkoutProblems(work, 'main').join('\n'), /uncommitted/)
    })

    it('has an untracked file', () => {
        fs.writeFileSync(path.join(work, 'new.txt'), '')
        assert.match(checkoutProblems(work, 'main').join('\n'), /uncommitted/)
    })

    it('has a commit origin does not', () => {
        commit(work)
        assert.match(checkoutProblems(work, 'main').join('\n'), /1 commit\(s\) ahead of origin\/main/)
    })

    it('lacks a commit origin has, which only a fetch can see', () => {
        const other = path.join(base, 'other')
        git(base, 'clone', '-q', origin, other)
        commit(other, 'b.txt')
        git(other, 'push', '-q')
        assert.deepEqual(checkoutProblems(work, 'main', { fetch: false }), [])
        assert.match(checkoutProblems(work, 'main').join('\n'), /1 commit\(s\) behind origin\/main/)
    })

    it('cannot reach its remote', () => {
        git(work, 'remote', 'set-url', 'origin', path.join(base, 'gone.git'))
        assert.match(checkoutProblems(work, 'main').join('\n'), /could not fetch origin/)
    })

    it('has another repository as origin than the one a release clones', () => {
        const problems = checkoutProblems(work, 'main', { repository: 'https://github.com/epicurrents/core' })
        assert.match(problems.join('\n'), /as origin, and a release clones https:\/\/github.com\/epicurrents\/core/)
    })

    it('is not a git checkout at all', () => {
        const plain = path.join(base, 'plain')
        fs.mkdirSync(plain)
        assert.match(checkoutProblems(plain, 'main').join('\n'), /not a git checkout/)
    })
})

describe('the origin of a checkout', () => {
    it('matches the repository a release clones when it is the SSH form of it', () => {
        git(work, 'remote', 'set-url', 'origin', 'git@github.com:Epicurrents/core.git')
        const problems = checkoutProblems(work, 'main', {
            fetch: false,
            repository: 'https://github.com/epicurrents/core',
        })
        assert.deepEqual(problems, [])
    })
})

describe('the sources a release builds from', () => {
    it('forms each repository as setup clones it, with the branch defaulting to main', () => {
        const sources = releaseSources(new Map([
            ['util', { packages: [{ name: 'scoped-event-log' }], repository: 'https://github.com/sam-19' }],
            ['epicurrents', {
                packages: [{ name: 'core', branch: 'release' }],
                repository: 'https://github.com/epicurrents/',
            }],
            ['interface', { name: 'interface', rename: true, repository: 'https://github.com/epicurrents/interface' }],
        ]))
        assert.deepEqual(Object.fromEntries(sources), {
            'util/scoped-event-log': { branch: 'main', repository: 'https://github.com/sam-19/scoped-event-log' },
            'epicurrents/core': { branch: 'release', repository: 'https://github.com/epicurrents/core' },
            'interface': { branch: 'main', repository: 'https://github.com/epicurrents/interface' },
        })
    })
})
