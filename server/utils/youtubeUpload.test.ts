import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { uploadVideo } from './youtube'

/**
 * A fake resumable-upload endpoint that reassembles what it receives, the way
 * YouTube does: if a single byte is lost or misplaced, the hashes differ.
 */
async function fakeYouTube(opts: { dropEvery?: number } = {}) {
  let received = Buffer.alloc(0)
  let total = 0
  let puts = 0
  let metadata: unknown = null
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      if (req.method === 'POST') {
        total = Number(req.headers['x-upload-content-length'])
        metadata = JSON.parse(body.toString())
        res.writeHead(200, { Location: `http://127.0.0.1:${(server.address() as { port: number }).port}/session` }).end()
        return
      }
      puts++
      // Simulate a chunk that only half arrived: YouTube answers 308 with what it has.
      const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(String(req.headers['content-range']))!
      const start = Number(m[1])
      const keep = opts.dropEvery && puts % opts.dropEvery === 0 ? body.subarray(0, Math.floor(body.length / 2)) : body
      if (start !== received.length) {
        res.writeHead(400).end('out of order')
        return
      }
      received = Buffer.concat([received, keep])
      if (received.length < total) res.writeHead(308, { Range: `bytes=0-${received.length - 1}` }).end()
      else res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: 'vid123' }))
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  return { url: `http://127.0.0.1:${port}`, close: () => server.close(), received: () => received, metadata: () => metadata }
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

describe('uploadVideo', () => {
  it.each([{ dropEvery: 0 }, { dropEvery: 2 }])('sends every byte in order (partial chunks: $dropEvery)', async ({ dropEvery }) => {
    const dir = await mkdtemp(join(tmpdir(), 'upload-'))
    const file = join(dir, 'v.mp4')
    // 70 MB + a tail: three chunks of 32 MB, the last one short.
    const data = Buffer.alloc(70 * 1024 * 1024 + 12345)
    for (let i = 0; i < data.length; i += 4096) data.writeUInt32LE(i, i)
    await writeFile(file, data)
    const yt = await fakeYouTube({ dropEvery })
    try {
      const id = await uploadVideo('t', file, { title: 'A | B', description: 'd', privacy: 'public', madeForKids: false }, () => {}, yt.url)
      expect(id).toBe('vid123')
      expect(sha(yt.received())).toBe(sha(await readFile(file)))
      expect(yt.metadata()).toMatchObject({ snippet: { title: 'A | B' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } })
    }
    finally {
      yt.close()
      await rm(dir, { recursive: true })
    }
  }, 60_000)
})
