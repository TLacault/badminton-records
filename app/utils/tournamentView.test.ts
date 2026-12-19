import type { Listing, Summary } from '~~/shared/tournaments'
import type { StoredTournament } from './tournamentView'
import { describe, expect, it } from 'vitest'
import { filterTournaments, decorateTournament, defaultFilters, recommendations, sortRows } from './tournamentView'

const NOW = new Date('2026-12-19T12:00:00Z')
const US = [{ name: 'Tim', licence: '07667823' }]

function stored(id: string, over: Partial<Listing> = {}, extra: Partial<StoredTournament> = {}): StoredTournament {
  const listing: Listing = {
    competitionId: id, number: '1', name: `Tournoi ${id}`, location: 'Pessac', department: '33',
    latitude: 44.8, longitude: -0.63, startDate: '2027-01-16', endDate: '2027-01-17',
    registrationDate: '2026-11-01', registrationTime: '08:00:00', limitDate: '2027-01-05', limitTime: '23:59:00',
    isRegistrationOpen: true, isCircuit: false, isTeamPlayed: false, discipline: 'SH, DH, DX',
    sublevel: 'D9, P10, P11', category: 'Adultes', registrationSoftware: 'Badnet', organizer: null, organizerInitials: null,
    ...over,
  }
  return {
    id, poona: '1', name: listing.name, start_date: listing.startDate, end_date: listing.endDate, listing,
    badnet: null, summary: null, badnet_error: null, badnet_fetched_at: null, opened_at: null, first_seen_at: '2026-11-01T00:00:00Z',
    ...extra,
  }
}

const pick = (expected: number, ours = false): Summary => ({
  ours: (ours ? { '07667823': [{ discipline: 'D' as const, status: 'DH S5', partner: 'CHAPOUR Adrien', waiting: null }] } : {}) as Summary['ours'],
  estimates: [{ event: 'DH' as const, expected, best: expected * 10, rating: 840, opponents: [], matches: 3, maxMatches: 5, bracket: null, seriesKnown: false, coefficient: 1, format: 'pools-ko' as const, formatSure: false, who: [] }],
  field: {}, coefficient: 1, eligible: true, ratings: {},
})

describe('tournament rows', () => {
  it('decorates a listing: distance, events, state', () => {
    const r = decorateTournament(stored('a'), US, NOW)
    expect(r.state).toBe('open')
    expect(r.events).toEqual(['SH', 'DH', 'MX'])
    expect(r.km).toBeLessThan(10)
    expect(r.closesInDays).toBe(18)
  })

  it('filters by state, distance and youth-only, but never hides a tournament we are in', () => {
    const rows = [
      decorateTournament(stored('open'), US, NOW),
      decorateTournament(stored('far', { latitude: 48.85, longitude: 2.35 }), US, NOW),
      decorateTournament(stored('kids', { category: 'Poussins, Benjamins' }), US, NOW),
      decorateTournament(stored('closed-in', { limitDate: '2026-12-01' }, { summary: pick(5, true) }), US, NOW),
    ]
    expect(filterTournaments(rows, defaultFilters()).map(r => r.id)).toEqual(['open', 'closed-in'])
  })

  it('sorts by expected points with nulls last, and recommends the best open ones', () => {
    const rows = [
      decorateTournament(stored('low', {}, { summary: pick(2) }), US, NOW),
      decorateTournament(stored('none'), US, NOW),
      decorateTournament(stored('high', {}, { summary: pick(9) }), US, NOW),
      decorateTournament(stored('promo', { name: 'Promobad X' }, { summary: { ...pick(20), coefficient: 0.2 } }), US, NOW),
    ]
    expect(sortRows(rows, 'points', 'desc').map(r => r.id)).toEqual(['promo', 'high', 'low', 'none'])
    // The promobad is costly-or-unknown here (no price), so it is not recommended.
    expect(recommendations(rows, 200).map(r => r.id)).toEqual(['high', 'low'])
  })
})
