import type { ChildProcess } from 'node:child_process'
import { spawn } from 'node:child_process'
import { readFile, readlink, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CACHE_DIR } from './reel'
import { UPLOAD_DIR } from './uploadFolder'
import { videoTitle } from './youtube'

/**
 * YouTube Studio by hand, for what the Data API cannot do: end screens and
 * cards. Chrome runs (in a window of its own) on a profile of its own (.reel-cache/studio-profile) that
 * Tim signs into once (`openStudioSignIn`); after that each video is set up by
 * driving Studio's editors over the DevTools protocol, as a person would:
 * clicks, typing, drags. No cookie or token is ever read here.
 *
 * The selectors are Studio's ids and test-ids (not its French labels), noted
 * from its editors on 2026-12-05. When Studio changes, this breaks loudly
 * (a step names what it was waiting for) and the upload itself is unaffected.
 */

export const STUDIO_PROFILE = join(CACHE_DIR, 'studio-profile')
// Any Chromium works (CHROME_BIN=/usr/bin/brave); the profile is signed in with the browser it was made in.
const CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome-stable'
/**
 * Where YouTube's elements go on the 1920×1080 picture: left, top, width, height,
 * as the player draws them (a video tile is 624×351, the subscribe circle 296).
 * The end card draws its frames around exactly these (brand/video/outro.html,
 * wide-outro.html: END_SLOTS), so the two must change together.
 */
export const SLOTS = { v1: [507, 441, 624, 351], v2: [1190, 441, 624, 351], sub: [126, 466, 296, 296] } as const
/** Elements come in once the end card has (it lands 9.6 s before the end, plus its animation). */
const END_SCREEN_SECONDS = 9

/** Opens Studio in a normal window on the automation profile: Tim signs in, then closes it. */
export function openStudioSignIn() {
  const chrome = spawn(CHROME, [`--user-data-dir=${STUDIO_PROFILE}`, '--no-first-run', '--no-default-browser-check', 'https://studio.youtube.com'], { detached: true, stdio: 'ignore' })
  chrome.unref()
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

/** One Chrome page over the DevTools protocol (Node's own WebSocket). */
class Page {
  private id = 0
  private pending = new Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>()
  constructor(private ws: WebSocket, readonly chrome: ChildProcess) {
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data))
      const waiter = msg.id && this.pending.get(msg.id)
      if (!waiter) return
      this.pending.delete(msg.id)
      if (msg.error) waiter.reject(new Error(msg.error.message))
      else waiter.resolve(msg.result)
    })
    // Chrome gone (closed by hand, crashed): every waiting command fails instead of hanging the queue.
    ws.addEventListener('close', () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error('Studio: Chrome closed'))
      this.pending.clear()
    })
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = ++this.id
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Studio: Chrome closed'))
    this.ws.send(JSON.stringify({ id, method, params }))
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`Studio: Chrome did not answer ${method}`))
      }, 90_000)
    })
  }

  /** Runs `body` (a function body, may await) in the page; returns its value. */
  async run<T = unknown>(body: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error(`Studio page: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`)
    return res.result.value as T
  }

  /** Waits for `test` (an expression) to be truthy in the page. */
  async until(test: string, what: string, timeoutMs = 30_000) {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      if (await this.run(`return !!(${test})`).catch(() => false)) return
      await wait(300)
    }
    // What the page showed, for the next look: .reel-cache/studio-last.png.
    const shot = await this.send('Page.captureScreenshot', { format: 'png' }).catch(() => null)
    if (shot?.data) await writeFile(join(CACHE_DIR, 'studio-last.png'), Buffer.from(shot.data, 'base64')).catch(() => {})
    const where = await this.run<string>('return location.href + " · " + document.title').catch(() => '')
    throw new Error(`Studio: timed out waiting for ${what} (${where}; screenshot in .reel-cache/studio-last.png)`)
  }

  async goto(url: string) {
    await this.send('Page.navigate', { url })
    await wait(1500)
    await this.until('document.readyState === "complete"', 'the page to load')
  }

  async mouse(type: string, x: number, y: number, clickCount = 1) {
    await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount })
  }

  async click(x: number, y: number, clicks = 1) {
    await this.mouse('mouseMoved', x, y)
    for (let i = 1; i <= clicks; i++) {
      await this.mouse('mousePressed', x, y, i)
      await this.mouse('mouseReleased', x, y, i)
    }
  }

  /** Through a detour: Studio ignores a drag shorter than a few pixels, and a correction often is. */
  async drag(x0: number, y0: number, x1: number, y1: number) {
    await this.mouse('mouseMoved', x0, y0)
    await this.mouse('mousePressed', x0, y0)
    for (let i = 1; i <= 6; i++) await this.mouse('mouseMoved', x0 + 5 * i, y0 + 5 * i)
    x0 += 30
    y0 += 30
    for (let i = 1; i <= 12; i++) await this.mouse('mouseMoved', x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12)
    await this.mouse('mouseReleased', x1, y1)
    await wait(400)
  }

  async type(text: string) {
    await this.send('Input.insertText', { text })
  }

  async key(key: 'Tab' | 'Escape') {
    const code = key === 'Tab' ? 9 : 27
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code })
  }

  /** Centre of the first element `selector` matches, in viewport pixels. */
  async centre(selector: string): Promise<[number, number]> {
    const at = await this.run<[number, number] | null>(`const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]`)
    if (!at) throw new Error(`Studio: no ${selector}`)
    return at
  }

  /** Chrome asked to quit, then killed: a plain SIGTERM waits on Studio's "leave the page?" and leaves it open. */
  async close() {
    await Promise.race([this.send('Browser.close').catch(() => {}), wait(3000)])
    this.ws.close()
    this.chrome.kill('SIGKILL')
  }
}

/**
 * Chrome on the automation profile, in a real window: Studio turns headless
 * Chrome away (unsupported browser). Its window class is badrec-studio, for a
 * compositor rule that keeps it out of the way.
 */
async function openPage(): Promise<Page> {
  // An automation Chrome left from an earlier run holds the profile: a new one would only open a window in it.
  const holder = Number((await readlink(join(STUDIO_PROFILE, 'SingletonLock')).catch(() => '')).split('-').pop())
  if (holder && (await readFile(`/proc/${holder}/cmdline`, 'utf8').catch(() => '')).includes('badrec-studio')) {
    process.kill(holder, 'SIGKILL')
    await wait(1000)
  }
  await rm(join(STUDIO_PROFILE, 'DevToolsActivePort'), { force: true })
  const chrome = spawn(CHROME, [
    `--user-data-dir=${STUDIO_PROFILE}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1600,900',
    '--lang=fr-FR',
    '--class=badrec-studio',
    'about:blank',
  ], { stdio: 'ignore' })
  let port = ''
  for (let i = 0; i < 100 && !port; i++) {
    await wait(200)
    port = (await readFile(join(STUDIO_PROFILE, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0] ?? ''
  }
  if (!port) {
    chrome.kill()
    throw new Error('Studio: Chrome did not start (is the sign-in window still open? close it first)')
  }
  const targets = await $fetch<{ type: string, webSocketDebuggerUrl: string }[]>(`http://127.0.0.1:${port}/json/list`)
  const ws = new WebSocket(targets.find(t => t.type === 'page')!.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', () => reject(new Error('Studio: no DevTools connection')))
  })
  const page = new Page(ws, chrome)
  await page.send('Page.enable')
  await page.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false })
  return page
}

/**
 * Opens an editor from the video's page. Studio shows the link while the
 * upload is still processing (HD, 4K) but opens nothing on a click until it is
 * done, which is often well after the upload: so the page is reloaded and the
 * link clicked again, for up to `patienceMs`.
 */
async function openEditor(page: Page, videoId: string, link: '#endscreen-editor-link' | '#info-cards-editor-link', ready: string, patienceMs = 30 * 60_000) {
  const until = Date.now() + patienceMs
  for (;;) {
    await page.goto(`https://studio.youtube.com/video/${videoId}/edit`)
    if (await page.run<boolean>('return location.hostname !== "studio.youtube.com"')) {
      throw new Error('Studio: signed out. Use "Sign in to Studio" once, close that window, then retry')
    }
    await page.until(`document.querySelector('${link}')`, 'the video page', 60_000)
    await wait(1500)
    const [x, y] = await page.centre(link)
    await page.click(x, y)
    const last = Date.now() > until
    try {
      await page.until(`document.querySelector('${ready}')?.offsetParent`, last ? 'the editor (is the upload still processing in Studio?)' : 'the editor', 20_000)
      break
    }
    catch (e) {
      if (last) throw e
      await wait(30_000)
    }
  }
  await wait(1500)
}

/** Picks one of the channel's videos in Studio's picker, by its exact title. */
async function pickVideo(page: Page, title: string) {
  await page.until(`document.querySelector('ytcp-video-pick-dialog #search-yours')?.offsetParent`, 'the video picker')
  const [x, y] = await page.centre('ytcp-video-pick-dialog #search-yours')
  await page.click(x, y)
  await page.type(title)
  const card = `[...document.querySelectorAll('ytcp-video-pick-dialog ytcp-entity-card')].find(c => c.innerText.trim().split('\\n')[0] === ${JSON.stringify(title)})`
  // Found and clicked in one go: the list re-renders while the search settles.
  await page.until(`(c => c && (c.click(), true))(${card})`, `"${title}" in the picker`, 20_000)
  await wait(1200)
}

/**
 * Drags overlay element `index` (-1: the last) until its centre is within 2
 * pixels of the slot's. Studio's preview is 480 px wide (fixed, whatever the
 * window), so an element moves on a 4-pixel grid of the picture; it also lands
 * a drag a little off and snaps to other elements' edges, which the slots line
 * up with. Each try aims past the last miss. Returns whether it moved anything.
 */
async function place(page: Page, index: number, [left, top, width, height]: readonly number[]): Promise<boolean> {
  const target = [left! + width! / 2, top! + height! / 2] as const
  let aim = [...target]
  for (let attempt = 0; attempt < 5; attempt++) {
    const b = await page.run<{ cx: number, cy: number, ox: number, oy: number, k: number }>(`
      const o = document.querySelector('#video-overlay').getBoundingClientRect()
      const e = [...document.querySelectorAll('#video-overlay .ytp-ce-element')].at(${index}).getBoundingClientRect()
      return { cx: e.x + e.width / 2, cy: e.y + e.height / 2, ox: o.x, oy: o.y, k: o.width / 1920 }`)
    const at = [(b.cx - b.ox) / b.k, (b.cy - b.oy) / b.k]
    const miss = [at[0]! - target[0], at[1]! - target[1]]
    if (Math.abs(miss[0]!) <= 2.2 && Math.abs(miss[1]!) <= 2.2) return attempt > 0
    if (attempt) aim = [aim[0]! - miss[0]!, aim[1]! - miss[1]!]
    await page.drag(b.cx, b.cy, b.ox + aim[0]! * b.k, b.oy + aim[1]! * b.k)
  }
  return true
}

/** Saves the open editor and waits for it to close. */
async function save(page: Page) {
  await page.run(`[...document.querySelectorAll('ytcp-button#save-button')].find(b => b.offsetParent)?.click()`)
  await page.until(`![...document.querySelectorAll('ytcp-button#save-button')].some(b => b.offsetParent)`, 'Studio to save', 30_000)
}

/** "4:56:28" (m:ss:frames, or h:mm:ss:frames) minus whole seconds, same frame. */
export function framestampMinus(stamp: string, seconds: number): string {
  const parts = stamp.split(':').map(Number)
  const frames = parts.pop()!
  const total = Math.max(0, parts.reduce((s, p) => s * 60 + p, 0) - seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  const f = String(frames).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}:${f}` : `${m}:${s}:${f}`
}

/**
 * The end screen on the end card's frames: subscribe, then two videos —
 * `featured` (a video of the channel, by title) or the latest upload, and the
 * one YouTube picks for the viewer. Left alone if the video already has one.
 */
export async function setEndScreen(videoId: string, featured: string | null): Promise<'set' | 'placed' | 'already'> {
  const page = await openPage()
  try {
    await openEditor(page, videoId, '#endscreen-editor-link', '#add-element-menu-button')
    // Already set up: only put its elements back on the frames if they are off them.
    const kinds = await page.run<string[]>(`return [...document.querySelectorAll('#video-overlay .ytp-ce-element')].map(e => e.classList.contains('ytp-ce-video') ? 'video' : 'other')`)
    if (kinds.length) {
      const videos = kinds.map((k, i) => (k === 'video' ? i : -1)).filter(i => i >= 0)
      const sub = kinds.findIndex(k => k !== 'video')
      let moved = false
      if (videos.length === 2 && sub >= 0) {
        const xs = await page.run<number[]>(`return [...document.querySelectorAll('#video-overlay .ytp-ce-element')].map(e => e.getBoundingClientRect().x)`)
        videos.sort((i, j) => xs[i]! - xs[j]!)
        for (const [i, slot] of [[videos[0]!, SLOTS.v1], [videos[1]!, SLOTS.v2], [sub, SLOTS.sub]] as const) moved = await place(page, i, slot) || moved
      }
      if (moved) {
        await save(page)
        return 'placed'
      }
      await page.run(`document.querySelector('ytcp-button#discard-button')?.click()`)
      return 'already'
    }
    for (const slot of ['v1', 'v2', 'sub'] as const) {
      const before = await page.run<number>(`return document.querySelectorAll('#video-overlay .ytp-ce-element').length`)
      await page.run(`document.querySelector('#add-element-menu-button').click()`)
      const kind = slot === 'sub' ? 'SUBSCRIBE' : 'VIDEO'
      await page.until(`document.querySelector('tp-yt-paper-item[test-id=${kind}]')?.offsetParent`, 'the element menu')
      await page.run(`document.querySelector('tp-yt-paper-item[test-id=${kind}]').click()`)
      await page.until(`document.querySelectorAll('#video-overlay .ytp-ce-element').length > ${before}`, 'the new element')
      await wait(800)

      // What it shows.
      if (slot === 'v1' && featured) {
        await page.run(`document.querySelector('tp-yt-paper-radio-button#choose-video').click()`)
        await pickVideo(page, featured)
      }
      else if (slot !== 'sub') {
        await page.run(`document.querySelector('tp-yt-paper-radio-button#${slot === 'v1' ? 'most-recent-upload' : 'best-for-viewer'}').click()`)
        await wait(500)
      }

      // When: from the end card on (the new element is the selected one).
      const end = await page.run<string>(`return document.querySelector('ytve-framestamp-input#end-input input').value`)
      const [sx, sy] = await page.centre('ytve-framestamp-input#start-input input')
      await page.click(sx, sy, 3)
      await page.type(framestampMinus(end, END_SCREEN_SECONDS))
      await page.key('Tab')
      await wait(500)

      // Where: on its frame (the newest element is the last in the overlay).
      await place(page, -1, SLOTS[slot])
    }
    await save(page)
    return 'set'
  }
  finally {
    await page.close()
  }
}

/** A video card to `title` (the full match) from the start, unless one already points there. */
export async function setVideoCard(videoId: string, title: string, teaser = 'Le match complet'): Promise<'set' | 'already'> {
  const page = await openPage()
  try {
    // A video with no card yet opens on a list of card types instead of the add button.
    await openEditor(page, videoId, '#info-cards-editor-link', '#add-card-button, ytve-info-cards-editor-default-options')
    const has = `[...document.querySelectorAll('ytve-options-panel-entity-item#video-pick-button')].some(e => e.innerText.includes(${JSON.stringify(title)}))`
    if (await page.run<boolean>(`return ${has}`)) {
      await page.run(`document.querySelector('ytcp-button#discard-button')?.click()`)
      return 'already'
    }
    const before = await page.run<number>(`return document.querySelectorAll('ytve-options-panel-entity-item#video-pick-button').length`)
    if (await page.run<boolean>(`return !!document.querySelector('ytve-info-cards-editor-default-options')?.offsetParent`)) {
      // The first type is Video.
      await page.run(`document.querySelector('ytve-info-cards-editor-default-options .add-card-icon-button').click()`)
    }
    else {
      await page.run(`document.querySelector('ytcp-button#add-card-button').click()`)
      await page.until(`document.querySelector('tp-yt-paper-item[test-id="0"]')?.offsetParent`, 'the card menu')
      await page.run(`document.querySelector('tp-yt-paper-item[test-id="0"]').click()`)
    }
    await wait(1200)
    // A new video card opens the picker itself, or waits for its pencil.
    if (!await page.run<boolean>(`return !!document.querySelector('ytcp-video-pick-dialog #search-yours')?.offsetParent`)) {
      await page.until(`document.querySelectorAll('ytve-options-panel-entity-item#video-pick-button').length > ${before}`, 'the new card')
      await page.run(`[...document.querySelectorAll('ytve-options-panel-entity-item#video-pick-button')].at(-1).click()`)
    }
    await pickVideo(page, title)
    const [tx, ty] = await page.centre('ytve-lightweight-textarea#teaser-text')
    await page.click(tx, ty)
    await page.type(teaser)
    await save(page)
    return 'set'
  }
  finally {
    await page.close()
  }
}

// One Chrome on the profile at a time: a second one would find it locked.
let queue: Promise<unknown> = Promise.resolve()
function locked<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task)
  queue = next.catch(() => {})
  return next
}

/**
 * What the pipeline sets up in Studio after an upload: the edited match gets
 * the end screen (latest upload + YouTube's pick); the highlights the same end
 * screen with the edited match first, and a card to it. Shorts have neither.
 * Returns a line for the pipeline.
 */
export function studioSetup(token: string, matchId: string, kind: 'match' | 'highlights' | 'shorts', videoId: string, matchVideoId?: string): Promise<string> {
  return locked(async () => {
    if (kind === 'shorts') return 'Shorts have no end screen'
    const said = { set: 'set', placed: 'put back on its frames', already: 'already there' }
    if (kind === 'match') return `End screen ${said[await setEndScreen(videoId, null)]}`
    const note = JSON.parse(await readFile(join(UPLOAD_DIR, matchId, 'match.json'), 'utf8').catch(() => '{}'))
    const full = note.videoId ? String(note.videoId) : matchVideoId
    const title = full ? await videoTitle(token, full) : null
    const screen = await setEndScreen(videoId, title)
    if (!title) return `End screen ${said[screen]}; no card: the edited match is not on the channel yet`
    const card = await setVideoCard(videoId, title)
    return `End screen ${said[screen]}, card to the full match ${card === 'set' ? 'added' : 'already there'}`
  })
}
