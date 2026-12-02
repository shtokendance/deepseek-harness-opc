import { lstat, mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function prepareDesktopHomeEnvironment(
  profile: string,
  environment: NodeJS.ProcessEnv,
  legacyHome: string = join(homedir(), '.dsh'),
): Promise<NodeJS.ProcessEnv> {
  if (environment.DSH_HOME?.trim()) return environment

  const marker = join(profile, '.workopc-home-isolated-v1')
  try {
    if (!await pathExists(marker)) {
      if (await pathExists(join(profile, 'package.json')) && await pathExists(legacyHome)) return environment
      await mkdir(profile, { recursive: true, mode: 0o700 })
      try {
        await writeFile(marker, '', { flag: 'wx', mode: 0o600 })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    if (!(await lstat(marker)).isFile()) return environment
    return { ...environment, DSH_HOME: dirname(dirname(profile)) }
  } catch (error) {
    console.warn('WorkOPC could not prepare the isolated home. Keeping the previous launch environment.', (error as NodeJS.ErrnoException).code)
    return environment
  }
}
