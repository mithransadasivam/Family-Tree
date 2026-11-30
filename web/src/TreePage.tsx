import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import DetailPanel from './DetailPanel'
import { Back, Gear, Plus, Poster, Search, Users } from './Icons'
import { useTreeLinks } from './linkQueries'
import MemberForm from './MemberForm'
import PosterDialog from './PosterDialog'
import { isTreeOwner } from './permissions'
import { useMe, useMembers, useRelationships, useRestore, useTrees, type MemberSnapshot } from './queries'
import Rings from './Rings'
import TreeConflictNotice from './TreeConflictNotice'
import TreeView from './TreeView'
import UndoBar, { type Undoable } from './UndoBar'
import { useTreeLayout } from './treeLayout'
import { fullName, type Member, type Relationship } from './types'

export default function TreePage() {
  const treeId = Number(useParams().treeId)
  const trees = useTrees()
  const me = useMe()
  const tree = trees.data?.find((t) => t.id === treeId)
  // Every member can add and edit; only the tree owner can delete people and relationships.
  const canDelete = isTreeOwner(tree, me.data)
  const members = useMembers(treeId)
  const rels = useRelationships(treeId)
  const links = useTreeLinks(treeId)
  // An optional extra: if the request fails the tree page must still work.
  const hasLinks = Array.isArray(links.data) && links.data.some((l) => l.status === 'approved')

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [focus, setFocus] = useState<{ id: number; n: number } | null>(null)
  const [editing, setEditing] = useState<Member | 'new' | null>(null)
  const [query, setQuery] = useState('')
  const [posterOpen, setPosterOpen] = useState(false)
  const [undo, setUndo] = useState<Undoable | null>(null)
  const restore = useRestore(treeId)

  const { memberList, byId, forest, generations, genders, conflicts } = useTreeLayout(members.data, rels.data)

  const selected = selectedId !== null ? byId.get(selectedId) : undefined
  const matches = query.trim()
    ? memberList.filter((m) => fullName(m).toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8)
    : []

  const goTo = (id: number) => {
    setSelectedId(id)
    setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))
  }

  // Undo only exists for deletes, and only the owner can delete. Even if a delete somehow
  // completed for someone else, never put a restore button in front of a non-owner.
  const offerUndo = (message: string, run: () => Promise<void>) => {
    if (!canDelete) return
    setUndo((u) => ({ key: (u?.key ?? 0) + 1, message, run }))
  }

  const onDeleted = (snapshot: MemberSnapshot) => {
    setSelectedId(null)
    offerUndo(`Deleted ${fullName(snapshot.member)}`, async () => {
      const back = await restore.member(snapshot)
      goTo(back.id)
    })
  }
  const onRelationshipRemoved = (rel: Relationship, description: string) =>
    offerUndo(description, () => restore.relationship(rel))

  const loading = members.isLoading || rels.isLoading
  const error = members.error ?? rels.error

  return (
    <div className="tree-page">
      <div className="tree-head">
        <div className="tree-title rise">
          <Link to="/" className="back">
            <Back size={15} /> All trees
          </Link>
          <h1>{tree?.tree_name ?? 'Family tree'}</h1>
          <div className="stats">
            <span className="chip">
              <b>{memberList.length}</b> {memberList.length === 1 ? 'person' : 'people'}
            </span>
            {generations > 0 && (
              <span className="chip">
                <b>{generations}</b> {generations === 1 ? 'generation' : 'generations'}
              </span>
            )}
          </div>
        </div>

        <div className="tree-tools rise" style={{ '--i': 1 } as React.CSSProperties}>
          <div className="search">
            <Search size={16} />
            <input
              type="search"
              placeholder="Find a person…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search members"
            />
            {query.trim() && (
              <ul className="search-results">
                {matches.map((m) => (
                  <li key={m.id}>
                    <button
                      onClick={() => {
                        goTo(m.id)
                        setQuery('')
                      }}
                    >
                      {fullName(m)}
                    </button>
                  </li>
                ))}
                {matches.length === 0 && <li className="none">No one by that name</li>}
              </ul>
            )}
          </div>
          <button className="ghost" onClick={() => setPosterOpen(true)} disabled={forest.length === 0}>
            <Poster size={16} /> <span className="label">Poster</span>
          </button>
          {hasLinks && (
            <Link to={`/trees/${treeId}/linked`} className="btn-link">
              <Users size={16} /> <span className="label">Linked families</span>
            </Link>
          )}
          <Link to={`/trees/${treeId}/manage`} className="btn-link">
            <Gear size={16} /> <span className="label">Manage</span>
          </Link>
          <button onClick={() => setEditing('new')}>
            <Plus size={16} /> Add person
          </button>
        </div>
      </div>

      <div className="workspace">
        <Rings className="workspace-rings" seed={treeId * 7 + 3} count={22} />

        {loading && (
          <div className="empty" role="status">
            <div className="skeleton" style={{ width: 216, height: 80, borderRadius: 22 }} />
            <div className="row">
              <div className="skeleton" style={{ width: 216, height: 80, borderRadius: 22 }} />
              <div className="skeleton" style={{ width: 216, height: 80, borderRadius: 22 }} />
            </div>
          </div>
        )}

        {error && (
          <div className="empty">
            <p role="alert" className="error">
              Failed to load: {error.message}
            </p>
            <button
              onClick={() => {
                void members.refetch()
                void rels.refetch()
              }}
            >
              Retry
            </button>
          </div>
        )}

        {!loading && !error && <TreeConflictNotice conflicts={conflicts} />}
        {!loading && !error && forest.length > 0 && (
          <TreeView forest={forest} genders={genders} selectedId={selectedId} onSelect={setSelectedId} focus={focus} />
        )}

        {!loading && !error && forest.length === 0 && (
          <div className="empty">
            <Rings className="art" seed={5} count={9} />
            <h2>Every tree starts with one person</h2>
            <p className="muted">Add the first member, then connect everyone else around them.</p>
            <button onClick={() => setEditing('new')}>
              <Plus size={16} /> Add the first person
            </button>
          </div>
        )}

        {selected && (
          <DetailPanel
            key={selected.id}
            treeId={treeId}
            member={selected}
            members={memberList}
            relationships={rels.data ?? []}
            canDelete={canDelete}
            onEdit={() => setEditing(selected)}
            onDeleted={onDeleted}
            onRelationshipRemoved={onRelationshipRemoved}
            onSelect={goTo}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>

      {undo && <UndoBar undo={undo} onDone={() => setUndo(null)} />}

      {posterOpen && (
        <PosterDialog
          forest={forest}
          genders={genders}
          members={memberList}
          treeName={tree?.tree_name ?? 'Family tree'}
          people={memberList.length}
          generations={generations}
          onClose={() => setPosterOpen(false)}
        />
      )}

      {editing && (
        <MemberForm
          treeId={treeId}
          members={memberList}
          member={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(m) => {
            setEditing(null)
            goTo(m.id)
          }}
        />
      )}
    </div>
  )
}
