/**
 * Build existing packages from source.
 *
 * Scope the run positionally (`epicurrents`, `epicurrents/core`) or to an edition with
 * `--profile <name>`. A package holding a nested `@epicurrents` copy is refused and the
 * others still build, but the run exits non-zero and names every refused package.
 * @package    epicurrents/builder
 * @copyright  2025 Sampsa Lohi
 * @license    Apache-2.0
 */

import fs from 'fs'
import { getScopeComponents, nestedEpicurrentsPackages, run, sep } from './util.mjs'
import { packages, rootDir } from './env.mjs'
import { resolveSelection } from './profile.mjs'

/** Packages refused a build in this run, with the nested copies that refused them. */
const refused = []

export function buildDependency (pkg, dir) {
    const pkgDir = [dir, pkg.name].join(sep)
    if (!fs.existsSync(pkgDir) || !fs.lstatSync(pkgDir).isDirectory()) {
        console.warn(`Package ${pkg.name} directory does not exist, skipping.`)
        return
    }
    if (pkg.external) {
        console.info(`Package ${pkg.name} is external, manual build required.`)
        return
    }
    const nested = nestedEpicurrentsPackages(pkgDir)
    if (nested.length) {
        console.error(`Package ${pkg.name} has a nested @epicurrents copy (${nested.join(', ')}), please clean it first.`)
        refused.push(`${pkg.name} (${nested.join(', ')})`)
        return
    }
    console.debug(`Building package ${pkg.name}.`)
    run(pkg.build || 'npm run build', pkgDir)
    console.debug(`Package ${pkg.name} built.`)
}
console.info("Building packages...")
const { scopes, includes } = await resolveSelection()
for (const [key, value] of packages) {
    for (const [namespace, pkgName] of getScopeComponents(...scopes)) {
        if ((namespace === key || namespace === 'all') || !namespace.length) {
            if (Object.hasOwn(value, 'packages')) {
                const { packages } = value
                packages.forEach(pkg => {
                    if ((pkg.name === pkgName || !pkgName?.length) && includes(key, pkg.name)) {
                        buildDependency(pkg, `${[rootDir, key].join(sep)}`)
                    }
                })
            } else if (Object.hasOwn(value, 'name')) {
                if (includes(key, value.name)) {
                    buildDependency(value, rootDir)
                }
            }
        }
    }
}
if (refused.length) {
    console.error(
        `\nRefused to build ${refused.length} ${refused.length === 1 ? 'package' : 'packages'} holding a nested ` +
        `@epicurrents copy: ${refused.join('; ')}.\nRun \`npm run clean -- --include-private\` and build again.`
    )
    process.exit(1)
}
console.info("Done building packages.")
