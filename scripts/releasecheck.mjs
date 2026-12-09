/**
 * Refuse to tag a release from a tree the release workflow would not build.
 *
 * The workflow builds the builder at the tagged commit, clones every public package at its branch head, and installs
 * with `npm ci` against the committed lock. A local tree holds those sources only when the builder and every public
 * package are checked out from the repository the workflow clones, on their release branch, with no uncommitted
 * change and level with their remote, and the lock describes the public workspace. `npm run release:check` checks
 * all five and names every problem it finds. `--no-fetch` skips fetching the remotes, which leaves a checkout that
 * is behind its remote undetected.
 *
 * Passing says the workflow will build these commits against this lock. It does not say the build succeeds: a
 * maintainer's tree also holds private packages, and an import that resolves only through one of them compiles
 * locally and fails in a tree without it. The workflow's manual dry run answers that before a tag does.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { packages, rootDir } from './env.mjs'
import { lockPublic, nestedCopiesProblem, publicWorkspaceDirs } from './lock.mjs'
import { isMain, parseArgs, publicRemote } from './util.mjs'

/** Run git in `cwd` and return its trimmed output. */
function git (cwd, ...args) {
    return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
}

/**
 * What keeps the checkout at `dir` from being built for a release, as one sentence per problem.
 * @param {string} dir - Checkout to inspect.
 * @param {string} branch - Branch a release builds it from.
 * @param {object} options - `fetch` to bring its remote-tracking branch up to date first (optional, defaults to true), `label` to name the checkout by in the problems (optional, defaults to its directory name), `repository` as the URL a release clones it from, which its `origin` has to be (optional, unchecked when absent).
 * @returns {string[]} - Problems; empty when the checkout is releasable.
 */
export function checkoutProblems (dir, branch, { fetch = true, label: name = path.basename(dir), repository } = {}) {
    try {
        if (git(dir, 'rev-parse', '--show-toplevel') !== fs.realpathSync(dir)) {
            return [`${name} is not a git checkout.`]
        }
    } catch {
        return [`${name} is not a git checkout.`]
    }
    const problems = []
    if (repository) {
        // Level with origin means nothing when origin is a fork or a mirror of what the workflow clones.
        let origin = null
        try {
            origin = git(dir, 'remote', 'get-url', 'origin')
        } catch {
            // No origin at all, which the comparison below reports.
        }
        if (publicRemote(origin)?.toLowerCase() !== publicRemote(repository).toLowerCase()) {
            problems.push(`${name} has ${origin || 'no remote'} as origin, and a release clones ${repository}.`)
        }
    }
    const head = git(dir, 'rev-parse', '--abbrev-ref', 'HEAD')
    if (head === 'HEAD') {
        problems.push(`${name} is detached, not on ${branch}.`)
    } else if (head !== branch) {
        problems.push(`${name} is on ${head}, not ${branch}.`)
    }
    if (git(dir, 'status', '--porcelain')) {
        problems.push(`${name} has uncommitted changes.`)
    }
    if (fetch) {
        try {
            git(dir, 'fetch', '--quiet', 'origin', branch)
        } catch {
            problems.push(`${name} could not fetch origin/${branch}, so whether it is level with it is unknown.`)
            return problems
        }
    }
    const remote = `origin/${branch}`
    let counts
    try {
        counts = git(dir, 'rev-list', '--left-right', '--count', `HEAD...${remote}`).split(/\s+/).map(Number)
    } catch {
        problems.push(`${name} has no ${remote} to compare with.`)
        return problems
    }
    const [ahead, behind] = counts
    if (ahead) {
        problems.push(`${name} is ${ahead} commit(s) ahead of ${remote}; push them first.`)
    }
    if (behind) {
        problems.push(`${name} is ${behind} commit(s) behind ${remote}; pull them first.`)
    }
    return problems
}

/**
 * The branch and the repository a release builds each registered package from, keyed by its directory relative to
 * the root. The repository is formed as setup forms the URL it clones.
 * @param {Map<string, object>} registry - Package registry in the shape of `packages` in `scripts/env.mjs` (optional, defaults to it).
 * @returns {Map<string, { branch: string, repository: string }>} - Sources by member directory.
 */
export function releaseSources (registry = packages) {
    const sources = new Map()
    for (const [group, value] of registry) {
        const members = Array.isArray(value.packages)
            ? value.packages.map(pkg => [`${group}/${pkg.name}`, pkg])
            : [[value.name, value]]
        for (const [dir, pkg] of members) {
            const base = (pkg.repository || value.repository).replace(/\/$/, '')
            sources.set(dir, {
                branch: pkg.branch || 'main',
                repository: pkg.rename ? base : `${base}/${pkg.name}`,
            })
        }
    }
    return sources
}

/**
 * Every problem in the builder and its public packages, the lock included.
 * @param {object} options - `fetch` as in `checkoutProblems` (optional, defaults to true).
 * @returns {string[]} - Problems; empty when a release may be tagged.
 */
export function releaseProblems ({ fetch = true } = {}) {
    const builder = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).repository.url
    const problems = checkoutProblems(rootDir, 'main', {
        fetch,
        label: 'builder',
        repository: builder.replace(/^git\+/, ''),
    })
    const sources = releaseSources()
    const missing = []
    for (const dir of publicWorkspaceDirs()) {
        const full = path.join(rootDir, dir)
        if (!fs.existsSync(full)) {
            missing.push(dir)
            continue
        }
        const { branch, repository } = sources.get(dir)
        problems.push(...checkoutProblems(full, branch, { fetch, label: dir, repository }))
    }
    if (missing.length) {
        problems.push(`Public packages not on disk: ${missing.join(', ')}. Run \`npm run setup\` first.`)
        return problems
    }
    // Last, and caught: npm failing here must not cost the report of what the checkouts already showed.
    let lock
    try {
        lock = lockPublic(rootDir, { check: true })
    } catch (error) {
        problems.push(
            'The lock could not be checked, because npm failed to resolve the public workspace ' +
            `(${String(error.message).split('\n')[0]}).`
        )
        return problems
    }
    if (lock.nested.length) {
        problems.push(nestedCopiesProblem(lock.nested))
    } else if (lock.changed) {
        problems.push(
            'package-lock.json does not describe the public workspace. Run `npm run lock:public` and commit it.'
        )
    }
    return problems
}

if (isMain(import.meta.filename)) {
    const fetch = parseArgs().options.get('no-fetch') !== true
    const problems = releaseProblems({ fetch })
    if (problems.length) {
        console.error('✗ Not ready to tag a release:')
        for (const problem of problems) {
            console.error(`  - ${problem}`)
        }
        process.exitCode = 1
    } else {
        console.info(
            '✓ The builder and every public package are on their branch, clean and pushed, and the lock is current.'
        )
        console.info(
            '  This does not build anything. Run the release workflow by hand for a dry run of the edition before ' +
            'tagging it.'
        )
    }
}
