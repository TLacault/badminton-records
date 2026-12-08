import { computed, ref } from 'vue'
import { expect, test, vi } from 'vitest'

vi.stubGlobal('ref', ref)
vi.stubGlobal('computed', computed)
vi.stubGlobal('onBeforeUnmount', () => {})
vi.stubGlobal('useSupabaseClient', () => ({}))

const { useTaggingSession } = await import('./useTaggingSession')

test('a break pressed again before the next point replaces the first, keeping its start', () => {
  const config = ref({ format: 'singles', rules: { bestOf: 3, pointsToWin: 21, winBy: 2, pointsCap: 30 } } as never)
  const rally = { idx: 0, winnerSide: 'A' as const, isLet: false, isHighlight: false, scoredByPlayerId: null, endedAtSeconds: 20 }
  const s = useTaggingSession('m', config, [rally])
  s.endBreak(35)
  s.endBreak(45)
  s.endBreak(50)
  expect(s.breaks.value.map(b => [b.startsAtSeconds, b.endsAtSeconds])).toEqual([[20, 50]])
  s.undo()
  expect(s.breaks.value.map(b => [b.startsAtSeconds, b.endsAtSeconds])).toEqual([[20, 45]])
})
