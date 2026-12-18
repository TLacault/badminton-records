import type { ReelProject } from '~~/shared/reel'
import { describe, expect, it } from 'vitest'
import { emptyProject, makeClip } from '~~/shared/reel'
import type { RenderPlan } from './reelFfmpeg'
import { atempoChain, buildRenderPlan } from './reelFfmpeg'

const source = { path: '/cache/source/abc.mp4', duration: 3600, hasAudio: true }

function project(overrides: Partial<ReelProject> = {}): ReelProject {
  return {
    ...emptyProject(),
    videoId: 'abcdefghijk',
    intro: false,
    outro: false,
    scoreboard: { portrait: false, landscape: false },
    fadeEdges: false,
    // The graphs below are written at 1080p30; the 4K60 default is not what they test.
    output: { height: 1080, fps: 30, matchAudio: 0.35, brandAudio: 1 },
    ...overrides,
  }
}

/** Every step's argv, end to end. */
function argv(plan: RenderPlan): string[] {
  return plan.steps.flatMap(step => step.args)
}

/** Every step's graph as one string, for asserting about the graph rather than the argv. */
function graph(plan: RenderPlan): string {
  return plan.steps.map(({ args }) => args.includes('-filter_complex') ? args[args.indexOf('-filter_complex') + 1] : '').join(';')
}

describe('buildRenderPlan', () => {
  it('lays each landscape clip into the vertical frame at its window', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(10, 20)] }),
      source,
      intro: null,
      outro: null,
      frame: '/hf/short-frame.mp4',
      outputPath: '/out.mp4',
    })
    expect(argv(plan).join(' ')).toContain('-stream_loop -1 -t 10 -i /hf/short-frame.mp4')
    // 1080 wide: the clip is 1080×608 and sits 560 px down a 1080×1920 frame.
    expect(graph(plan)).toContain('scale=1080:608:force_original_aspect_ratio=increase')
    expect(graph(plan)).toContain('scale=1080:1920')
    expect(graph(plan)).toContain('overlay=0:560:shortest=1')
    // Small audio packets, so the join's outpoints cut the sound where they cut the picture.
    expect(graph(plan)).toContain('asetnsamples=n=480:p=0')
  })

  it('builds the frame in on the first clip and plays it backwards at the end of the last', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(10, 20), makeClip(30, 40)] }),
      source, intro: null, outro: null,
      frame: '/hf/short-frame.mp4',
      frameIn: '/hf/short-frame-in.mp4',
      outputPath: '/out.mp4',
    })
    const g = graph(plan)
    expect(argv(plan).filter(a => a === '/hf/short-frame-in.mp4')).toHaveLength(2)
    expect(g).toMatch(/\[f0\]\[fin0\]overlay=0:0:eof_action=pass/)
    // Second clip is 10 s: the reversed build starts 1.4 s before its end.
    expect(g).toContain('reverse,')
    expect(g).toContain('setpts=PTS-STARTPTS+8.6/TB[fout1]')
    expect(g).not.toContain('fin1')
    // The match plays in the window from the first frame: no fade hides it while the bands build.
    expect(g).not.toContain('alpha=1')
    expect(g).toContain('[fa0][w0]overlay=0:')
  })

  it('lays the full video scoreboard over each clip when the score is printed', () => {
    const plan = buildRenderPlan({
      project: project({ scoreboard: { portrait: false, landscape: true }, orientation: 'landscape', clips: [makeClip(10, 20)] }),
      source, intro: null, outro: null,
      scoreLists: ['/out/x-score0.ffconcat'],
      outputPath: '/out.mp4',
    })
    expect(argv(plan).join(' ')).toContain('-f concat -safe 0 -i /out/x-score0.ffconcat')
    expect(graph(plan)).toContain('scale=1920:1080,format=rgba[s0]')
    expect(graph(plan)).toContain('[c0][s0]overlay=0:0:eof_action=repeat')
  })

  it('loops a song shorter than the reel, and only then', () => {
    const song = (loop: boolean, seconds: number) => ({ id: 's', audioId: 'abcdefghijk', title: '', url: '', duration: seconds, at: 0, startAt: 0, length: null, volume: 1, fadeIn: 0, fadeOut: 0, loop })
    const run = (loop: boolean, songSeconds: number) => buildRenderPlan({
      project: project({ clips: [makeClip(10, 40)] }),
      source, intro: null, outro: null,
      songs: [{ song: song(loop, songSeconds), facts: { path: '/song.m4a', duration: songSeconds, hasAudio: true } }],
      outputPath: '/out.mp4',
    }).steps.flatMap(step => step.args).join(' ')
    expect(run(true, 20)).toContain('-stream_loop -1 -ss 0 -i /song.m4a')
    expect(run(true, 200)).not.toContain('-stream_loop')
    expect(run(false, 20)).not.toContain('-stream_loop')
  })

  it('applies a shot\'s own filter to that shot only, before the film\'s look', () => {
    const a = makeClip(10, 20)
    const plan = buildRenderPlan({ project: project({ clips: [a, makeClip(30, 40)] }), source, intro: null, outro: null, look: 'FILM', clipLooks: { [a.id]: 'SHOT' }, outputPath: '/out.mp4' })
    const g = graph(plan)
    expect(g.match(/SHOT/g)).toHaveLength(1)
    expect(g.match(/FILM/g)).toHaveLength(2)
    expect(g.indexOf('SHOT')).toBeLessThan(g.indexOf('FILM'))
  })

  it('fades a shot\'s filter in from and out to the unfiltered picture', () => {
    const a = { ...makeClip(10, 20), adjustIn: 1, adjustOut: 2 }
    const g = graph(buildRenderPlan({ project: project({ clips: [a] }), source, intro: null, outro: null, clipLooks: { [a.id]: 'SHOT' }, outputPath: '/out.mp4' }))
    expect(g).toContain('SHOT,format=yuva420p,fade=t=in:st=0:d=1:alpha=1,fade=t=out:st=8:d=2:alpha=1')
    expect(g).toMatch(/overlay=format=auto,.*scale=/)
  })

  it('pads to black bands without a frame', () => {
    const plan = buildRenderPlan({ project: project({ clips: [makeClip(10, 20)] }), source, intro: null, outro: null, outputPath: '/out.mp4' })
    expect(graph(plan)).toContain('pad=1080:1920:0:560:color=black')
  })

  it('fills a 16:9 picture in landscape, with no frame or bands', () => {
    const plan = buildRenderPlan({
      project: project({ orientation: 'landscape', clips: [makeClip(10, 20)] }),
      source, intro: null, outro: null,
      frame: '/hf/short-frame.mp4',
      outputPath: '/out.mp4',
    })
    expect(graph(plan)).toContain('scale=1920:1080:force_original_aspect_ratio=increase')
    expect(graph(plan)).not.toMatch(/overlay|pad=/)
    expect(argv(plan).join(' ')).not.toContain('short-frame')
  })

  it('refuses a reel with nothing in it', () => {
    expect(() => buildRenderPlan({
      project: project(),
      source,
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })).toThrow(/no clips/)
  })

  it('seeks each clip on the input rather than trimming after the decode', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(10, 20), makeClip(100, 104)] }),
      source,
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })

    expect(argv(plan).join(' ')).toContain('-ss 10 -to 20 -i /cache/source/abc.mp4')
    expect(argv(plan).join(' ')).toContain('-ss 100 -to 104 -i /cache/source/abc.mp4')
  })

  it('gives back the transition at every join, so the reel is not the sum of its clips', () => {
    const clips = [makeClip(0, 10), makeClip(20, 30), makeClip(40, 50)]
    const cut = buildRenderPlan({
      project: project({ clips, transition: 'cut' }),
      source,
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })
    const faded = buildRenderPlan({
      project: project({ clips, transition: 'crossfade', transitionSeconds: 0.5 }),
      source,
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })

    expect(cut.duration).toBe(30)
    expect(faded.duration).toBe(29)
    // Each clip opens on the last half second of the one before, and the join
    // cuts that half second off the one before.
    expect(graph(faded)).toContain('xfade=transition=fade:duration=0.5:offset=0')
    expect(argv(faded).join(' ')).toContain('-ss 9.5 -i /out.mp4.piece0.mkv')
    expect(faded.files[0]!.content).toBe([
      'ffconcat version 1.0',
      `file '/out.mp4.piece0.mkv'`, 'outpoint 9.5',
      `file '/out.mp4.piece1.mkv'`, 'outpoint 9.5',
      `file '/out.mp4.piece2.mkv'`, '',
    ].join('\n'))
    expect(cut.files[0]!.content).not.toContain('outpoint')
  })

  it('renders each piece in its own run and joins the files, so memory is one clip, not the reel', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(0, 10), makeClip(20, 30), makeClip(40, 50)], intro: true }),
      source,
      intro: { path: '/hf/intro.mp4', duration: 3, hasAudio: false },
      outro: null,
      outputPath: '/out/x.part.mp4',
    })

    expect(plan.steps).toHaveLength(5)
    expect(plan.temps.slice(0, 4)).toEqual([0, 1, 2, 3].map(i => `/out/x.part.mp4.piece${i}.mkv`))
    // Every clip run opens the match once; the join never opens it at all.
    for (const step of plan.steps.slice(1, 4)) expect(step.args.filter(a => a === source.path)).toHaveLength(1)
    const join = plan.steps.at(-1)!.args
    expect(join).not.toContain(source.path)
    expect(join.join(' ')).toContain('-f concat -safe 0 -i /out/x.part.mp4.pieces.ffconcat')
    expect(plan.temps).toContain('/out/x.part.mp4.pieces.ffconcat')
    expect(join.at(-1)).toBe('/out/x.part.mp4')
  })

  it('plays the bookends\' own sound at the brand level', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(0, 10)], intro: true, outro: true, output: { height: 1080, fps: 30, matchAudio: 0.35, brandAudio: 0.4 } }),
      source,
      intro: { path: '/hf/intro.mp4', duration: 3, hasAudio: true },
      outro: { path: '/hf/outro.mp4', duration: 5, hasAudio: true },
      outputPath: '/out.mp4',
    })
    expect(graph(plan)).toContain('aresample=48000,volume=0.4[ia]')
    expect(graph(plan)).toContain('aresample=48000,volume=0.4[oa]')
  })

  it('stretches a slow-motion clip in both picture and sound', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(0, 8, { speed: 0.5 })] }),
      source,
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })

    expect(plan.duration).toBe(16)
    expect(graph(plan)).toContain('setpts=2*PTS')
    expect(graph(plan)).toContain('atempo=0.5')
  })

  it('lays a silent bookend on a synthetic track rather than an empty pad', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(0, 5)], intro: true }),
      source,
      intro: { path: '/public/reel/intro.mp4', duration: 3, hasAudio: false },
      outro: null,
      outputPath: '/out.mp4',
    })

    expect(graph(plan)).toContain('anullsrc')
    expect(plan.duration).toBe(7.6)
  })

  it('places each song at its film second, cut to its span, faded and at its volume', () => {
    const base = { title: '', url: '', duration: 200, loop: false, fadeIn: 0 }
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(0, 10)] }),
      source,
      songs: [
        { song: { ...base, id: 'a', audioId: 'zzzzzzzzzzz', at: 0, startAt: 42, length: null, volume: 0.8, fadeOut: 2 }, facts: { path: '/cache/music/zzz.m4a', duration: 200, hasAudio: true } },
        { song: { ...base, id: 'b', audioId: 'yyyyyyyyyyy', at: 2.5, startAt: 0, length: 3, volume: 1.2, fadeOut: 0, fadeIn: 0.5 }, facts: { path: '/cache/music/yyy.m4a', duration: 200, hasAudio: true } },
      ],
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })

    expect(argv(plan).join(' ')).toContain('-ss 42 -i /cache/music/zzz.m4a')
    expect(graph(plan)).toContain('atrim=0:10,asetpts=PTS-STARTPTS,aresample=48000,afade=t=out:st=8:d=2,volume=0.8[m0]')
    expect(graph(plan)).toContain('atrim=0:3,asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:st=0:d=0.5,volume=1.2,adelay=2500|2500[m1]')
    expect(graph(plan)).toContain('[m0][m1]amix=inputs=3')
  })
})
