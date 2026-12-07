import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

export function readPackagedOpcDefaults(env = process.env) {
  const explicit = env.DSH_DESKTOP_OPC_DEFAULTS_FILE
  const preset = env.DSH_PACKAGING_PRESET
  const root = env.DSH_PACKAGING_CONFIG_DIR
  if (explicit !== undefined && !isAbsolute(explicit)) {
    throw new Error('desktop package: DSH_DESKTOP_OPC_DEFAULTS_FILE must be an absolute path')
  }
  const presetFile = (preset === 'test' || preset === 'production') && root && isAbsolute(root)
    ? join(root, 'presets', `${preset}.opc-defaults.json`)
    : undefined
  const path = explicit ?? presetFile
  if (path === undefined) return undefined
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    if (explicit === undefined && error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw new Error(`desktop package: cannot read OPC defaults at ${path}`, { cause: error })
  }
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error(`desktop package: invalid OPC defaults JSON at ${path}`)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('desktop package: OPC defaults must be a JSON object')
  }
  for (const key of Object.keys(value)) {
    if (!['platformBaseUrl', 'workbenchName', 'appDefaultPort'].includes(key)) {
      throw new Error(`desktop package: unknown OPC defaults field ${key}`)
    }
  }
  const { platformBaseUrl, workbenchName, appDefaultPort } = value
  let platform
  if (platformBaseUrl !== undefined) {
    const url = typeof platformBaseUrl === 'string' ? URL.parse(platformBaseUrl.trim()) : null
    if (url === null || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('desktop package: OPC defaults platformBaseUrl must be an HTTPS URL without credentials, query, or fragment')
    }
    platform = url.href.replace(/\/+$/u, '')
  }
  const title = typeof workbenchName === 'string' ? workbenchName.replace(/[\r\n\t]+/gu, ' ').trim() : ''
  if (workbenchName !== undefined && (!title || title.length > 64)) {
    throw new Error('desktop package: OPC defaults workbenchName must be a non-empty string of at most 64 characters')
  }
  if (appDefaultPort !== undefined && (typeof appDefaultPort !== 'number' || !Number.isInteger(appDefaultPort) ||
      appDefaultPort < 1 || appDefaultPort > 65535)) {
    throw new Error('desktop package: OPC defaults appDefaultPort must be an integer between 1 and 65535')
  }
  return {
    ...(platform === undefined ? {} : { platformBaseUrl: platform }),
    ...(title ? { workbenchName: title } : {}),
    ...(appDefaultPort === undefined ? {} : { appDefaultPort }),
  }
}
