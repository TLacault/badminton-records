import type { BadnetHead, Entry, Listing } from './index'
import { describe, expect, it } from 'vitest'
import steHelene from './__fixtures__/ste-helene.json'
import { detectFormat, estimate, exchange, expectedPoints, regState, registrationsOf, sidesOf, stakeCoefficient, waitingPosition, winChance } from './index'

// Badnet's Tournoi de Ste Hélène (Jan 2027), names and licences anonymised but Tim's.
const entries = steHelene.entries as Entry[]
const TIM = '07667823'

describe('points grid', () => {
  it('reads the singles grid from either side', () => {
    expect(exchange(500, 500, false)).toEqual({ win: 20, loss: 14 })
    expect(exchange(530, 400, false)).toEqual({ win: 15, loss: 12 })
    expect(exchange(400, 530, false)).toEqual({ win: 24, loss: 16 })
    expect(exchange(1500, 400, true)).toEqual({ win: 6, loss: 0 })
  })

  it('makes an even match worth a small positive amount and a mismatch near zero either way', () => {
    expect(expectedPoints(800, 800, true)).toBeCloseTo(6, 5)
    expect(winChance(500)).toBeGreaterThan(0.78)
    expect(winChance(500)).toBeLessThan(0.84)
    expect(Math.abs(expectedPoints(400, 1400, false))).toBeLessThan(25)
  })
})

describe('stake coefficient', () => {
  it.each([
    ['Promobad du Sport Athlétique Mérignacais', 0.2],
    ['Championnat Départemental 33 - Championnat de Gironde Adultes Doubles', 1.3],
    ['Championnats Régionaux Seniors Nouvelle-Aquitaine', 1.4],
    ['12e Tournoi Régional du Volant Pomerolais', 1],
    ['Tournoi de Ste Hélène', 1],
  ])('%s → %s', (name, e) => expect(stakeCoefficient(name)).toBe(e))
})

describe('format', () => {
  it('trusts the organiser notes, then the series caps', () => {
    expect(detectFormat('Des poules uniques de 4 ou 5.', [])).toEqual({ format: 'single-pool', sure: true })
    expect(detectFormat('', [{ name: 'DH S1', discipline: 'DH', entries: 5, capacity: 5, unit: 'paires' }]))
      .toEqual({ format: 'single-pool', sure: false })
    expect(detectFormat('Sortie de poules en élimination directe', [])).toEqual({ format: 'pools-ko', sure: true })
  })
})

describe('a real registration list', () => {
  it('finds Tim and his singles registration', () => {
    expect(registrationsOf(entries, TIM)).toEqual([{ discipline: 'S', status: 'SH oui', partner: null, waiting: null }])
  })

  it('reads waiting-list positions', () => {
    expect(waitingPosition('SH oui (R3)')).toBe(3)
    expect(waitingPosition('Inscrit')).toBeNull()
    const waiting = sidesOf(entries, 'SH').filter(s => s.waiting)
    expect(waiting).toHaveLength(9)
  })

  it('pairs doubles players by partner name', () => {
    const pairs = sidesOf(entries, 'DH')
    expect(pairs.every(p => p.licences.length <= 2)).toBe(true)
    // 90 DH registrations make about 45 pairs.
    expect(pairs.length).toBeGreaterThan(40)
    expect(pairs.length).toBeLessThan(50)
  })

  it('estimates a singles bracket around our cote', () => {
    const est = estimate({
      event: 'SH',
      rating: 495,
      entries,
      draws: steHelene.draws,
      notes: steHelene.notes,
      coefficient: 1,
      ourLicences: [TIM],
    })!
    expect(est.opponents.length).toBeGreaterThan(3)
    expect(est.opponents.some(o => o.licences.includes(TIM))).toBe(false)
    expect(est.bracket![0]).toBeLessThanOrEqual(495)
    expect(est.best).toBeGreaterThan(est.expected)
  })
})

describe('registration state', () => {
  const listing = { startDate: '2027-01-09', endDate: '2027-01-10', isRegistrationOpen: true } as Listing
  const head = steHelene as unknown as BadnetHead
  it('is open before the close, waitlisted once a list exists, closed after', () => {
    expect(regState(listing, { ...head, waitlist: [] }, new Date('2026-12-19T12:00:00Z'))).toBe('open')
    expect(regState(listing, head, new Date('2026-12-19T12:00:00Z'))).toBe('waitlist')
    expect(regState(listing, head, new Date('2027-01-05T12:00:00Z'))).toBe('closed')
    expect(regState(listing, head, new Date('2027-01-11T12:00:00Z'))).toBe('past')
  })
})
