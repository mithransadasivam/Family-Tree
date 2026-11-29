import { useState } from 'react'
import Avatar, { lifespan } from './Avatar'
import { classify, derivedInLaws, GROUP_ORDER, hasDescendants, inferGenders, siblingParentOffer, type Group, type SiblingParentOffer } from './graph'
import { Close, Edit, Mars, Trash, Venus } from './Icons'
import {
  useAddRelationship,
  useDeleteMember,
  useDeleteRelationship,
  useRelationshipTypes,
  useUpdateRelationship,
  type MemberSnapshot,
} from './queries'
import { useTermPicker } from './TermPicker'
import { fullName, type Member, type Relationship, type RelationshipType } from './types'

interface Props {
  treeId: number
  member: Member
  members: Member[]
  relationships: Relationship[]
  /** Only the tree owner may delete people and relationships; everyone else gets no delete actions. */
  canDelete: boolean
  /** Look but don't touch (the superuser's staff view): no Edit, no relationship editing, no Connect. */
  readOnly?: boolean
  onEdit: () => void
  /** Called after the person was deleted, with what is needed to bring them back. */
  onDeleted: (snapshot: MemberSnapshot) => void
  /** Called after a relationship was removed, with a short description for the undo bar. */
  onRelationshipRemoved: (rel: Relationship, description: string) => void
  onSelect: (id: number) => void
  onClose: () => void
}

/** Edit one existing relationship in place: who the other person is, and what they are. */
function RelEditor({
  treeId,
  rel,
  member,
  candidates,
  types,
  onDone,
}: {
  treeId: number
  rel: Relationship
  member: Member
  candidates: Member[]
  types: RelationshipType[] | undefined
  onDone: () => void
}) {
  const update = useUpdateRelationship(treeId)
  const selfIsFirst = rel.member_1 === member.id
  const [otherId, setOtherId] = useState(String(selfIsFirst ? rel.member_2 : rel.member_1))
  const { typeId, picker } = useTermPicker(types, rel.relationship_type_name)

  const save = () => {
    if (typeId === undefined || !otherId) return
    // Keep the stored direction: the type says what member_1 IS to member_2.
    const other = Number(otherId)
    update.mutate(
      {
        id: rel.id,
        member_1: selfIsFirst ? member.id : other,
        member_2: selfIsFirst ? other : member.id,
        relationship_type: typeId,
      },
      { onSuccess: onDone },
    )
  }

  const otherSelect = (
    <select value={otherId} onChange={(e) => setOtherId(e.target.value)} aria-label="Related person">
      {candidates.map((m) => (
        <option key={m.id} value={m.id}>
          {fullName(m)}
        </option>
      ))}
    </select>
  )

  return (
    <div className="sentence editing">
      {selfIsFirst ? (
        <span className="connector">
          <b>{fullName(member)}</b> is the
        </span>
      ) : (
        <>
          {otherSelect}
          <span className="connector">is the</span>
        </>
      )}
      {picker}
      {selfIsFirst ? (
        <>
          <span className="connector">of</span>
          {otherSelect}
        </>
      ) : (
        <span className="connector">
          of <b>{fullName(member)}</b>
        </span>
      )}
      {update.error && (
        <p role="alert" className="error">
          {update.error.message}
        </p>
      )}
      <div className="row end" style={{ marginTop: 0 }}>
        <button type="button" className="ghost" onClick={onDone}>
          Cancel
        </button>
        <button disabled={typeId === undefined || update.isPending} onClick={save}>
          {update.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}

export default function DetailPanel({
  treeId,
  member,
  members,
  relationships,
  canDelete,
  readOnly = false,
  onEdit,
  onDeleted,
  onRelationshipRemoved,
  onSelect,
  onClose,
}: Props) {
  const del = useDeleteMember(treeId)
  const addRel = useAddRelationship(treeId)
  const delRel = useDeleteRelationship(treeId)
  const types = useRelationshipTypes()
  const [otherId, setOtherId] = useState('')
  const [editingRel, setEditingRel] = useState<number | null>(null)
  // Set after a Brother/Sister link when the sibling already has parents: one prompt, never silent.
  const [offer, setOffer] = useState<SiblingParentOffer | null>(null)
  const [offerError, setOfferError] = useState('')
  const { typeId, picker, reset } = useTermPicker(types.data)

  // A parent (or grandparent) is a root of the family: they cannot be deleted while anyone is linked below them.
  const isRoot = hasDescendants(member.id, relationships)

  const byId = new Map(members.map((m) => [m.id, m]))
  // Two people can have only one relationship between them, so people already connected to
  // this person are not offered again (edit or remove the existing link instead).
  const relatedIds = new Set(
    relationships
      .filter((r) => r.member_1 === member.id || r.member_2 === member.id)
      .map((r) => (r.member_1 === member.id ? r.member_2 : r.member_1)),
  )
  const candidates = members.filter((m) => m.id !== member.id && !relatedIds.has(m.id))

  const genders = inferGenders(relationships, members)
  const grouped = new Map<Group, { rel: Relationship; other: number; label: string }[]>()
  for (const rel of relationships) {
    if (rel.member_1 !== member.id && rel.member_2 !== member.id) continue
    const { group, other, label } = classify(rel, member.id, genders)
    grouped.set(group, [...(grouped.get(group) ?? []), { rel, other, label }])
  }

  const derived = derivedInLaws(member.id, relationships, genders)
  const hasInLaws = grouped.has('In-laws') || derived.length > 0

  // The relationship type says what member_1 IS to member_2, so "[other] is the [type] of
  // [this member]" is stored as member_1 = other, member_2 = this member.
  const submit = () => {
    if (!otherId || typeId === undefined) return
    const typeName = types.data?.find((t) => t.id === typeId)?.type_name ?? ''
    const other = Number(otherId)
    addRel.mutate(
      { member_1: other, member_2: member.id, relationship_type: typeId },
      {
        onSuccess: () => {
          setOtherId('')
          reset()
          setOfferError('')
          setOffer(siblingParentOffer(typeName, other, member.id, relationships, genders) ?? null)
        },
      },
    )
  }

  const addOfferedParents = async () => {
    if (!offer) return
    try {
      for (const link of offer.links) {
        const t = types.data?.find((x) => x.type_name === link.typeName)
        if (!t) throw new Error(`The "${link.typeName}" relationship type isn't available`)
        await addRel.mutateAsync({ member_1: link.parentId, member_2: offer.childId, relationship_type: t.id })
      }
      setOffer(null)
    } catch (e) {
      setOfferError(e instanceof Error ? e.message : 'Could not add the parents')
    }
  }

  const facts = [
    (member.birth_date || member.birth_year) &&
      `Born ${member.birth_date ?? member.birth_year}${member.birth_place ? ` · ${member.birth_place}` : ''}`,
    member.phone && `Phone ${member.phone} · ${member.phone_public ? 'public' : 'private'}`,
    member.email && `Email ${member.email} · ${member.email_public ? 'public' : 'private'}`,
    member.address && `Address ${member.address} · ${member.address_public ? 'public' : 'private'}`,
    member.death_date && `Died ${member.death_date}${member.death_place ? ` · ${member.death_place}` : ''}`,
  ].filter(Boolean)

  return (
    <aside className="panel" aria-label={`Details for ${fullName(member)}`}>
      <button className="ghost icon-btn panel-close" onClick={onClose} aria-label="Close details">
        <Close size={16} />
      </button>

      <div className="person-head">
        <div className="avatar-halo">
          <Avatar member={member} size={84} />
        </div>
        <h2 className="person-name">
          {(() => {
            // Keep the icon glued to the last word so it can never drift away from the name.
            const name = fullName(member)
            const cut = name.lastIndexOf(' ')
            const head = cut > 0 ? name.slice(0, cut + 1) : ''
            const tail = cut > 0 ? name.slice(cut + 1) : name
            const g = genders.get(member.id)
            return (
              <>
                {head}
                <span className="nowrap">
                  {tail}
                  {g && (
                    <span
                      className={`gender-icon ${g}`}
                      role="img"
                      aria-label={g === 'male' ? 'Male' : 'Female'}
                      title={g === 'male' ? 'Male' : 'Female'}
                    >
                      {g === 'male' ? <Mars size={22} /> : <Venus size={22} />}
                    </span>
                  )}
                </span>
              </>
            )
          })()}
        </h2>
        {lifespan(member) && <span className="eyebrow">{lifespan(member)}</span>}
        <div className="facts">
          {facts.length === 0 && <span>No dates recorded yet</span>}
          {facts.map((f) => (
            <span key={String(f)}>{f}</span>
          ))}
        </div>
      </div>

      <div className="actions">
        {!readOnly && (
          <button className="ghost" onClick={onEdit}>
            <Edit size={15} /> Edit
          </button>
        )}
        {canDelete && (
          <button
            className="danger"
            disabled={del.isPending || isRoot}
            title={isRoot ? `${member.first_name} has children in the family, so they can't be deleted` : undefined}
            onClick={() => {
              // Remember the person and everything linking them to others, so Undo can restore it.
              const snapshot: MemberSnapshot = {
                member,
                relationships: relationships.filter((r) => r.member_1 === member.id || r.member_2 === member.id),
              }
              // mutateAsync, not mutate(..., {onSuccess}): this panel unmounts the moment the person
              // leaves the list, and callbacks passed to mutate() are dropped once that happens.
              // Failures show through `del.error`.
              // A staff delete also answers with the id of the server-side stash that can restore the
              // person exactly; keep it with the snapshot so Undo can use it.
              del.mutateAsync(member.id).then(
                (res) => onDeleted({ ...snapshot, restoreId: res?.restore_id }),
                () => undefined,
              )
            }}
          >
            <Trash size={15} /> Delete
          </button>
        )}
      </div>
      {canDelete && isRoot && (
        <p className="muted small" style={{ textAlign: 'center', marginTop: 10 }}>
          {member.first_name} has children in the family, so they can&apos;t be deleted. Remove their children first.
        </p>
      )}
      {canDelete && del.error && (
        <p role="alert" className="error" style={{ marginTop: 10, textAlign: 'center' }}>
          {del.error.message}
        </p>
      )}

      {!readOnly && grouped.size > 0 && !genders.has(member.id) && member.gender !== 'other' && (
        <p className="muted small" style={{ textAlign: 'center', marginTop: 10 }}>
          Gender not set. Choose it in Edit so relationships with {member.first_name} read correctly (Son/Daughter,
          Father/Mother...).
        </p>
      )}

      {grouped.size === 0 && derived.length === 0 && (
        <>
          <h4>Family</h4>
          <p className="muted">
            {readOnly ? 'No relationships recorded.' : `No relationships yet. Connect ${member.first_name} below.`}
          </p>
        </>
      )}
      {GROUP_ORDER.filter((g) => grouped.has(g) || (g === 'In-laws' && hasInLaws)).map((g) => (
        <section key={g}>
          <h4>{g}</h4>
          <ul className="people">
            {(grouped.get(g) ?? []).map(({ rel, other, label }) => {
              const o = byId.get(other)
              if (editingRel === rel.id) {
                return (
                  <li key={rel.id} className="editing-row">
                    <RelEditor
                      treeId={treeId}
                      rel={rel}
                      member={member}
                      candidates={members.filter(
                        (m) => m.id !== member.id && (!relatedIds.has(m.id) || m.id === other),
                      )}
                      types={types.data}
                      onDone={() => setEditingRel(null)}
                    />
                  </li>
                )
              }
              return (
                <li key={rel.id}>
                  {o ? <Avatar member={o} size={36} /> : <span className="avatar" style={{ width: 36, height: 36 }} />}
                  <div className="who">
                    <button className="link" onClick={() => onSelect(other)}>
                      {o ? fullName(o) : `#${other}`}
                    </button>
                    <span>{label}</span>
                  </div>
                  {!readOnly && (
                    <button
                      className="ghost icon-btn mini x"
                      aria-label={`Edit relationship with ${o ? fullName(o) : other}`}
                      onClick={() => setEditingRel(rel.id)}
                    >
                      <Edit size={14} />
                    </button>
                  )}
                  {canDelete && (
                    <button
                      className="ghost icon-btn mini x"
                      aria-label={`Remove relationship with ${o ? fullName(o) : other}`}
                      disabled={delRel.isPending}
                      onClick={() =>
                        delRel.mutateAsync(rel.id).then(
                          () => onRelationshipRemoved(rel, `Removed ${label.toLowerCase()} link with ${o ? fullName(o) : 'someone'}`),
                          () => undefined,
                        )
                      }
                    >
                      <Close size={14} />
                    </button>
                  )}
                </li>
              )
            })}
            {g === 'In-laws' &&
              derived.map(({ other, label }) => {
                const o = byId.get(other)
                return (
                  <li key={`derived-${other}`}>
                    {o ? <Avatar member={o} size={36} /> : <span className="avatar" style={{ width: 36, height: 36 }} />}
                    <div className="who">
                      <button className="link" onClick={() => onSelect(other)}>
                        {o ? fullName(o) : `#${other}`}
                      </button>
                      <span>{label}</span>
                    </div>
                  </li>
                )
              })}
          </ul>
        </section>
      ))}

      {!readOnly && (
      <>
      <h4>Connect someone</h4>
      {candidates.length === 0 ? (
        <p className="muted">
          {members.length <= 1
            ? 'Add another person first, then connect them here.'
            : `${member.first_name} is already connected to everyone else. Edit a link above to change how.`}
        </p>
      ) : (
        <div className="sentence">
          <select value={otherId} onChange={(e) => setOtherId(e.target.value)} aria-label="Related member">
            <option value="">Choose a person…</option>
            {candidates.map((m) => (
              <option key={m.id} value={m.id}>
                {fullName(m)}
              </option>
            ))}
          </select>
          <span className="connector">is the</span>
          {picker}
          <span className="connector">
            of <b>{fullName(member)}</b>
          </span>
          <button disabled={!otherId || typeId === undefined || addRel.isPending} onClick={submit}>
            {addRel.isPending ? 'Connecting…' : 'Connect'}
          </button>
          {relatedIds.size > 0 && (
            <p className="muted small">Only people not yet connected to {member.first_name} are listed.</p>
          )}
        </div>
      )}
      {offer && (
        <div role="group" aria-label="Link to the same parents" className="sentence" style={{ marginTop: 8 }}>
          <span>
            Also add {offer.links.map((l) => `${fullName(byId.get(l.parentId)!)} (${l.typeName})`).join(' and ')} as the
            parents of <b>{fullName(byId.get(offer.childId)!)}</b>?
          </span>
          <button disabled={addRel.isPending} onClick={addOfferedParents}>
            Add parents
          </button>
          <button className="secondary" onClick={() => setOffer(null)}>
            No thanks
          </button>
          {offerError && (
            <p role="alert" className="error">
              {offerError}
            </p>
          )}
        </div>
      )}
      {types.error && (
        <p role="alert" className="error" style={{ marginTop: 8 }}>
          Could not load relationship types: {types.error.message}
        </p>
      )}
      {addRel.error && (
        <p role="alert" className="error" style={{ marginTop: 8 }}>
          {addRel.error.message}
        </p>
      )}
      </>
      )}
      {delRel.error && (
        <p role="alert" className="error" style={{ marginTop: 8 }}>
          {delRel.error.message}
        </p>
      )}
    </aside>
  )
}
