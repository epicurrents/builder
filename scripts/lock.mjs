/**
 * Write the root lock for the public workspace, whatever else the working tree holds.
 *
 * The committed lock has to describe exactly the workspace a release installs with `npm ci`: every package
 * published from a public source and nothing else. A maintainer's tree carries private packages as well, and an
 * install there rewrites the lock for that wider tree. This script stages the root `package.json`, the current
 * lock and the `package.json` of each public package in a temporary directory, resolves the lock there with
 * `npm install --package-lock-only`, and copies it back. Starting from the current lock keeps every version it
 * already pins that still satisfies its range, so the diff names only what the manifests changed.
 *
 * `npm run lock:public` writes the lock; `--check` reports whether it is current and writes nothing, exiting
 * non-zero when it is not. Every public package has to be on disk, since a lock written without one would leave
 * it out.
 *
 * A lock that nests a registry copy of a workspace package is refused in both modes. npm writes one whenever a
 * package declares a range its checked-out sibling does not satisfy, and such a lock installs cleanly with
 * `npm ci`, so nothing else stops it before the build that embeds a second core.
 *
 * The check compares bytes, which is stricter than `npm ci`: a version bump in a public package makes the lock
 * stale here though the install would still accept it, and another npm release may serialise the same graph
 * differently. Write and check the lock with the npm the release workflow installs with.
 * @package    epicurrents/builder
 * @copyright  2026 Sampsa Lohi
 * @license    Apache-2.0
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { packages, rootDir } from './env.mjs'
import { isMain, parseArgs } from './util.mjs'

/** Files at the workspace root that decide how npm resolves the lock. */
const ROOT_FILES = ['package.json', 'package-lock.json', '.npmrc']

/**
 * The directories of the public workspace members, relative to the root and in registry order.
 *
 * A grouped package sits in its group's directory and a single one at the root, which is where setup clones them.
 * External packages are not workspace members, and packages marked `public: false` are not part of the workspace a
 * release installs.
 * @param {Map<string, object>} registry - Package registry in the shape of `packages` in `scripts/env.mjs` (optional, defaults to it).
 * @returns {string[]} - Member directories, with forward slashes.
 */
export function publicWorkspaceDirs (registry = packages) {
    const dirs = []
    for (const [group, value] of registry) {
        const members = Array.isArray(value.packages)
            ? value.packages.map(pkg => ({ pkg, dir: `${group}/${pkg.name}` }))
            : [{ pkg: value, dir: value.name }]
        for (const { pkg, dir } of members) {
            if (pkg.public !== false && !pkg.external) {
                dirs.push(dir)
            }
        }
    }
    return dirs
}

/**
 * The registry copies of workspace packages a lock nests inside another package.
 *
 * A workspace package belongs in a lock once, as the link at `node_modules/<name>`. Any deeper `node_modules/<name>`
 * entry is a second copy resolved from the registry for a dependant whose range the workspace version falls outside.
 * @param {object} lock - Parsed `package-lock.json`.
 * @returns {string[]} - Lock paths of the nested copies, sorted.
 */
export function nestedWorkspaceCopies (lock) {
    const entries = Object.entries(lock.packages || {})
    const linked = entries
        .filter(([key, entry]) => entry.link && key.startsWith('node_modules/'))
        .map(([key]) => key.slice('node_modules/'.length))
    return entries
        .map(([key]) => key)
        .filter(key => linked.some(name => key.endsWith(`/node_modules/${name}`)))
        .sort()
}

/**
 * Copy the files the lock is resolved from into `dest`: the root files that exist and each member's `package.json`
 * at its own relative path.
 * @param {string} root - Workspace root to copy from.
 * @param {string} dest - Directory to stage the tree in.
 * @param {string[]} dirs - Member directories relative to the root.
 */
export function stageLockTree (root, dest, dirs) {
    const missing = dirs.filter(dir => !fs.existsSync(path.join(root, dir, 'package.json')))
    if (missing.length) {
        throw new Error(
            `The lock describes every public package, and these are not on disk: ${missing.join(', ')}. ` +
            'Run `npm run setup` first.'
        )
    }
    fs.mkdirSync(dest, { recursive: true })
    for (const file of ROOT_FILES) {
        if (fs.existsSync(path.join(root, file))) {
            fs.copyFileSync(path.join(root, file), path.join(dest, file))
        }
    }
    for (const dir of dirs) {
        fs.mkdirSync(path.join(dest, dir), { recursive: true })
        fs.copyFileSync(path.join(root, dir, 'package.json'), path.join(dest, dir, 'package.json'))
    }
}

/**
 * Resolve the public lock and, unless checking, write it to the root. A lock that nests a copy of a workspace
 * package is never written.
 * @param {string} root - Workspace root (optional, defaults to the builder's).
 * @param {object} options - `check` to compare without writing, `registry` to read members from (optional).
 * @returns {{ changed: boolean, nested: string[] }} - Whether the resolved lock differs from the one at the root, and the nested copies of workspace packages it holds.
 */
export function lockPublic (root = rootDir, { check = false, registry = packages } = {}) {
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-lock-'))
    try {
        stageLockTree(root, stage, publicWorkspaceDirs(registry))
        execFileSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], {
            cwd: stage,
            stdio: ['ignore', 'pipe', 'inherit'],
        })
        const resolved = fs.readFileSync(path.join(stage, 'package-lock.json'), 'utf8')
        const target = path.join(root, 'package-lock.json')
        const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null
        const changed = resolved !== current
        const nested = nestedWorkspaceCopies(JSON.parse(resolved))
        if (changed && !check && !nested.length) {
            fs.writeFileSync(target, resolved)
        }
        return { changed, nested }
    } finally {
        fs.rmSync(stage, { force: true, recursive: true })
    }
}

/**
 * One sentence naming the nested copies in a lock and what corrects them.
 * @param {string[]} nested - Lock paths, as `nestedWorkspaceCopies` returns them.
 */
export function nestedCopiesProblem (nested) {
    return (
        `The public lock nests a registry copy of a workspace package: ${nested.join(', ')}. A package declares a ` +
        'range its checked-out sibling does not satisfy; correct the range, then run `npm run lock:public`.'
    )
}

if (isMain(import.meta.filename)) {
    const check = parseArgs().options.get('check') === true
    const { changed, nested } = lockPublic(rootDir, { check })
    if (nested.length) {
        console.error(`✗ ${nestedCopiesProblem(nested)}`)
        if (!check) {
            console.error('  package-lock.json was left as it was.')
        }
        process.exitCode = 1
    } else if (check && changed) {
        console.error('✗ package-lock.json does not describe the public workspace. Run `npm run lock:public`.')
        process.exitCode = 1
    } else if (changed) {
        console.info('✓ package-lock.json rewritten for the public workspace. Review the diff before committing it.')
    } else {
        console.info('✓ package-lock.json describes the public workspace.')
    }
}
