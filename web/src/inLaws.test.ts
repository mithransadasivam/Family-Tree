import { describe, expect, it } from 'vitest'
import { derivedInLaws } from './graph'
import type { Relationship } from './types'

const rel = (a: number, type: string, b: number) =>
  ({ id: 0, tree: 1, member_1: a, member_2: b, relationship_type: 0, relationship_type_name: type }) as Relationship
const f = new Map<number, 'male' | 'female'>([[3, 'female'], [4, 'female'], [5, 'female']])

// 1 Ramanathan, 2 Thenmozhi (wife), 3 Deepa wife of 10, 4 Saranya wife of 11, 10/11 sons
const base = [
  rel(1, 'Husband', 2), rel(1, 'Father', 10), rel(1, 'Father', 11),
  rel(3, 'Wife', 10), rel(4, 'Wife', 11),
]

describe('derivedInLaws', () => {
  it('makes a son\'s wife the daughter-in-law of both parents, with no link entered', () => {
    expect(derivedInLaws(2, base, f).map((x) => [x.other, x.label])).toEqual([[3, 'Daughter-in-Law'], [4, 'Daughter-in-Law']])
    expect(derivedInLaws(1, base, f).map((x) => x.other)).toEqual([3, 4])
  })
  it('skips someone already linked to this person', () => {
    const rels = [...base, rel(4, 'Daughter-in-Law', 2)]
    expect(derivedInLaws(2, rels, f).map((x) => x.other)).toEqual([3])
  })
  it('skips a wife explicitly made the in-law of another wife', () => {
    const rels = [...base, rel(5, 'Wife', 1), rel(3, 'Daughter-in-Law', 5)]
    expect(derivedInLaws(2, rels, f).map((x) => x.other)).toEqual([4])
  })
  it('gives a spouse their partner\'s parents as in-laws', () => {
    expect(derivedInLaws(3, base, f).map((x) => x.other)).toEqual([1])
  })
})
