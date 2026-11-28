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
    output: { height: 1080, fps: 30, matchAudio: 0.35 },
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
      music: null,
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
  })

  it('builds the frame in on the first clip and plays it backwards at the end of the last', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(10, 20), makeClip(30, 40)] }),
      source, music: null, intro: null, outro: null,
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
    // The match fades in once the bands are built, and out before they leave.
    expect(g).toContain('[w0]format=yuva420p,fade=t=in:st=0.9:d=0.5:alpha=1[wf0]')
    expect(g).toContain('[w1]format=yuva420p,fade=t=out:st=8.1:d=0.5:alpha=1[wf1]')
  })

  it('lays the full video scoreboard over each clip when the score is printed', () => {
    const plan = buildRenderPlan({
      project: project({ scoreboard: { portrait: false, landscape: true }, orientation: 'landscape', clips: [makeClip(10, 20)] }),
      source, music: null, intro: null, outro: null,
      scoreLists: ['/out/x-score0.ffconcat'],
      outputPath: '/out.mp4',
    })
    expect(argv(plan).join(' ')).toContain('-f concat -safe 0 -i /out/x-score0.ffconcat')
    expect(graph(plan)).toContain('scale=1920:1080,format=rgba[s0]')
    expect(graph(plan)).toContain('[c0][s0]overlay=0:0:eof_action=repeat')
  })

  it('loops a song shorter than the reel, and only then', () => {
    const run = (loop: boolean, songSeconds: number) => buildRenderPlan({
      project: project({ clips: [makeClip(10, 40)], music: { ...project().music, videoId: 'abcdefghijk', loop } }),
      source, intro: null, outro: null,
      music: { path: '/song.m4a', duration: songSeconds, hasAudio: true },
      outputPath: '/out.mp4',
    }).steps.flatMap(step => step.args).join(' ')
    expect(run(true, 20)).toContain('-stream_loop -1 -ss 0 -i /song.m4a')
    expect(run(true, 200)).not.toContain('-stream_loop')
    expect(run(false, 20)).not.toContain('-stream_loop')
  })

  it('pads to black bands without a frame', () => {
    const plan = buildRenderPlan({ project: project({ clips: [makeClip(10, 20)] }), source, music: null, intro: null, outro: null, outputPath: '/out.mp4' })
    expect(graph(plan)).toContain('pad=1080:1920:0:560:color=black')
  })

  it('fills a 16:9 picture in landscape, with no frame or bands', () => {
    const plan = buildRenderPlan({
      project: project({ orientation: 'landscape', clips: [makeClip(10, 20)] }),
      source, music: null, intro: null, outro: null,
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
      music: null,
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })).toThrow(/no clips/)
  })

  it('seeks each clip on the input rather than trimming after the decode', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(10, 20), makeClip(100, 104)] }),
      source,
      music: null,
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
      music: null,
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })
    const faded = buildRenderPlan({
      project: project({ clips, transition: 'crossfade', transitionSeconds: 0.5 }),
      source,
      music: null,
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
      music: null,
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

  it('stretches a slow-motion clip in both picture and sound', () => {
    const plan = buildRenderPlan({
      project: project({ clips: [makeClip(0, 8, { speed: 0.5 })] }),
      source,
      music: null,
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
      music: null,
      intro: { path: '/public/reel/intro.mp4', duration: 3, hasAudio: false },
      outro: null,
      outputPath: '/out.mp4',
    })

    expect(graph(plan)).toContain('anullsrc')
    expect(plan.duration).toBe(7.6)
  })

  it('trims the song to the film and fades it out at the end', () => {
    const plan = buildRenderPlan({
      project: project({
        clips: [makeClip(0, 10)],
        music: { ...emptyProject().music, kind: 'youtube', videoId: 'zzzzzzzzzzz', startAt: 42, fadeOutSeconds: 2 },
      }),
      source,
      music: { path: '/cache/music/zzz.m4a', duration: 200, hasAudio: true },
      intro: null,
      outro: null,
      outputPath: '/out.mp4',
    })

    expect(argv(plan).join(' ')).toContain('-ss 42 -i /cache/music/zzz.m4a')
    expect(graph(plan)).toContain('atrim=0:10')
    expect(graph(plan)).toContain('afade=t=out:st=8:d=2')
    expect(graph(plan)).toContain('amix=inputs=2')
  })
})

describe('atempoChain', () => {
  it('chains past the filter\'s own limits', () => {
    expect(atempoChain(1)).toEqual([])
    expect(atempoChain(0.5)).toEqual(['atempo=0.5'])
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5'])
    expect(atempoChain(2)).toEqual(['atempo=2'])
  })
})

