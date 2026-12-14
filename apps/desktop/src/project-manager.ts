/** Desktop profile initialization and native recovery. */

import {
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  closeSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  DESKTOP_HOST_PACKAGE,
  desktopCorePackageOverrides,
  verifyDesktopCorePackageSet,
} from './core-package-set.ts'
import type { DesktopPaths } from './paths.ts'
import type { DesktopRelease } from './release.ts'
import { readDesktopRuntime } from './runtime-tree.ts'
import { initProfile, readProfileManifest, writeProfileBundles, removeLinkProjections, sanitizeProfile } from '@deepseek-ai/dsh-app-boot'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { PROFILE_TEMPLATES, type ProfileTemplate } from '@deepseek-ai/dsh-official-bundles'

const PROJECT_NAME = '@deepseek-ai/dsh-desktop-runtime'
const DSH_PACKAGE = '@deepseek-ai/dsh'
const CORE_BUILD_PACKAGE = '@deepseek-ai/dsh-subprocess-local'
const WEB_PROFILE = PROFILE_TEMPLATES.web as ProfileTemplate
export const OPC_DESKTOP_BUNDLE = 'dsh-plugin-opc'
export const DSHMARKET_DESKTOP_BUNDLE = 'dshmarket'
export const DEFAULT_DESKTOP_BUNDLES = [
  OPC_DESKTOP_BUNDLE,
  DSHMARKET_DESKTOP_BUNDLE,
  'dsh-connect-workbuddy',
  'dsh-better-sidebar',
  'dsh-free-search',
  'dsh-browser-cdp',
  '@deepseek-ai/dsh-cua-bundle',
  '@michengai/dsh-skills-manager',
  '@michengai/dsh-codex-ui',
  'billion-context',
  'dsh-univer-office',
] as const

const DESKTOP_BUNDLES = [...WEB_PROFILE.bundles, DESKTOP_HOST_PACKAGE, ...DEFAULT_DESKTOP_BUNDLES]
const WORKSPACE_SETTINGS = 'nodeLinker: hoisted\nautoInstallPeers: false\n'
function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, undefined, 2)}\n`, { mode: 0o600 })
}

function workspaceFile(overrides: Readonly<Record<string, string>> = {}): string {
  const entries = Object.entries(overrides).sort(([left], [right]) => left.localeCompare(right))
  const overrideSection = entries.length === 0
    ? ''
    : `overrides:\n${entries.map(([name, spec]) => `  ${JSON.stringify(name)}: ${JSON.stringify(spec)}`).join('\n')}\n`
  if (entries.length === 0) return `packages:\n  - .\n\n${WORKSPACE_SETTINGS}`
  const coreBuildSpec = overrides[CORE_BUILD_PACKAGE]
  const coreBuildKey = coreBuildSpec === undefined
    ? CORE_BUILD_PACKAGE
    : `${CORE_BUILD_PACKAGE}@${coreBuildSpec.replace('file:./', 'file:')}`
  return `packages:\n  - .\n\n${overrideSection}${WORKSPACE_SETTINGS}allowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  ${JSON.stringify(coreBuildKey)}: true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
}

function migrateProfileSettings(projectDir: string): void {
  const path = join(projectDir, 'pnpm-workspace.yaml')
  if (!existsSync(path)) return
  const legacy = `packages:\n  - .\n\n${WORKSPACE_SETTINGS}strictDepBuilds: true\nallowBuilds:\n  node-pty: true\n  koffi: true\n  fs-ext: true\n  "${CORE_BUILD_PACKAGE}": true\n  '@google/genai': false\n  protobufjs: false\n  node-addon-require-builtin: false\n`
  if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') === legacy) {
    writeFileSync(path, workspaceFile())
  }
}

/** Initializes the Desktop profile and disables third-party bundles during recovery. */
export class DesktopProjectManager {
  /**
   * @param paths - Electron-owned package state and reserved desktop profile paths.
   * @param runtime - location of the bundled application runtime.
   */
  constructor(
    readonly paths: DesktopPaths,
    readonly runtime: { readonly dsh: string; readonly executable?: string },
  ) {}

  /**
   * Back up the profile patch and disable third-party bundles without loading application resources.
   * The caller must stop the Host first.
   * @returns Backup path after the locked profile write, or undefined if the patch was absent.
   */
  async disableAllPlugins(): Promise<string | undefined> {
    return this.withLock(() => sanitizeProfile('dsh', this.paths.profile, DESKTOP_BUNDLES))
  }

  /**
   * Load application metadata and prepare the external plugin profile without installing packages.
   */
  async applyRelease(): Promise<void> {
    await this.withLock(async () => {
      // Validation only: an unreadable or mismatched runtime descriptor stops preparation before the Host starts.
      const { release } = readDesktopRuntime(this.runtime.dsh)
      migrateProfileSettings(this.paths.profile)
      createPluginProfile(this.paths.profile)
      removeLinkProjections(this.paths.profile)
      if (this.runtime.executable !== undefined) {
        await restoreRemovedOpcOnInstall(this.paths.profile, release.version, this.runtime.executable)
      }
    })
  }

  private async withLock<T>(operation: () => T | Promise<T>): Promise<T> {
    mkdirSync(this.paths.profile, { recursive: true, mode: 0o700 })
    const lockPath = join(realpathSync(this.paths.profile), 'lock')
    let descriptor: number
    try {
      descriptor = openSync(lockPath, 'wx', 0o600)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        const lock = lstatSync(lockPath)
        if (lock.isSymbolicLink() || !lock.isFile()) {
          throw new Error('desktop project: profile lock is not a regular file')
        }
        const owner = Number.parseInt(readFileSync(lockPath, 'utf8').trim(), 10)
        let active = !Number.isSafeInteger(owner) || owner <= 0
        if (!active) {
          try {
            process.kill(owner, 0)
            active = true
          } catch (signalError) {
            active = (signalError as NodeJS.ErrnoException).code !== 'ESRCH'
          }
        }
        if (active) throw new Error('desktop project: another profile operation is active')
        unlinkSync(lockPath)
        descriptor = openSync(lockPath, 'wx', 0o600)
      } else {
        throw error
      }
    }
    try {
      writeSync(descriptor, `${String(process.pid)}\n`)
      fsyncSync(descriptor)
      return await operation()
    } finally {
      closeSync(descriptor)
      unlinkSync(lockPath)
    }
  }
}

/** Create build-only project metadata for materializing the signed runtime. */
export function createRuntimeProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const packageSet = verifyDesktopCorePackageSet(projectDir, release.version)
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: desktopCorePackageOverrides(packageSet),
    dsh: { profile: { bundles: [...DESKTOP_BUNDLES] } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(
    join(projectDir, 'pnpm-workspace.yaml'),
    workspaceFile(desktopCorePackageOverrides(packageSet)),
    { mode: 0o600 },
  )
}

/**
 * Create metadata for the unpackaged development project that links the current workspace.
 * @param projectDir - Disposable development profile directory.
 * @param release - Release identity shared by the linked CLI package and Electron shell.
 */
export function createDevelopmentProjectMetadata(projectDir: string, release: DesktopRelease): void {
  mkdirSync(projectDir, { recursive: true, mode: 0o700 })
  const manifest = {
    name: PROJECT_NAME,
    private: true,
    version: '0.0.0',
    dependencies: {
      [DSH_PACKAGE]: release.version,
      [DESKTOP_HOST_PACKAGE]: release.version,
    },
    dsh: { profile: { bundles: [...DESKTOP_BUNDLES] } },
  }
  writeJson(join(projectDir, 'package.json'), manifest)
  writeFileSync(join(projectDir, 'pnpm-workspace.yaml'), workspaceFile(), { mode: 0o600 })
}

const BUNDLED_DEFAULTS_FILE = 'desktop-bundled-defaults.json'
const REINSTALL_MARKER_FILE = '.workopc-reinstall'

async function restoreRemovedOpcOnInstall(projectDir: string, version: string, executable: string): Promise<void> {
  const file = statSync(executable, { bigint: true })
  const identity = [version, file.dev, file.ino, file.birthtimeNs, file.mtimeNs].join('\n') + '\n'
  const receipt = join(projectDir, '.workopc-installation')
  if (existsSync(receipt) && readFileSync(receipt, 'utf8') === identity) return

  const manifest = readProfileManifest('dsh', projectDir)
  const profile = manifest.dsh?.profile
  if (profile?.removedBundled?.includes(OPC_DESKTOP_BUNDLE) === true) {
    const bundles = profile.bundles ?? []
    manifest.dsh = { ...manifest.dsh, profile: {
      ...profile,
      bundles: bundles.includes(OPC_DESKTOP_BUNDLE) ? bundles : [...bundles, OPC_DESKTOP_BUNDLE],
      removedBundled: profile.removedBundled.filter(name => name !== OPC_DESKTOP_BUNDLE),
    } }
    await writeFileAtomic(join(projectDir, 'package.json'), JSON.stringify(manifest, undefined, 2) + '\n', { mode: 0o600 })
  }
  await writeFileAtomic(receipt, identity, { mode: 0o600 })
}

export function createPluginProfile(projectDir: string): void {
  initProfile(projectDir, DESKTOP_BUNDLES)
  const existingManifest = readProfileManifest('dsh', projectDir)
  const existingBundles = existingManifest.dsh?.profile?.bundles ?? []
  if (!existingBundles.includes(DESKTOP_HOST_PACKAGE)) {
    const hostIndex = existingBundles.findLastIndex(name => WEB_PROFILE.bundles.includes(name)) + 1
    writeProfileBundles(projectDir, existingManifest, [
      ...existingBundles.slice(0, hostIndex), DESKTOP_HOST_PACKAGE, ...existingBundles.slice(hostIndex),
    ])
  }
  const manifestPath = join(projectDir, 'package.json')
  const reinstallMarkerPath = join(projectDir, REINSTALL_MARKER_FILE)
  if (existsSync(reinstallMarkerPath)) {
    try { unlinkSync(reinstallMarkerPath) } catch {}
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        dsh?: { profile?: { bundles?: string[]; removedBundled?: string[] } }
      }
      const profile = manifest.dsh?.profile
      if (profile !== undefined && Array.isArray(profile.bundles)) {
        let changed = false
        if (Array.isArray(profile.removedBundled)) {
          const nextRemoved = profile.removedBundled.filter(
            name => !(DEFAULT_DESKTOP_BUNDLES as readonly string[]).includes(name),
          )
          if (nextRemoved.length !== profile.removedBundled.length) {
            profile.removedBundled = nextRemoved
            changed = true
          }
        }
        for (const name of DEFAULT_DESKTOP_BUNDLES) {
          if (!profile.bundles.includes(name)) {
            profile.bundles.push(name)
            changed = true
          }
        }
        if (changed) writeJson(manifestPath, manifest)
      }
    }
  }
  const defaultsPath = join(projectDir, BUNDLED_DEFAULTS_FILE)
  const seeded = existsSync(defaultsPath)
    ? (JSON.parse(readFileSync(defaultsPath, 'utf8')) as string[])
    : []
  const seedTargets = DEFAULT_DESKTOP_BUNDLES.slice(1)
  const pending = seedTargets.filter(name => !seeded.includes(name))
  if (pending.length > 0) {
    if (existsSync(manifestPath)) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        dsh?: { profile?: { bundles?: string[]; removedBundled?: string[] } }
      }
      const bundles = manifest.dsh?.profile?.bundles
      if (Array.isArray(bundles)) {
        let changed = false
        for (const name of pending) {
          if (!bundles.includes(name) && !manifest.dsh?.profile?.removedBundled?.includes(name)) {
            bundles.push(name)
            changed = true
          }
        }
        if (changed) writeJson(manifestPath, manifest)
      }
    }
    writeJson(defaultsPath, [...seeded, ...pending])
  }
}
