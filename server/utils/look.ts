import type { Adjust } from '~~/shared/reel'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { adjustFilter, cubeFile, hasColour, lutName, readAdjust } from '~~/shared/reel'
import { CACHE_DIR, exists } from './reel'

const LUT_DIR = join(CACHE_DIR, 'luts')

/** A look's ffmpeg chain, its LUT written first ('' = no correction). One .cube per look, kept. */
export async function lookFilter(raw: Adjust | null | undefined): Promise<string> {
  const a = readAdjust(raw)
  const path = join(LUT_DIR, lutName(a))
  if (hasColour(a) && !(await exists(path))) {
    await mkdir(LUT_DIR, { recursive: true })
    await writeFile(`${path}.part`, cubeFile(a))
    await rename(`${path}.part`, path)
  }
  return adjustFilter(a, path)
}
