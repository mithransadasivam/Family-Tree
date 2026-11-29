import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useCommunityTree } from './communityQueries'
import DetailPanel from './DetailPanel'
import { Back, Search } from './Icons'
import Rings from './Rings'
import TreeConflictNotice from './TreeConflictNotice'
import TreeView from './TreeView'
import { useTreeLayout } from './treeLayout'
import { fullName } from './types'

const nothing = () => undefined

/**
 * A family shared with a community, drawn exactly as its own members see it but strictly view only:
 * no add, edit, connect or delete. The server hides private phone numbers, emails and addresses, and
 * refuses any write from someone who is not in the family, so these controls are only a convenience.
 */
export default function CommunityTreePage() {
  const params = useParams()
  const communityId = Number(params.communityId)
  const treeId = Number(params.treeId)
  const detail = useCommunityTree(communityId, treeId)
  const { memberList, byId, forest, generations, genders, conflicts } = useTreeLayout(
    detail.data?.members,
    detail.data?.relationships,
  )
  // Arriving from a search result (?person=ID): open that person so their parents and relatives show.
  const start = Number(useSearchParams()[0].get('person')) || null
  const [selectedId, setSelectedId] = useState<number | null>(start)
  const [focus, setFocus] = useState<{ id: number; n: number } | null>(start ? { id: start, n: 1 } : null)
  const [query, setQuery] = useState('')

  const tree = detail.data?.tree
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
          <Link to={`/communities/${communityId}`} className="back">
            <Back size={15} /> Back to community
          </Link>
          <h1>{tree?.tree_name ?? 'Family tree'}</h1>
          {tree && (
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

        {tree && (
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

      {tree && (
        <p className="staff-banner" role="note">
          Shared with this community · view only. Private phone numbers, emails and addresses are hidden, and birth dates show only the year.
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
              Could not open this family: {detail.error.message}
            </p>
            <Link to={`/communities/${communityId}`}>Back to the community</Link>
          </div>
        )}

        {tree && <TreeConflictNotice conflicts={conflicts} />}
        {tree && forest.length > 0 && (
          <TreeView forest={forest} genders={genders} selectedId={selectedId} onSelect={setSelectedId} focus={focus} />
        )}

        {tree && forest.length === 0 && (
          <div className="empty">
            <h2>No one in this family yet</h2>
          </div>
        )}

        {selected && tree && (
          <DetailPanel
            key={selected.id}
            treeId={tree.id}
            member={selected}
            members={memberList}
            relationships={detail.data?.relationships ?? []}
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
