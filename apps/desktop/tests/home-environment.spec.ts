import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { prepareDesktopHomeEnvironment } from '../src/home-environment.ts'

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'workopc-home-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const home = join(root, '.workopc')
  const profile = join(home, 'profiles', 'desktop')
  const legacyHome = join(root, '.dsh')
  const existingProfile = async () => {
    await mkdir(profile, { recursive: true })
    await writeFile(join(profile, 'package.json'), '{}')
  }
  return { home, profile, legacyHome, existingProfile }
}

describe('WorkOPC desktop home on upgrade', () => {
  it('selects the WorkOPC home on a fresh install with stock DSH on the same machine', async () => {
    const { home, profile, legacyHome, existingProfile } = await fixture()
    await mkdir(legacyHome)
    const stockFile = join(legacyHome, '.workbuddy-auth.cn.json')
    await writeFile(stockFile, 'stock-account')
    const environment = { OTHER_SETTING: 'keep' }
    await expect(prepareDesktopHomeEnvironment(profile, environment, legacyHome)).resolves.toEqual({
      OTHER_SETTING: 'keep', DSH_HOME: home,
    })
    await existingProfile()
    await expect(prepareDesktopHomeEnvironment(profile, environment, legacyHome)).resolves.toEqual({
      OTHER_SETTING: 'keep', DSH_HOME: home,
    })
    expect(await readFile(stockFile, 'utf8')).toBe('stock-account')
    expect(await readdir(legacyHome)).toEqual(['.workbuddy-auth.cn.json'])
    expect(environment).toEqual({ OTHER_SETTING: 'keep' })
  })

  it('keeps the access path and files for an upgraded profile with legacy state', async () => {
    const { profile, legacyHome, existingProfile } = await fixture()
    await existingProfile()
    await mkdir(legacyHome)
    const stockFile = join(legacyHome, '.workbuddy-auth.cn.json')
    const patch = join(profile, 'cordis.patch.yml')
    await writeFile(stockFile, 'previous-account')
    await writeFile(patch, '[]\n')
    const environment = { OTHER_SETTING: 'keep' }
    for (let i = 0; i < 2; i += 1) {
      await expect(prepareDesktopHomeEnvironment(profile, environment, legacyHome)).resolves.toEqual(environment)
    }
    expect(await readFile(stockFile, 'utf8')).toBe('previous-account')
    expect(await readFile(patch, 'utf8')).toBe('[]\n')
    expect(await readdir(profile)).toEqual(['cordis.patch.yml', 'package.json'])
  })

  it('pins an upgraded profile without legacy state across later launches', async () => {
    const { home, profile, legacyHome, existingProfile } = await fixture()
    await existingProfile()
    const environment = { DSH_HOME: '  ' }
    await expect(prepareDesktopHomeEnvironment(profile, environment, legacyHome)).resolves.toEqual({ DSH_HOME: home })
    await mkdir(legacyHome)
    await expect(prepareDesktopHomeEnvironment(profile, environment, legacyHome)).resolves.toEqual({ DSH_HOME: home })
  })

  it('preserves an explicit home and does not create a marker there', async () => {
    const { home, profile, legacyHome, existingProfile } = await fixture()
    await existingProfile()
    const environment = { DSH_HOME: home }
    await expect(prepareDesktopHomeEnvironment(profile, environment, legacyHome)).resolves.toEqual(environment)
    expect(await readdir(profile)).toEqual(['package.json'])
  })

  it('retains the previous environment if profile preparation cannot write', async () => {
    const { profile, legacyHome } = await fixture()
    await mkdir(profile, { recursive: true })
    const blockedProfile = join(profile, 'not-a-directory')
    await writeFile(blockedProfile, '')
    await expect(prepareDesktopHomeEnvironment(blockedProfile, {}, legacyHome)).resolves.toEqual({})
  })
})
