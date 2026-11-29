import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useOtherFamilyMembers, useTreeLinkActions, useTreeLinks } from './linkQueries'
import { useMembers, useRelationshipTypes, useTrees } from './queries'
import { useTermPicker } from './TermPicker'
import { fullName } from './types'

/**
 * Manage page: join this family to another one you belong to, so both can be drawn as one family.
 * Nothing moves: each family keeps its own people, owner and members. The owner of the other family
 * has to approve (unless you own both), and either owner can unlink at any time.
 */
export default function LinkedFamilies({ treeId, isOwner }: { treeId: number; isOwner: boolean }) {
  const links = useTreeLinks(treeId)
  const { create, decide, remove } = useTreeLinkActions(treeId)
  const trees = useTrees()
  const mine = useMembers(treeId)
  const types = useRelationshipTypes()
  const [open, setOpen] = useState(false)
  const [otherTree, setOtherTree] = useState('')
  const [member, setMember] = useState('')
  const [otherMember, setOtherMember] = useState('')
  const { typeId, picker, reset } = useTermPicker(types.data)
  const theirs = useOtherFamilyMembers(otherTree ? Number(otherTree) : undefined)

  const others = (trees.data ?? []).filter((t) => t.id !== treeId)
  const byName = (a: { first_name: string; last_name: string }, b: typeof a) => fullName(a).localeCompare(fullName(b))
  const valid = otherTree && member && otherMember && typeId !== undefined
  const approved = (links.data ?? []).filter((l) => l.status === 'approved')
  const err = create.error ?? decide.error ?? remove.error

  const submit = () => {
    if (!valid) return
    create.mutate(
      {
        tree: treeId,
        other_tree: Number(otherTree),
        member: Number(member),
        other_member: Number(otherMember),
        relationship_type: typeId!,
      },
      {
        onSuccess: () => {
          setOpen(false)
          setOtherTree('')
          setMember('')
          setOtherMember('')
          reset()
        },
      },
    )
  }

  return (
    <section className="card rise" style={{ '--i': 2 } as React.CSSProperties}>
      <h3>Linked families</h3>
      <p className="muted small">
        Link this family to another one you belong to by saying how a person here is related to a person there. Both
        families stay separate; members of either can then open a combined view of the two, view only.
      </p>

      {links.isLoading && <p className="muted">Loading…</p>}
      {links.data?.length === 0 && <p className="muted">No linked families yet.</p>}
      <ul className="plain">
        {links.data?.map((l) => (
          <li key={l.id} className="request">
            <div>
              <strong>{l.member_a.name}</strong> <span className="muted">({l.tree_a.name})</span> is{' '}
              {l.relationship_type_name} of <strong>{l.member_b.name}</strong>{' '}
              <span className="muted">({l.tree_b.name})</span>
              <div className="muted small">
                {l.status === 'pending'
                  ? l.can_decide
                    ? `${l.requested_by} asks to link these families`
                    : 'Waiting for the other family’s owner to approve'
                  : 'Linked'}
              </div>
            </div>
            <div className="row">
              {l.can_decide && (
                <>
                  <button disabled={decide.isPending} onClick={() => decide.mutate({ id: l.id, status: 'approved' })}>
                    Approve
                  </button>
                  <button
                    className="danger"
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: l.id, status: 'rejected' })}
                  >
                    Decline
                  </button>
                </>
              )}
              {l.can_remove && !l.can_decide && (
                <button className="ghost" disabled={remove.isPending} onClick={() => remove.mutate(l.id)}>
                  {l.status === 'pending' ? 'Cancel' : 'Unlink'}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {approved.length > 0 && (
        <p>
          <Link to={`/trees/${treeId}/linked`}>Open the combined view</Link>
        </p>
      )}
      {err && (
        <p role="alert" className="error">
          {err.message}
        </p>
      )}

      {isOwner && !open && (
        <div className="row end">
          <button onClick={() => setOpen(true)} disabled={others.length === 0} title={others.length === 0 ? 'You do not belong to another family yet' : undefined}>
            Link another family
          </button>
        </div>
      )}
      {isOwner && open && (
        <fieldset className="rel-fieldset">
          <legend>Link another family</legend>
          <div className="stack">
            <label className="field">
              <span>Other family</span>
              <select
                value={otherTree}
                onChange={(e) => {
                  setOtherTree(e.target.value)
                  setOtherMember('')
                }}
                aria-label="Other family"
              >
                <option value="">Choose a family…</option>
                {others.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.tree_name}
                  </option>
                ))}
              </select>
            </label>
            <div className="sentence">
              <select value={member} onChange={(e) => setMember(e.target.value)} aria-label="Person in this family">
                <option value="">Person in this family…</option>
                {[...(mine.data ?? [])].sort(byName).map((m) => (
                  <option key={m.id} value={m.id}>
                    {fullName(m)}
                  </option>
                ))}
              </select>
              <span className="connector">is the</span>
              {picker}
              <span className="connector">of</span>
              <select
                value={otherMember}
                onChange={(e) => setOtherMember(e.target.value)}
                disabled={!otherTree}
                aria-label="Person in the other family"
              >
                <option value="">Person in the other family…</option>
                {[...(theirs.data ?? [])].sort(byName).map((m) => (
                  <option key={m.id} value={m.id}>
                    {fullName(m)}
                  </option>
                ))}
              </select>
            </div>
            <p className="muted small">
              If you do not own the other family, its owner is emailed and has to approve before anything is linked.
            </p>
            <div className="row end">
              <button type="button" className="ghost" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" disabled={!valid || create.isPending} onClick={submit}>
                {create.isPending ? 'Linking…' : 'Link families'}
              </button>
            </div>
          </div>
        </fieldset>
      )}
    </section>
  )
}
