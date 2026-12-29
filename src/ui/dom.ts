export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const control = (key: string) => document.querySelector<HTMLButtonElement>(`button[data-do="${key}"]`)!

export function focusTable() {
  el('table').focus({ preventScroll: true })
}

let noticeTimer = 0
let celebrationTimer = 0
export function notify(text: string, duration = 2100) {
  const notice = el('notice')
  notice.textContent = text
  notice.hidden = !text
  clearTimeout(noticeTimer)
  if (text) noticeTimer = window.setTimeout(() => { notice.hidden = true }, duration)
}

export function flash(id: string, text: string, ms = 1250) {
  const node = el(id)
  if (text) node.textContent = text
  node.classList.remove('leaving')
  node.hidden = false
  for (const animation of node.getAnimations()) animation.currentTime = 0
  clearTimeout(Number(node.dataset.timer))
  node.dataset.timer = String(window.setTimeout(() => { node.hidden = true }, ms))
}
export function announce(text: string) {
  const banner = el('announcement')
  clearTimeout(celebrationTimer)
  banner.textContent = text
  banner.hidden = false
  celebrationTimer = window.setTimeout(() => { banner.hidden = true }, 2500)
}

export function replaceHtml(node: HTMLElement, html: string) {
  if (node.innerHTML !== html) node.innerHTML = html
}
