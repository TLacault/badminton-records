<script setup lang="ts">
import type { Adjust } from '~~/shared/reel'
import { hasColour, LUT_SIZE, lutData, readAdjust } from '~~/shared/reel'

/**
 * The video, drawn through the look: the same 3D LUT the render hands to
 * ffmpeg's lut3d (shared/reel/adjust.ts), applied on the GPU to every frame.
 * What this shows is what the render makes; only sharpening differs a little,
 * being done here at the preview's size. Emits `unsupported` without WebGL 2,
 * so the page can fall back to the CSS approximation.
 */
const props = defineProps<{ video: HTMLVideoElement | null, adjust: Adjust | null | undefined }>()
const emit = defineEmits<{ unsupported: [] }>()

const canvas = ref<HTMLCanvasElement | null>(null)
let gl: WebGL2RenderingContext | null = null
let lutTex: WebGLTexture | null = null
let videoTex: WebGLTexture | null = null
let uni: Record<string, WebGLUniformLocation | null> = {}
let frameHandle = 0
let stopped = false

const VERT = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float; precision highp sampler3D;
uniform sampler2D video; uniform sampler3D lut;
uniform float size; uniform vec2 texel; uniform float sharp; uniform bool useLut;
in vec2 uv; out vec4 color;
void main() {
  vec3 c = texture(video, uv).rgb;
  if (sharp > 0.0) {
    vec3 blur = (c + texture(video, uv + vec2(texel.x, 0.0)).rgb + texture(video, uv - vec2(texel.x, 0.0)).rgb
      + texture(video, uv + vec2(0.0, texel.y)).rgb + texture(video, uv - vec2(0.0, texel.y)).rgb) / 5.0;
    c = clamp(c + sharp * (c - blur), 0.0, 1.0);
  }
  if (useLut) c = texture(lut, c * ((size - 1.0) / size) + 0.5 / size).rgb;
  color = vec4(c, 1.0);
}`

function setup(): boolean {
  gl = canvas.value?.getContext('webgl2', { alpha: false, antialias: false }) ?? null
  if (!gl) return false
  const shader = (type: number, src: string) => {
    const s = gl!.createShader(type)!
    gl!.shaderSource(s, src)
    gl!.compileShader(s)
    return s
  }
  const prog = gl.createProgram()!
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT))
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG))
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false
  gl.useProgram(prog)

  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  const loc = gl.getAttribLocation(prog, 'p')
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
  uni = Object.fromEntries(['video', 'lut', 'size', 'texel', 'sharp', 'useLut'].map(n => [n, gl!.getUniformLocation(prog, n)]))

  videoTex = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, videoTex)
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v)

  lutTex = gl.createTexture()
  gl.activeTexture(gl.TEXTURE1)
  gl.bindTexture(gl.TEXTURE_3D, lutTex)
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_3D, k, v)
  gl.uniform1i(uni.video!, 0)
  gl.uniform1i(uni.lut!, 1)
  gl.uniform1f(uni.size!, LUT_SIZE)
  return true
}

/** The LUT only changes with the look: rebuilt (36k points, a few ms) on a slider move, not per frame. */
function uploadLut() {
  if (!gl) return
  const a = readAdjust(props.adjust)
  gl.activeTexture(gl.TEXTURE1)
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, LUT_SIZE, LUT_SIZE, LUT_SIZE, 0, gl.RGB, gl.FLOAT, lutData(a))
  gl.uniform1i(uni.useLut!, hasColour(a) ? 1 : 0)
  // The render's 5×5 unsharp at full size, scaled to the preview's 3×3 at its own.
  gl.uniform1f(uni.sharp!, a.sharpness * 0.9)
}

function draw() {
  const v = props.video
  if (!gl || !v || v.readyState < 2 || !v.videoWidth) return
  const c = canvas.value!
  if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
    c.width = v.videoWidth
    c.height = v.videoHeight
    gl.viewport(0, 0, c.width, c.height)
    gl.uniform2f(uni.texel!, 1 / c.width, 1 / c.height)
  }
  gl.activeTexture(gl.TEXTURE0)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v)
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
}

/** Every decoded frame, whether playing or seeking. One chain at a time: a new video restarts it. */
let generation = 0
function loop() {
  const mine = ++generation
  const tick = () => {
    if (stopped || mine !== generation) return
    draw()
    const v = props.video
    if (v && 'requestVideoFrameCallback' in v) frameHandle = v.requestVideoFrameCallback(tick)
    else frameHandle = requestAnimationFrame(tick)
  }
  tick()
}

onMounted(() => {
  if (!setup()) return emit('unsupported')
  uploadLut()
  loop()
})
watch(() => props.adjust, () => {
  uploadLut()
  draw()
}, { deep: true })
watch(() => props.video, (v) => {
  v?.addEventListener('loadeddata', draw)
  v?.addEventListener('seeked', draw)
  if (gl) loop()
}, { immediate: true })
onBeforeUnmount(() => {
  stopped = true
  cancelAnimationFrame(frameHandle)
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
})
</script>

<template>
  <canvas ref="canvas" class="pointer-events-none absolute inset-0 h-full w-full object-contain" />
</template>
