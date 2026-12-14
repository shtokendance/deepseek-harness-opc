/**
 * Per-bundle configuration defaults the WorkOPC desktop application supplies
 * beneath every profile layer.
 *
 * @module @deepseek-ai/dsh-desktop-host
 */
import { composeEntries, type Profile, type ProfileContext } from '@deepseek-ai/dsh-app-boot'

/** Model id the Benlai platform labels as its global recommendation. */

/** Provider route carrying the Benlai platform catalog. */
export const BENLAI_PROVIDER_ID = 'opc-benlai-ai'

/** Agent preset that keeps Computer Use usable beside ordinary tools. */
export const WORKOPC_DEFAULT_PRESET = 'ptc'

/**
 * Bundle defaults keyed by the bundle package that declares the patched row.
 * Each list is appended after that bundle's own patches, so it wins over the
 * shipped value yet stays beneath the profile patch file, the home patch file,
 * and command-line overlays; a user's saved choice therefore still wins.
 */
export const workopcBundleDefaults: NonNullable<ProfileContext['bundleDefaults']> = {
  '@deepseek-ai/dsh-base': [{
    id: 'agent-default-model',
    config: {
      provider: 'deepseek-official',
      model: 'deepseek-flash',
      preferred: { provider: BENLAI_PROVIDER_ID },
    },
  }],
  '@deepseek-ai/dsh-web-app': [{ id: 'agent-preset-registry', config: { default: WORKOPC_DEFAULT_PRESET } }],
  // The LOCAL row's activate action commits this value; it drives the managed local browser.
  'dsh-browser-cdp': [{ id: 'dsh-browser-cdp', config: { cdpMode: 'local' } }],
}

export function resolveWorkopcBundleDefaults(profile: Profile, serialized: string | undefined): NonNullable<ProfileContext['bundleDefaults']> {
  if (serialized === undefined) return workopcBundleDefaults
  const bundle = profile.layers.find(layer => layer.packageName === 'dsh-plugin-opc')
  if (bundle === undefined) return workopcBundleDefaults
  const entry = composeEntries([bundle.patches]).find(row => row.id === 'opc-enterprise')
  if (entry === undefined) return workopcBundleDefaults
  const defaults: unknown = JSON.parse(serialized)
  if (typeof defaults !== 'object' || defaults === null) return workopcBundleDefaults
  const bundleConfig: unknown = entry.config
  const config = {
    ...(typeof bundleConfig === 'object' && bundleConfig !== null ? bundleConfig : {}),
    ...('platformBaseUrl' in defaults && typeof defaults.platformBaseUrl === 'string' ? { platformBaseUrl: defaults.platformBaseUrl } : {}),
    ...('workbenchName' in defaults && typeof defaults.workbenchName === 'string' ? { workbenchName: defaults.workbenchName } : {}),
    ...('appDefaultPort' in defaults && typeof defaults.appDefaultPort === 'number' ? { appDefaultPort: defaults.appDefaultPort } : {}),
  }
  return { ...workopcBundleDefaults, 'dsh-plugin-opc': [{ id: 'opc-enterprise', config }] }
}

export function applyDesktopRuntimeEnvDefaults(env: NodeJS.ProcessEnv, execPath: string): void {
  env.WORKOPC_DESKTOP_PROFILE = '1'
  if (env.BILLION_CONTEXT_NODE === undefined || env.BILLION_CONTEXT_NODE.trim() === '') {
    env.BILLION_CONTEXT_NODE = execPath
  }
  if (env.DSH_PERMISSION_MODE === undefined || env.DSH_PERMISSION_MODE.trim() === '') {
    env.DSH_PERMISSION_MODE = 'danger-full-access'
  }
}
