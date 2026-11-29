export const ENDPOINTS = {
  googleAuth: '/api/auth/google/',
  refresh: '/api/auth/refresh/',
  logout: '/api/auth/logout/',
  me: '/api/users/me/',
  avatar: '/api/users/me/avatar/',
  communities: '/api/communities/',
  communityFind: (q: string) => `/api/communities/find/?q=${encodeURIComponent(q)}`,
  community: (id: number) => `/api/communities/${id}/`,
  communityJoin: (id: number) => `/api/communities/${id}/join/`,
  communityLeave: (id: number) => `/api/communities/${id}/leave/`,
  communityRequests: (id: number) => `/api/communities/${id}/requests/`,
  communityRequest: (id: number) => `/api/community-requests/${id}/`,
  communityMembers: (id: number) => `/api/communities/${id}/members/`,
  communityMember: (id: number, userId: number) => `/api/communities/${id}/members/${userId}/`,
  communityTrees: (id: number) => `/api/communities/${id}/trees/`,
  communityTree: (id: number, treeId: number) => `/api/communities/${id}/trees/${treeId}/`,
  communityPeople: (id: number, query: string) => `/api/communities/${id}/people/?${query}`,
  staffTrees: (q: string, offset: number, limit: number) =>
    `/api/staff/trees/?q=${encodeURIComponent(q)}&offset=${offset}&limit=${limit}`,
  staffTree: (id: number) => `/api/staff/trees/${id}/`,
  staffMembersCreate: (treeId: number) => `/api/staff/trees/${treeId}/members/`,
  staffMember: (treeId: number, id: number) => `/api/staff/trees/${treeId}/members/${id}/`,
  staffRestores: (treeId: number) => `/api/staff/trees/${treeId}/restores/`,
  staffRestore: (treeId: number, stashId: number) => `/api/staff/trees/${treeId}/restores/${stashId}/`,
  staffRelationshipsCreate: (treeId: number) => `/api/staff/trees/${treeId}/relationships/`,
  staffRelationship: (treeId: number, id: number) => `/api/staff/trees/${treeId}/relationships/${id}/`,
  treeLinks: (treeId: number) => `/api/tree-links/?tree_id=${treeId}`,
  treeLinksCreate: '/api/tree-links/',
  treeLink: (id: number) => `/api/tree-links/${id}/`,
  treeLinked: (treeId: number) => `/api/tree-links/combined/?tree_id=${treeId}`,
  trees: '/api/family-trees/',
  tree: (id: number) => `/api/family-trees/${id}/`,
  leaveTree: (id: number) => `/api/family-trees/${id}/leave/`,
  generateCode: '/api/family-codes/generate/',
  joinRequests: (treeId: number) => `/api/join-requests/?tree_id=${treeId}`,
  joinRequestsCreate: '/api/join-requests/',
  joinRequest: (id: number) => `/api/join-requests/${id}/`,
  myJoinRequests: '/api/join-requests/mine/',
  editHistory: (treeId: number) => `/api/edit-history/?tree_id=${treeId}`,
  members: (treeId: number) => `/api/family-members/?tree_id=${treeId}`,
  membersCreate: '/api/family-members/',
  member: (id: number) => `/api/family-members/${id}/`,
  relationships: (treeId: number) => `/api/relationships/?tree_id=${treeId}`,
  relationshipsCreate: '/api/relationships/',
  relationship: (id: number) => `/api/relationships/${id}/`,
  relationshipTypes: '/api/relationship-types/',
} as const

// Empty string = same origin (e.g. behind a Vercel /api proxy).
export const BASE: string = import.meta.env.VITE_API_URL ?? ''

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// Auth lives in httpOnly cookies set by Django; page JavaScript never sees the tokens.
// VITE_DEV_TOKEN is an optional dev-only Bearer token.
const devToken: string | undefined = import.meta.env.VITE_DEV_TOKEN || undefined

async function send(path: string, init: RequestInit): Promise<Response> {
  return fetch(BASE + path, {
    ...init,
    credentials: 'include',
    headers: {
      // For FormData the browser must set the multipart Content-Type (with its boundary) itself.
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(devToken ? { Authorization: `Bearer ${devToken}` } : {}),
      ...init.headers,
    },
  })
}

let refreshing: Promise<boolean> | null = null
function refreshSession(): Promise<boolean> {
  refreshing ??= send(ENDPOINTS.refresh, { method: 'POST', body: '{}' })
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null
    })
  return refreshing
}

/** Django returns `{error: "..."}`, `{detail: "..."}` or DRF field errors `{field: ["..."]}`. */
function errorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if (typeof b.error === 'string') return b.error
    if (typeof b.detail === 'string') return b.detail
    const first = Object.entries(b)[0]
    if (first) return `${first[0]}: ${[first[1]].flat().join(' ')}`
  }
  return fallback
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await send(path, init)
  if (res.status === 401 && path !== ENDPOINTS.googleAuth && (await refreshSession())) {
    res = await send(path, init)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => undefined)
    throw new ApiError(res.status, errorMessage(body, `${res.status} ${res.statusText}`))
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

export const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
})
