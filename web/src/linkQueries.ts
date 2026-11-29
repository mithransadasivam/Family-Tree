import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ENDPOINTS, json } from './api'
import type { LinkedTreeDetail, Member, TreeLink } from './types'

/** Links of one family: approved ones, plus pending ones when you own it. */
export const useTreeLinks = (treeId: number) =>
  useQuery({ queryKey: ['tree-links', treeId], queryFn: () => api<TreeLink[]>(ENDPOINTS.treeLinks(treeId)) })

/** People of another family you belong to (same cache entry as the family's own page). */
export const useOtherFamilyMembers = (treeId: number | undefined) =>
  useQuery({
    queryKey: ['members', treeId],
    queryFn: () => api<Member[]>(ENDPOINTS.members(treeId!)),
    enabled: treeId !== undefined,
  })

export const useLinkedTree = (treeId: number) =>
  useQuery({
    queryKey: ['tree-linked', treeId],
    queryFn: () => api<LinkedTreeDetail>(ENDPOINTS.treeLinked(treeId)),
  })

export interface NewTreeLink {
  tree: number
  other_tree: number
  member: number
  other_member: number
  relationship_type: number
}

export function useTreeLinkActions(treeId: number) {
  const qc = useQueryClient()
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['tree-links'] }),
      qc.invalidateQueries({ queryKey: ['tree-linked'] }),
      qc.invalidateQueries({ queryKey: ['edit-history'] }),
    ])
  return {
    create: useMutation({
      mutationFn: (v: NewTreeLink) => api<TreeLink>(ENDPOINTS.treeLinksCreate, json('POST', v)),
      onSuccess: refresh,
    }),
    decide: useMutation({
      mutationFn: (v: { id: number; status: 'approved' | 'rejected' }) =>
        api<TreeLink>(ENDPOINTS.treeLink(v.id), json('PATCH', { status: v.status })),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: number) => api(ENDPOINTS.treeLink(id), { method: 'DELETE' }),
      onSuccess: refresh,
    }),
    treeId,
  }
}
