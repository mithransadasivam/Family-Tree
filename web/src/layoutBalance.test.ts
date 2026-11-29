import { describe, expect, it } from 'vitest'
import { layoutForest, personX } from './layout'
import { computeTreeLayout } from './treeLayout'
import type { Member, Relationship } from './types'

const person = (id: number, first_name: string): Member =>
  ({ id, tree: 1, first_name, last_name: '', gender: '', phone: '', phone_public: false, email: '', address: '',
     user: null, photo_url: '', birth_date: null, birth_place: '', death_date: null, death_place: '' }) as Member
let relId = 1
const rel = (a: number, type: string, b: number): Relationship =>
  ({ id: relId++, tree: 1, member_1: a, member_2: b, relationship_type: 0, relationship_type_name: type }) as Relationship

/** Grandfather 1 with two sons, 2 (wife 3) and 4 (wife 5): each son is half of a couple. */
const family = () => {
  const members = [1, 2, 3, 4, 5].map((i) => person(i, `P${i}`))
  const rels = [rel(1, 'Father', 2), rel(1, 'Father', 4), rel(3, 'Wife', 2), rel(5, 'Wife', 4)]
  return layoutForest(computeTreeLayout(members, rels).forest)
}

describe('link balance', () => {
  it('a parent sits midway between the two links that leave it, even when the children are couples', () => {
    const { placed } = family()
    const parent = placed.find((p) => p.depth === 0)!
    expect(parent.kids).toHaveLength(2)
    const [a, b] = parent.kids.map((k) => personX(k, 0))
    expect(parent.cx - a).toBeCloseTo(b - parent.cx, 5) // left run equals right run
  })

  it('still works for single children', () => {
    const members = [1, 2, 3].map((i) => person(i, `P${i}`))
    const rels = [rel(1, 'Father', 2), rel(1, 'Father', 3)]
    const parent = layoutForest(computeTreeLayout(members, rels).forest).placed.find((p) => p.depth === 0)!
    const [a, b] = parent.kids.map((k) => personX(k, 0))
    expect(parent.cx - a).toBeCloseTo(b - parent.cx, 5)
  })
})
