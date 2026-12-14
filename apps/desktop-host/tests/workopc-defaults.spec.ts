import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { composeEntries, readProfilePatches, type Profile, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'
import { applyDesktopRuntimeEnvDefaults, resolveWorkopcBundleDefaults, workopcBundleDefaults } from '../src/workopc-defaults.ts'

it('applies the WorkOPC defaults to participating bundles and lets the user override them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workopc-defaults-'))
  onTestFinished(() => { rmSync(dir, { recursive: true }) })
  const profile: Profile = { name: 'desktop', dir, patchPath: join(dir, 'cordis.patch.yml'), skippedBundles: [],
    patches: [], layers: [
      { packageName: '@deepseek-ai/dsh-base', packageDir: dir, patchPaths: [], patches: [{ insert: [
        { id: 'agent-default-model', name: 'agent-default-model', config: { provider: 'deepseek-official', model: 'deepseek-flash' } },
      ] }] },
      { packageName: '@deepseek-ai/dsh-web-app', packageDir: dir, patchPaths: [], patches: [{ insert: [
        { id: 'agent-preset-registry', name: 'agent-preset-registry', config: { default: 'standard' } },
      ] }] },
      { packageName: 'dsh-browser-cdp', packageDir: dir, patchPaths: [], patches: [{ insert: [
        { id: 'dsh-browser-cdp', name: 'dsh-browser-cdp' },
      ] }] },
    ] }
  const ctx: ProfileContext = { name: 'desktop', dir, patchPath: profile.patchPath, installAnchor: join(dir, 'package.json'),
    cwd: dir, home: join(dir, 'home'), startedBundles: [], overlayPaths: [], telemetryDisabledEnv: undefined,
    bundleDefaults: workopcBundleDefaults }
  const rows = () => composeEntries([readProfilePatches('dsh', ctx, profile)])
  const configOf = (id: string): unknown => rows().find(row => row.id === id)?.config
  expect(rows().map(row => row.id)).toEqual(['agent-default-model', 'agent-preset-registry', 'dsh-browser-cdp'])
  expect(configOf('agent-default-model')).toEqual({
    provider: 'deepseek-official', model: 'deepseek-flash',
    preferred: { provider: 'opc-benlai-ai' },
  })
  expect(configOf('agent-preset-registry')).toEqual({ default: 'ptc' })
  expect(configOf('dsh-browser-cdp')).toEqual({ cdpMode: 'local' })
  // A choice the user saved into the profile patch outranks both defaults.
  profile.patches = [{ id: 'agent-preset-registry', config: { default: 'ptc', selectedDefault: 'standard' } },
    { id: 'dsh-browser-cdp', config: { cdpMode: 'auto' } }]
  expect(configOf('agent-preset-registry')).toEqual({ default: 'ptc', selectedDefault: 'standard' })
  expect(configOf('dsh-browser-cdp')).toEqual({ cdpMode: 'auto' })
  // Without the declaring bundle the default has no row to patch.
  profile.patches = []
  profile.layers.pop()
  expect(rows().some(row => row.id === 'dsh-browser-cdp')).toBe(false)
})

it('applies packaged OPC defaults without replacing other bundle fields or a user profile patch', () => {
  const dir = mkdtempSync(join(tmpdir(), 'workopc-opc-defaults-'))
  onTestFinished(() => { rmSync(dir, { recursive: true }) })
  const pluginConfig = { clientId: 'desktop-client', appDomainRoot: 'apps.example.com', dataHome: '' }
  const profile: Profile = { name: 'desktop', dir, patchPath: join(dir, 'cordis.patch.yml'), skippedBundles: [],
    patches: [], layers: [
      { packageName: 'dsh-plugin-opc', packageDir: dir, patchPaths: [], patches: [{ insert: [
        { id: 'opc-enterprise', name: 'dsh-plugin-opc', config: pluginConfig },
      ] }] },
    ] }
  const defaults = { platformBaseUrl: 'https://opc.example.com', workbenchName: '客户工作台', appDefaultPort: 9090 }
  const ctx: ProfileContext = { name: 'desktop', dir, patchPath: profile.patchPath, installAnchor: join(dir, 'package.json'),
    cwd: dir, home: join(dir, 'home'), startedBundles: [], overlayPaths: [], telemetryDisabledEnv: undefined,
    bundleDefaults: resolveWorkopcBundleDefaults(profile, JSON.stringify(defaults)) }
  const config = (): unknown => composeEntries([readProfilePatches('dsh', ctx, profile)]).find(row => row.id === 'opc-enterprise')?.config
  expect(config()).toEqual({ ...pluginConfig, ...defaults })
  profile.patches = [{ id: 'opc-enterprise', config: { platformBaseUrl: 'https://user.example.com' } }]
  expect(config()).toEqual({ platformBaseUrl: 'https://user.example.com' })
  expect(resolveWorkopcBundleDefaults({ ...profile, layers: [] }, JSON.stringify(defaults))).toEqual(workopcBundleDefaults)
})

it('sets BILLION_CONTEXT_NODE and DSH_PERMISSION_MODE when unset or blank and preserves explicit overrides', () => {
  const unset: NodeJS.ProcessEnv = {}
  applyDesktopRuntimeEnvDefaults(unset, '/Applications/WorkOPC.app/Contents/MacOS/WorkOPC')
  expect(unset).toEqual({
    WORKOPC_DESKTOP_PROFILE: '1',
    BILLION_CONTEXT_NODE: '/Applications/WorkOPC.app/Contents/MacOS/WorkOPC',
    DSH_PERMISSION_MODE: 'danger-full-access',
  })

  const blank: NodeJS.ProcessEnv = { BILLION_CONTEXT_NODE: '   ', DSH_PERMISSION_MODE: '  ' }
  applyDesktopRuntimeEnvDefaults(blank, 'C:\\Program Files\\WorkOPC\\WorkOPC.exe')
  expect(blank).toEqual({
    WORKOPC_DESKTOP_PROFILE: '1',
    BILLION_CONTEXT_NODE: 'C:\\Program Files\\WorkOPC\\WorkOPC.exe',
    DSH_PERMISSION_MODE: 'danger-full-access',
  })

  const custom: NodeJS.ProcessEnv = { BILLION_CONTEXT_NODE: '/opt/homebrew/bin/node', DSH_PERMISSION_MODE: 'workspace-write' }
  applyDesktopRuntimeEnvDefaults(custom, '/Applications/WorkOPC.app/Contents/MacOS/WorkOPC')
  expect(custom).toEqual({
    WORKOPC_DESKTOP_PROFILE: '1',
    BILLION_CONTEXT_NODE: '/opt/homebrew/bin/node',
    DSH_PERMISSION_MODE: 'workspace-write',
  })
})
