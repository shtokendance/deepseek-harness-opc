import { useCallback, useEffect, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DesktopChannelSource } from './desktop-channel-source.ts'
import css from './CurrentVersionRow.module.css'

const UNLOCK_CLICKS_REQUIRED = 5
const CHANGELOG_URL = 'https://aiwork.benlai.com/workopc/update/changelog'
const LATEST_JSON_URL = 'https://aiwork.benlai.com/workopc/download/latest.json'

interface ChangelogEntry {
  version: string
  channel?: string
  release_notes?: string
  published_at?: string
}

function formatChangelog(entries: ChangelogEntry[]): string {
  const valid = entries.filter(e => typeof e.version === 'string' && typeof e.release_notes === 'string' && e.release_notes.trim() !== '')
  if (valid.length === 0) return ''
  return valid.map(e => `v${e.version}${e.channel === 'nightly' ? ' (nightly)' : ''}\n${(e.release_notes ?? '').trim()}`).join('\n\n')
}

export interface CurrentVersionRowInjected {
  hooks: { channel: DesktopChannelSource['store'] }
  unlock?: () => Promise<void>
}

export type CurrentVersionRowProps =
  PropsRuntime<'settings.general.group.updates.item'> &
  PropsLocale<'settings'> &
  InjectFace<CurrentVersionRowInjected>

export function CurrentVersionRow({ t, useChannel, unlock }: CurrentVersionRowProps) {
  const snapshot = useChannel(value => value)
  const [clicks, setClicks] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const dismiss = useCallback((): void => { setConfirming(false) }, [])
  const openChangelog = useCallback((): void => { setOpen(true) }, [])
  const closeChangelog = useCallback((): void => { setOpen(false) }, [])
  const confirmUnlock = useCallback((): void => {
    setConfirming(false)
    if (unlock === undefined) return
    void unlock()
  }, [unlock])
  const version = process.env.DSH_CLIENT_VERSION
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [notes, setNotes] = useState<string>('')
  const [latestVersion, setLatestVersion] = useState<string>('')

  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    void fetch(CHANGELOG_URL, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('changelog failed')
        const json = await res.json() as { code?: number; data?: ChangelogEntry[] }
        const list = Array.isArray(json.data) ? json.data : []
        const formatted = formatChangelog(list)
        if (list[0]?.version && active) setLatestVersion(list[0].version)
        if (formatted) return formatted
        throw new Error('empty changelog')
      })
      .catch(async () => {
        const res = await fetch(LATEST_JSON_URL, { cache: 'no-store' })
        if (!res.ok) throw new Error('latest failed')
        const data = await res.json() as { version?: string; release_notes?: string }
        if (typeof data.version === 'string' && active) setLatestVersion(data.version)
        return typeof data.release_notes === 'string' ? data.release_notes.trim() : ''
      })
      .then((text) => {
        if (active) setNotes(text)
      })
      .catch(() => {
        if (active) setNotes('')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [open])

  if (version === undefined) return null
  const displayVersion = latestVersion || version
  const state = snapshot.state
  const canUnlock = unlock !== undefined
    && state !== undefined
    && !state.unlocked
    && !state.changing
    && state.error === undefined
    && snapshot.pending === undefined
    && !snapshot.failed
  return (
    <>
      <div className={css.row}>
        <span
          onClick={canUnlock ? () => {
            const next = clicks + 1
            if (next >= UNLOCK_CLICKS_REQUIRED) {
              setClicks(0)
              setConfirming(true)
            } else {
              setClicks(next)
            }
          } : undefined}
        >
          {t('general.currentVersion', { version })}
        </span>
        <Button variant="outline" size="sm" onClick={openChangelog}>
          {t('general.changelog')}
        </Button>
      </div>
      <Modal
        open={open}
        onClose={closeChangelog}
        title={t('general.changelog.title', { version: displayVersion })}
        closeLabel={t('general.changelog.close')}
        footer={<Button variant="primary" data-modal-autofocus onClick={closeChangelog}>{t('general.changelog.close')}</Button>}
      >
        <p className={css.changelogBody}>
          {loading ? t('general.changelog.loading') : (notes || t('general.changelog.empty'))}
        </p>
      </Modal>
      {canUnlock && (
        <Modal
          open={confirming}
          tone="warning"
          title={t('desktop.channel.unlock.title')}
          description={t('desktop.channel.unlock.description')}
          closeLabel={t('close')}
          onClose={dismiss}
          backdropBlur={false}
          footer={(
            <>
              <Button variant="outline" data-modal-autofocus onClick={dismiss}>
                {t('desktop.channel.unlock.cancel')}
              </Button>
              <Button
                variant="primary"
                onClick={confirmUnlock}
              >
                {t('desktop.channel.unlock.confirm')}
              </Button>
            </>
          )}
        />
      )}
    </>
  )
}
