import { describe, expect, it } from 'vitest'
import { boardStills, bodyArgs, bodyWindows, frameFilter, outputFrame, segmentsIn, SB_FPS, stillsIn, stillsList } from './publishFfmpeg'

const SRC = { path: '/src.mp4', width: 3840, height: 2160, fps: '60/1', duration: 600, hasAudio: true }

describe('publishFfmpeg', () => {
  it('keeps 16:9, even sides, never above the cropped source', () => {
    expect(outputFrame(SRC, null, null)).toEqual({ width: 3840, height: 2160, fps: '60/1' })
    expect(outputFrame(SRC, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, 1440)).toEqual({ width: 1920, height: 1080, fps: '60/1' })
    expect(outputFrame(SRC, null, 720)).toEqual({ width: 1280, height: 720, fps: '60/1' })
  })

  it('crops in source proportions then fills the frame', () => {
    expect(frameFilter({ x: 0.1, y: 0, w: 0.8, h: 0.8 }, { width: 1920, height: 1080, fps: '30/1' }))
      .toBe('crop=iw*0.8:ih*0.8:iw*0.1:ih*0,scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,setsar=1,fps=30/1')
  })

  it('holds the last still for its duration', () => {
    expect(stillsList([{ path: '/a.png', seconds: 2 }, { path: "/it's.png", seconds: 3.5 }]))
      .toBe("ffconcat version 1.0\nfile '/a.png'\nduration 2\nfile '/it'\\''s.png'\nduration 3.5\nfile '/it'\\''s.png'\n")
  })

  it('joins segments, lays the board and the stings, and a whoosh under each sting', () => {
    const args = bodyArgs({
      source: SRC,
      segments: [{ from: 0, to: 30 }, { from: 90, to: 200 }],
      crop: null,
      frame: { width: 1920, height: 1080, fps: '60/1' },
      scoreList: '/scores.ffconcat',
      transitions: [{ path: '/t.mov', at: 29 }],
      whoosh: '/w.wav',
      enc: { draft: true },
      out: '/out.mp4',
    })
    const graph = args[args.indexOf('-filter_complex') + 1]!
    expect(graph).toContain('[0:v]trim=start=90:end=200,setpts=PTS-STARTPTS[v1]')
    expect(graph).toContain('concat=n=2:v=1:a=1[vc][ac]')
    expect(graph).toContain('[1:v]scale=1920:1080,format=rgba[sb]')
    expect(graph).toContain('setpts=PTS-STARTPTS+29/TB[t0]')
    expect(graph).toContain('[w0]adelay=29000|29000[wd0]')
    expect(args.slice(-1)).toEqual(['/out.mp4'])
  })

  it('refuses an edit with nothing left', () => {
    expect(() => bodyArgs({ source: SRC, segments: [], crop: null, frame: { width: 1, height: 1, fps: '30/1' }, scoreList: null, transitions: [], whoosh: '', enc: { draft: true }, out: '' })).toThrow(/Nothing left/)
  })

  it('seeks to the first kept second and trims from there', () => {
    const args = bodyArgs({ source: SRC, segments: [{ from: 300, to: 330 }], crop: null, frame: { width: 1920, height: 1080, fps: '60/1' }, scoreList: null, transitions: [], whoosh: '/w.wav', enc: { draft: true }, out: '/o.mp4' })
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 4)).toEqual(['-ss', '300', '-i', '/src.mp4'])
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('[0:v]trim=start=0:end=30,')
  })
})

describe('body pieces', () => {
  it('cuts about every two minutes, never inside a sting, the remainder in the last piece', () => {
    expect(bodyWindows(500, [], '60/1')).toEqual([{ from: 0, to: 120 }, { from: 120, to: 240 }, { from: 240, to: 360 }, { from: 360, to: 500 }])
    // A sting at 119 → the edge moves past it and its whoosh.
    const w = bodyWindows(300, [119], '60/1')
    expect(w[0]!.to).toBe(124)
    expect(w.at(-1)!.to).toBe(300)
    expect(bodyWindows(100, [], '60/1')).toEqual([{ from: 0, to: 100 }])
  })

  it('maps a window back onto the source spans', () => {
    const segs = [{ from: 0, to: 100 }, { from: 200, to: 300 }]
    expect(segmentsIn(segs, { from: 90, to: 120 })).toEqual([{ from: 90, to: 100 }, { from: 200, to: 220 }])
    expect(segmentsIn(segs, { from: 150, to: 200 })).toEqual([{ from: 250, to: 300 }])
  })

  it('holds each board its time inside the window, the first covering the start', () => {
    const stills = [{ path: '/a', from: 5 }, { path: '/b', from: 50 }, { path: '/c', from: 150 }]
    expect(stillsIn(stills, { from: 0, to: 120 })).toEqual([{ path: '/a', seconds: 50 }, { path: '/b', seconds: 70 }])
    expect(stillsIn(stills, { from: 120, to: 200 })).toEqual([{ path: '/b', seconds: 30 }, { path: '/c', seconds: 50 }])
  })

  it('plays a score change a frame at a time, then holds the settled board; a short span is cut', () => {
    const b = { change: ['/c0', '/c1', '/c2'], hold: '/h' }
    const long = boardStills(b, 2)
    expect(long.map(x => x.path)).toEqual(['/c0', '/c1', '/c2', '/h'])
    expect(long.reduce((t, x) => t + x.seconds, 0)).toBeCloseTo(2)
    expect(boardStills(b, 1.5 / SB_FPS).map(x => x.path)).toEqual(['/c0', '/h'])
    expect(boardStills({ change: [], hold: '/h' }, 3)).toEqual([{ path: '/h', seconds: 3 }])
  })
})
