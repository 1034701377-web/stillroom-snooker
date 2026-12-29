import { control, el } from './dom.ts'

/** Clipboard permission may resolve after the player has opened another room. */
export async function copyRoomLink(link: string, stillHere: () => boolean) {
  const field = el<HTMLInputElement>('invitation')
  const current = () => stillHere() && field.isConnected && field.value === link
  field.select()
  try {
    await navigator.clipboard.writeText(link)
  } catch {
    if (!current()) return
    field.select()
    let copied = false
    try { copied = document.execCommand('copy') } catch { /* Manual copy. */ }
    if (!copied) {
      el('room-info').textContent = 'Select and copy the invitation link. Waiting for a friend…'
      return
    }
  }
  if (current()) control('copy').textContent = 'Link copied'
}
