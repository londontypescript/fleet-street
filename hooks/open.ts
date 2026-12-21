import type { EngineInterface } from 'claude-code'

import { sessionsRoot } from './sessions'
import type { DesktopOs } from './sessions'

// Sessions open through the desktop app's deep link, handed to the OS's own opener.
const OPENERS: Record<DesktopOs, (link: string) => string[]> = {
  macos: link => ['open', link],
  // Not `cmd /c start`, whose quoting of an empty title argument does not survive being passed as an argv.
  windows: link => ['rundll32', 'url.dll,FileProtocolHandler', link],
  linux: link => ['xdg-open', link],
}

// A PR opens in the browser through the same openers. A terminal without OSC 8 links would print a Link's URL
// after its text, so PRs are Buttons instead. The OS is known only once the desktop app's folder was found;
// otherwise Windows is told by APPDATA, and macOS's opener is tried before Linux's.
export async function openUrl($: EngineInterface, url: string) {
  const os = sessionsRoot?.os ?? ((await $.env.get('APPDATA')) ? 'windows' : undefined)
  const tries = os ? [OPENERS[os](url)] : [OPENERS.macos(url), OPENERS.linux(url)]
  for (const argv of tries) {
    const ran = await $.process.run(argv).catch(() => null)
    if (ran && ran.exitCode === 0) return
  }
  $.ui.toast(`Could not open ${url}`)
}

export async function openSession($: EngineInterface, link: string) {
  if (!sessionsRoot) return
  const ran = await $.process.run(OPENERS[sessionsRoot.os](link)).catch(err => ({ exitCode: 1, stderr: String(err) }))
  if (ran.exitCode !== 0) $.ui.toast(`Could not open session: ${ran.stderr.slice(0, 80)}`)
}
