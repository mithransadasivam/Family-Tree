import type { Member, Relationship } from './types'

// Relationship classification, based on the Android app (TreeViewScreen.kt).
// `relationship_type_name` describes what member_1 IS to member_2.
const SPOUSE = new Set(['Spouse', 'Husband', 'Wife', 'Partner', 'Fiance', 'Fiancee'])
const PARENT = new Set(['Father', 'Mother', 'Stepfather', 'Stepmother', 'Step Father', 'Step Mother'])
const CHILD = new Set([
  'Son', 'Daughter', 'Stepson', 'Stepdaughter', 'Step Son', 'Step Daughter',
  'Adopted Son', 'Adopted Daughter',
])
// Two generations apart. Drawn as a direct link only when the generation in between is
// not recorded, otherwise the grandchild would be placed twice (under the grandparent
// and under their real parent).
const GRANDPARENT = new Set(['Grandfather', 'Grandmother'])
const GRANDCHILD = new Set(['Grandson', 'Granddaughter'])

export const isSpouseType = (name: string) => SPOUSE.has(name)

/** [ancestor, descendant] if this link is a parent/child (or grandparent/grandchild) kind. */
export function parentEdgeOf(r: Relationship): [number, number] | null {
  const name = r.relationship_type_name
  if (PARENT.has(name) || GRANDPARENT.has(name)) return [r.member_1, r.member_2]
  if (CHILD.has(name) || GRANDCHILD.has(name)) return [r.member_2, r.member_1]
  return null
}

export type Group =
  | 'Grandparents'
  | 'Parents'
  | 'Spouse'
  | 'Siblings'
  | 'Children'
  | 'Grandchildren'
  | 'In-laws'
  | 'Extended family'

export const GROUP_ORDER: Group[] = [
  'Grandparents',
  'Parents',
  'Spouse',
  'Siblings',
  'Children',
  'Grandchildren',
  'In-laws',
  'Extended family',
]

type Dir = { group: Group; inverse: Group; inverseLabel: string }
const FAMILY: Record<string, Dir> = {}
const def = (names: string[], group: Group, inverse: Group, inverseLabel: string) =>
  names.forEach((n) => (FAMILY[n] = { group, inverse, inverseLabel }))

// For a type T on (member_1 -> member_2): `group` is where member_1 sits from member_2's
// point of view, `inverse`/`inverseLabel` is where member_2 sits from member_1's.
def(['Father', 'Mother'], 'Parents', 'Children', 'Child')
def(['Step Father', 'Step Mother', 'Stepfather', 'Stepmother'], 'Parents', 'Children', 'Stepchild')
def(['Son', 'Daughter'], 'Children', 'Parents', 'Parent')
def(['Step Son', 'Step Daughter', 'Stepson', 'Stepdaughter'], 'Children', 'Parents', 'Step-parent')
def(['Adopted Son', 'Adopted Daughter'], 'Children', 'Parents', 'Adoptive parent')
def(['Grandfather', 'Grandmother'], 'Grandparents', 'Grandchildren', 'Grandchild')
def(['Grandson', 'Granddaughter'], 'Grandchildren', 'Grandparents', 'Grandparent')
def(['Brother', 'Sister'], 'Siblings', 'Siblings', 'Sibling')
def(['Step Brother', 'Step Sister'], 'Siblings', 'Siblings', 'Step-sibling')
def(['Adopted Brother', 'Adopted Sister'], 'Siblings', 'Siblings', 'Adopted sibling')
def(['Husband', 'Wife'], 'Spouse', 'Spouse', 'Spouse')
def(['Spouse'], 'Spouse', 'Spouse', 'Spouse')
def(['Partner'], 'Spouse', 'Spouse', 'Partner')
def(['Fiance', 'Fiancee'], 'Spouse', 'Spouse', 'Fiance / fiancee')
def(['Father-in-Law', 'Mother-in-Law'], 'In-laws', 'In-laws', 'Child-in-law')
def(['Son-in-Law', 'Daughter-in-Law'], 'In-laws', 'In-laws', 'Parent-in-law')
def(['Brother-in-Law', 'Sister-in-Law'], 'In-laws', 'In-laws', 'Sibling-in-law')
def(['Uncle', 'Aunt'], 'Extended family', 'Extended family', 'Nephew / niece')
def(['Cousin'], 'Extended family', 'Extended family', 'Cousin')
def(['Guardian'], 'Extended family', 'Extended family', 'Ward')

// Relationship types that tell us the gender of member_1 (the person being described).
export const MALE_TYPES = new Set([
  'Father', 'Stepfather', 'Step Father', 'Grandfather', 'Son', 'Stepson', 'Step Son', 'Adopted Son',
  'Grandson', 'Brother', 'Step Brother', 'Adopted Brother', 'Husband', 'Fiance', 'Uncle',
  'Father-in-Law', 'Son-in-Law', 'Brother-in-Law',
])
export const FEMALE_TYPES = new Set([
  'Mother', 'Stepmother', 'Step Mother', 'Grandmother', 'Daughter', 'Stepdaughter', 'Step Daughter',
  'Adopted Daughter', 'Granddaughter', 'Sister', 'Step Sister', 'Adopted Sister', 'Wife', 'Fiancee',
  'Aunt', 'Mother-in-Law', 'Daughter-in-Law', 'Sister-in-Law',
])

export type KnownGender = 'male' | 'female'

/**
 * Who is male or female. A person's own recorded gender wins; otherwise it is inferred from how
 * they were described in a link ("X is the Father of Y" says X is male). Anyone with neither
 * stays unknown, and is described with neutral words ("Child", "Sibling").
 */
export function inferGenders(rels: Relationship[], members: Member[] = []): Map<number, KnownGender> {
  const out = new Map<number, KnownGender>()
  for (const r of rels) {
    if (MALE_TYPES.has(r.relationship_type_name)) out.set(r.member_1, 'male')
    else if (FEMALE_TYPES.has(r.relationship_type_name)) out.set(r.member_1, 'female')
  }
  for (const m of members) {
    if (m.gender === 'male' || m.gender === 'female') out.set(m.id, m.gender)
    else if (m.gender === 'other') out.delete(m.id)
  }
  return out
}

// When we look at a link from member_1's side we describe member_2 with a neutral word;
// if member_2's gender is known we can use the specific one.
const GENDERED_INVERSE: Record<string, [string, string]> = {
  Child: ['Son', 'Daughter'],
  Parent: ['Father', 'Mother'],
  Sibling: ['Brother', 'Sister'],
  'Step-sibling': ['Step Brother', 'Step Sister'],
  'Adopted sibling': ['Adopted Brother', 'Adopted Sister'],
  Grandchild: ['Grandson', 'Granddaughter'],
  Grandparent: ['Grandfather', 'Grandmother'],
  Spouse: ['Husband', 'Wife'],
  'Fiance / fiancee': ['Fiance', 'Fiancee'],
  'Nephew / niece': ['Nephew', 'Niece'],
  Stepchild: ['Step Son', 'Step Daughter'],
  'Step-parent': ['Step Father', 'Step Mother'],
  'Adoptive parent': ['Adoptive Father', 'Adoptive Mother'],
  'Child-in-law': ['Son-in-Law', 'Daughter-in-Law'],
  'Parent-in-law': ['Father-in-Law', 'Mother-in-Law'],
  'Sibling-in-law': ['Brother-in-Law', 'Sister-in-Law'],
}

/** What the other person in `rel` is to `selfId`, in the groups the detail panel shows. */
export function classify(rel: Relationship, selfId: number, genders?: Map<number, KnownGender>) {
  const name = rel.relationship_type_name
  const selfIsFirst = rel.member_1 === selfId
  const other = selfIsFirst ? rel.member_2 : rel.member_1
  const d = FAMILY[name]
  if (!d) {
    return { group: 'Extended family' as Group, other, label: selfIsFirst ? `${name} of` : name }
  }
  if (!selfIsFirst) return { group: d.group, other, label: name }
  const pair = GENDERED_INVERSE[d.inverseLabel]
  const g = genders?.get(other)
  const label = pair && g ? pair[g === 'male' ? 0 : 1] : d.inverseLabel
  return { group: d.inverse, other, label }
}

const IN_LAW_TYPES = new Set([
  'Father-in-Law', 'Mother-in-Law', 'Son-in-Law', 'Daughter-in-Law', 'Brother-in-Law', 'Sister-in-Law',
])

export interface DerivedInLaw {
  other: number
  label: string
}

/**
 * In-laws nobody had to enter: the spouse of someone's child is their son/daughter-in-law, and the
 * parents of someone's spouse are their father/mother-in-law. A child of a spouse counts too, so a
 * second wife's daughter-in-law shows up for her without any extra link. A pair that already has a
 * recorded link is left to that link, and a married-in spouse who was explicitly linked as the
 * in-law of another of this person's spouses is not repeated here.
 */
export function derivedInLaws(
  selfId: number,
  rels: Relationship[],
  genders?: Map<number, KnownGender>,
): DerivedInLaw[] {
  const g = buildGraph(rels)
  const linked = new Set<number>()
  const explicitInLaw = new Map<number, Set<number>>() // person -> people they are explicitly in-laws with
  for (const r of rels) {
    if (r.member_1 === selfId) linked.add(r.member_2)
    if (r.member_2 === selfId) linked.add(r.member_1)
    if (IN_LAW_TYPES.has(r.relationship_type_name)) {
      add(explicitInLaw, r.member_1, r.member_2)
      add(explicitInLaw, r.member_2, r.member_1)
    }
  }
  const mine = new Set<number>([selfId, ...(g.spouses.get(selfId) ?? [])])
  // Other partners of my spouses (a husband's other wives), who may already have claimed the in-law.
  const coSpouses = new Set<number>()
  for (const sp of g.spouses.get(selfId) ?? []) for (const c of g.spouses.get(sp) ?? []) if (!mine.has(c)) coSpouses.add(c)
  const out = new Map<number, string>()
  const pick = (id: number, male: string, female: string, neutral: string) => {
    const x = genders?.get(id)
    return x === 'male' ? male : x === 'female' ? female : neutral
  }

  // Spouses of my children (or my spouses' children).
  for (const owner of mine) {
    for (const child of g.children.get(owner) ?? []) {
      for (const s of g.spouses.get(child) ?? []) {
        if (mine.has(s) || linked.has(s) || out.has(s)) continue
        if (g.parents.get(s)?.has(selfId)) continue
        if ([...coSpouses].some((q) => explicitInLaw.get(s)?.has(q))) continue
        out.set(s, pick(s, 'Son-in-Law', 'Daughter-in-Law', 'Child-in-law'))
      }
    }
  }
  // Parents of my spouse(s).
  for (const spouse of g.spouses.get(selfId) ?? []) {
    for (const p of g.parents.get(spouse) ?? []) {
      if (mine.has(p) || linked.has(p) || out.has(p)) continue
      out.set(p, pick(p, 'Father-in-Law', 'Mother-in-Law', 'Parent-in-law'))
    }
  }
  return [...out].map(([other, label]) => ({ other, label }))
}

export interface Graph {
  parents: Map<number, Set<number>>
  children: Map<number, Set<number>>
  spouses: Map<number, Set<number>>
  /** `${ancestor}>${descendant}` for links that skip a generation (grandparent -> grandchild). */
  skips: Set<string>
}

const add = (m: Map<number, Set<number>>, k: number, v: number) => {
  if (!m.has(k)) m.set(k, new Set())
  m.get(k)!.add(v)
}

export function buildGraph(rels: Relationship[]): Graph {
  const g: Graph = { parents: new Map(), children: new Map(), spouses: new Map(), skips: new Set() }
  const link = (parent: number, child: number) => {
    add(g.children, parent, child)
    add(g.parents, child, parent)
  }
  const skips: [number, number][] = [] // [grandparent, grandchild]
  for (const r of rels) {
    const name = r.relationship_type_name
    if (SPOUSE.has(name)) {
      add(g.spouses, r.member_1, r.member_2)
      add(g.spouses, r.member_2, r.member_1)
    } else if (PARENT.has(name)) {
      link(r.member_1, r.member_2)
    } else if (CHILD.has(name)) {
      link(r.member_2, r.member_1)
    } else if (GRANDPARENT.has(name)) {
      skips.push([r.member_1, r.member_2])
    } else if (GRANDCHILD.has(name)) {
      skips.push([r.member_2, r.member_1])
    }
    // Siblings, cousins, in-laws, etc. are derived from the above, not drawn as edges.
  }
  for (const [grandparent, grandchild] of skips) {
    const bridged = [...(g.children.get(grandparent) ?? [])].some((p) => g.children.get(p)?.has(grandchild))
    // Someone's spouse counts as bridging too: Gran -> (her son's wife) -> grandchild.
    const viaSpouse = [...(g.children.get(grandparent) ?? [])].some((p) =>
      [...(g.spouses.get(p) ?? [])].some((s) => g.children.get(s)?.has(grandchild)),
    )
    if (!bridged && !viaSpouse) {
      link(grandparent, grandchild)
      g.skips.add(`${grandparent}>${grandchild}`)
    }
  }
  return g
}

/**
 * A fixed order for people that depends on who they are, not on when they were entered: oldest
 * first, then by name. Id is only the last resort, for two people who are otherwise identical.
 */
/** Sort key for age: the full date when known, else just the year (people from other families). */
const birthKey = (m: Member) => m.birth_date ?? (m.birth_year ? String(m.birth_year) : '9999')

export const canonicalOrder = (a: Member, b: Member) =>
  birthKey(a).localeCompare(birthKey(b)) ||
  a.first_name.localeCompare(b.first_name) ||
  a.last_name.localeCompare(b.last_name) ||
  a.id - b.id

/** Members with no recorded parents - candidate roots for the tree view. */
export function findRoots(members: Member[], g: Graph): Member[] {
  const roots = members.filter((m) => !g.parents.has(m.id)).sort(canonicalOrder)
  // Show one of each spouse pair only.
  const seen = new Set<number>()
  return roots.filter((m) => {
    if (seen.has(m.id)) return false
    seen.add(m.id)
    g.spouses.get(m.id)?.forEach((s) => seen.add(s))
    return true
  })
}

/**
 * A family unit: a person plus their spouse(s), drawn side by side, with the children they
 * share (or that either of them has) hanging below. `people[0]` is the person the unit was
 * reached through - the child of the unit above - so that is where the parent link lands.
 */
export interface Unit {
  id: number
  people: Member[]
  children: Unit[]
  /** Reached by a grandparent link: drawn two rows below its parent unit, not one. */
  skip: boolean
  /** Row this unit belongs on, from `assignGenerations`. When absent, rows follow the branch depth. */
  gen?: number
  /**
   * Children of this unit who are already drawn elsewhere (typically a married-in spouse,
   * shown beside their partner). They get a link from this unit rather than a second card.
   */
  refs: number[]
}

const byBirth = (a: Member, b: Member) => birthKey(a).localeCompare(birthKey(b)) || a.id - b.id

/**
 * Turn the whole family graph into a forest of unit trees. `mainId` is drawn first (leftmost);
 * every other family line follows, so an in-law's parents are never dropped. Each person gets
 * exactly one card; a child who already has one is recorded in `refs` and linked instead.
 */
export function buildForest(
  mainId: number | null,
  members: Map<number, Member>,
  g: Graph,
  gens?: Map<number, number>,
): Unit[] {
  const visited = new Set<number>()
  const build = (id: number): Unit | null => {
    const m = members.get(id)
    if (!m || visited.has(id)) return null
    visited.add(id)
    const spouses = [...(g.spouses.get(id) ?? [])]
      .filter((s) => members.has(s) && !visited.has(s))
      .map((s) => members.get(s)!)
    spouses.forEach((s) => visited.add(s.id))
    const people = [m, ...spouses]
    const kidIds = new Set<number>()
    people.forEach((p) => g.children.get(p.id)?.forEach((c) => kidIds.add(c)))
    const marriedIntoFamily = (childId: number) =>
      [...(g.spouses.get(childId) ?? [])].some((sp) => members.has(sp) && !visited.has(sp) && g.parents.has(sp))
    const refs: number[] = []
    const children: Unit[] = []
    ;[...kidIds]
      .map((c) => members.get(c))
      .filter((c): c is Member => !!c)
      // Birth order, except a child who married into a family with known parents goes last:
      // that spouse's parents are drawn off to the right, so this keeps their link from
      // crossing the other siblings' lines.
      .sort((a, b) => Number(marriedIntoFamily(a.id)) - Number(marriedIntoFamily(b.id)) || byBirth(a, b))
      .forEach((c) => {
        if (visited.has(c.id)) {
          refs.push(c.id)
          return
        }
        const unit = build(c.id)
        if (unit) {
          // A direct (non-skip) parent link means the child belongs on the next row.
          unit.skip = !people.some(
            (p) => g.children.get(p.id)?.has(c.id) && !g.skips.has(`${p.id}>${c.id}`),
          )
          children.push(unit)
        }
      })
    return { id, people, children, skip: false, refs, gen: gens?.get(id) }
  }

  const forest: Unit[] = []
  const add = (id: number) => {
    const u = build(id)
    if (u) forest.push(u)
  }
  if (mainId !== null) add(mainId)
  // Remaining family lines: the oldest known generation first, then anyone not yet reached.
  const rest = [...members.values()].sort(canonicalOrder)
  rest.filter((m) => !g.parents.has(m.id)).forEach((m) => add(m.id))
  rest.forEach((m) => add(m.id))
  return forest
}

/** Number of generations (rows) in a unit tree. */
export function depthOf(u: Unit | null): number {
  return u ? Math.max(1, ...u.children.map((c) => (c.skip ? 2 : 1) + depthOf(c))) : 0
}

/** Number of people drawn in a unit tree. */
export function countPeople(u: Unit): number {
  return u.people.length + u.children.reduce((n, c) => n + countPeople(c), 0)
}

/**
 * True if anyone is recorded as this person's child or grandchild. Such a person is a "root"
 * of the family and cannot be deleted (the server enforces the same rule).
 */
export function hasDescendants(personId: number, rels: Relationship[]): boolean {
  return rels.some((r) => {
    const t = r.relationship_type_name
    if (r.member_1 === personId && (PARENT.has(t) || GRANDPARENT.has(t))) return true
    if (r.member_2 === personId && (CHILD.has(t) || GRANDCHILD.has(t))) return true
    return false
  })
}

export interface ParentLink {
  parentId: number
  typeName: 'Father' | 'Mother'
}
export interface SiblingParentOffer {
  childId: number
  links: ParentLink[]
}

/**
 * Birth parents of `personId` on record: "P is the Father/Mother of X", or "X is the Son/Daughter of P"
 * when P's gender is known (otherwise we cannot say Father or Mother, so P is skipped).
 */
export function birthParentsOf(
  personId: number,
  rels: Relationship[],
  genders: Map<number, KnownGender>,
): Map<number, 'Father' | 'Mother'> {
  const out = new Map<number, 'Father' | 'Mother'>()
  for (const r of rels) {
    const t = r.relationship_type_name
    if (r.member_2 === personId && (t === 'Father' || t === 'Mother')) out.set(r.member_1, t)
    else if (r.member_1 === personId && (t === 'Son' || t === 'Daughter')) {
      const g = genders.get(r.member_2)
      if (g === 'male') out.set(r.member_2, 'Father')
      else if (g === 'female') out.set(r.member_2, 'Mother')
    }
  }
  return out
}

/**
 * After "a is the Brother/Sister of b" is added: when exactly one of them has parents on record and
 * the other has none, what to offer so the other gets the same parents. Undefined when there is
 * nothing sensible to offer (neither has parents, both do, or not a birth-sibling type).
 */
export function siblingParentOffer(
  typeName: string,
  a: number,
  b: number,
  rels: Relationship[],
  genders: Map<number, KnownGender>,
): SiblingParentOffer | undefined {
  if (typeName !== 'Brother' && typeName !== 'Sister') return undefined
  const pa = birthParentsOf(a, rels, genders)
  const pb = birthParentsOf(b, rels, genders)
  let childId: number
  let parents: Map<number, 'Father' | 'Mother'>
  if (pa.size > 0 && pb.size === 0) [childId, parents] = [b, pa]
  else if (pb.size > 0 && pa.size === 0) [childId, parents] = [a, pb]
  else return undefined
  return { childId, links: [...parents].map(([parentId, typeName]) => ({ parentId, typeName })) }
}
