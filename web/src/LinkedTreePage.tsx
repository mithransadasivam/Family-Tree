import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import DetailPanel from './DetailPanel'
import { Back, Search } from './Icons'
import { useLinkedTree } from './linkQueries'
import Rings from './Rings'
import TreeConflictNotice from './TreeConflictNotice'
import TreeView from './TreeView'
import { useTreeLayout } from './treeLayout'
import { fullName } from './types'

const nothing = () => undefined

/**
 * A family together with the families linked to it, drawn as one. Strictly view only: to change a
 * person, open their own family. The links between families are shown like any other relationship
 * (a parent or spouse link joins the two drawings; a sibling or cousin link is listed on the person).
 */
export default function LinkedTreePage() {
  const treeId = Number(useParams().treeId)
  const detail = useLinkedTree(treeId)
  const { memberList, byId, forest, generations, genders, conflicts } = useTreeLayout(
    detail.data?.members,
    detail.data?.relationships,
  )
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [focus, setFocus] = useState<{ id: number; n: number } | null>(null)
  const [query, setQuery] = useState('')

  const data = detail.data
  const names = (data?.trees ?? []).map((t) => t.tree_name).join(' + ')
  const selected = selectedId !== null ? byId.get(selectedId) : undefined
  const matches = query.trim()
    ? memberList.filter((m) => fullName(m).toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8)
    : []
  const goTo = (id: number) => {
    setSelectedId(id)
    setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))
  }

  return (
    <div className="tree-page">
      <div className="tree-head">
        <div className="tree-title rise">
          <Link to={`/trees/${treeId}`} className="back">
            <Back size={15} /> Back to {data?.tree.tree_name ?? 'the family'}
          </Link>
          <h1>{names || 'Linked families'}</h1>
          {data && (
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
          )}
        </div>
        {data && (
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
          </div>
        )}
      </div>

      {data && (
        <p className="staff-banner" role="note">
          {data.trees.length > 1
            ? 'Combined view of linked families · view only. Private details of other families stay hidden.'
            : 'This family is not linked to another one yet. Link one from Manage.'}
        </p>
      )}

      <div className="workspace">
        <Rings className="workspace-rings" seed={treeId * 7 + 3} count={22} />

        {detail.isLoading && (
          <div className="empty" role="status">
            <div className="skeleton" style={{ width: 216, height: 80, borderRadius: 22 }} />
          </div>
        )}
        {detail.error && (
          <div className="empty">
            <p role="alert" className="error">
              Could not open the combined view: {detail.error.message}
            </p>
            <Link to={`/trees/${treeId}`}>Back to the family</Link>
          </div>
        )}

        {data && <TreeConflictNotice conflicts={conflicts} />}
        {data && forest.length > 0 && (
          <TreeView forest={forest} genders={genders} selectedId={selectedId} onSelect={setSelectedId} focus={focus} />
        )}
        {data && forest.length === 0 && (
          <div className="empty">
            <h2>No one here yet</h2>
          </div>
        )}

        {selected && data && (
          <DetailPanel
            key={selected.id}
            treeId={selected.tree}
            member={selected}
            members={memberList}
            relationships={data.relationships}
            canDelete={false}
            readOnly
            onEdit={nothing}
            onDeleted={nothing}
            onRelationshipRemoved={nothing}
            onSelect={goTo}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  )
}
