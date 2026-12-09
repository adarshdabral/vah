export type ApiError = Error & { status?: number; details?: unknown }

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { ...(init?.headers || {}) } })
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const err: ApiError = new Error(data?.error?.message || data?.detail?.message || data?.message || `Request failed: ${res.status}`)
    err.status = res.status
    err.details = data?.error?.details ?? data?.detail
    throw err
  }
  return (data?.data ?? data) as T
}

export function fmtCurrency(n: unknown): string {
  const v = typeof n === 'number' ? n : Number(n)
  if (!Number.isFinite(v)) return 'N/A'
  return v.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
}

export function fmtNumber(n: unknown): string {
  const v = typeof n === 'number' ? n : Number(n)
  if (!Number.isFinite(v)) return 'N/A'
  return v.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

export function fmtPct(n: unknown): string {
  const v = typeof n === 'number' ? n : Number(n)
  if (!Number.isFinite(v)) return 'N/A'
  return `${v.toFixed(2)}%`
}
