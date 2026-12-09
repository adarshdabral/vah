import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Database, FileSpreadsheet, Loader2, RefreshCw, UploadCloud } from 'lucide-react'
import { api, fmtNumber } from '../lib/api'

type Preview = {
  originalFilename: string
  fileType: string
  rows: number
  columns: Array<{ source: string; canonical: string | null; dtype: string; missing: number; samples: any[] }>
  previewRows: Array<Record<string, any>>
  inferredMapping: Record<string, string>
  mapping: Record<string, string>
  quality: { issues?: Array<any>; duplicateRows?: number; missing?: Record<string, number> }
  profile: { rows: number; columns: number; dateRange?: { min: string; max: string }; revenueTotal?: number }
  canActivate: boolean
}

const CANONICAL_FIELDS = [
  ['order_id', 'Order ID'], ['order_date', 'Order Date'], ['customer_id', 'Customer ID'], ['customer_name', 'Customer Name'],
  ['product_id', 'Product ID'], ['product_name', 'Product Name'], ['category', 'Category'], ['quantity', 'Quantity'],
  ['unit_price', 'Unit Price'], ['revenue', 'Revenue'], ['discount', 'Discount'], ['region', 'Region'],
  ['channel', 'Channel'], ['status', 'Status'], ['cost', 'Cost'], ['profit', 'Profit'],
] as const

export default function Workspace() {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<'preview' | 'upload' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<any>(null)
  const [active, setActive] = useState<any>(null)
  const [drag, setDrag] = useState(false)

  const refreshActive = async () => {
    try { const d = await api<any>('/api/datasets/active'); setActive(d.dataset || null) } catch { setActive(null) }
  }
  useEffect(() => { void refreshActive() }, [])

  const columns = useMemo(() => preview?.columns?.map(c => c.source) ?? [], [preview])

  const runPreview = async (f: File, nextMapping = mapping) => {
    setBusy('preview'); setError(null); setResult(null)
    try {
      const fd = new FormData(); fd.append('file', f)
      if (Object.keys(nextMapping).length) fd.append('mapping', JSON.stringify(nextMapping))
      const d = await api<Preview>('/api/datasets/preview', { method: 'POST', body: fd })
      setPreview(d)
      setMapping(d.mapping || d.inferredMapping || {})
    } catch (e: any) {
      setPreview(null)
      setError(e.message || String(e))
    } finally { setBusy(null) }
  }

  const onFile = async (f: File | null) => {
    setFile(f); setPreview(null); setResult(null); setError(null); setMapping({})
    if (f) await runPreview(f, {})
  }

  const upload = async () => {
    if (!file) return
    setBusy('upload'); setError(null)
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('activate', 'true')
      fd.append('mapping', JSON.stringify(mapping))
      const d = await api<any>('/api/datasets/upload', { method: 'POST', body: fd })
      setResult(d)
      await refreshActive()
    } catch (e: any) { setError(e.message || String(e)) }
    finally { setBusy(null) }
  }

  const mappingComplete = !!mapping.revenue || (!!mapping.quantity && !!mapping.unit_price)

  return (
    <div className="p-5 md:p-8 space-y-6">
      <div className="cp-hero rounded-[20px] border border-[color:var(--border)] p-6 md:p-8">
        <div className="relative z-10 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <div className="cp-eyebrow">Data Workspace</div>
            <h1 className="mt-4 text-3xl md:text-5xl font-semibold tracking-tight text-[color:var(--text)]">
              Bring your commerce data to <span className="cp-editorial text-[#5f74b8]">life.</span>
            </h1>
            <p className="mt-3 text-sm md:text-base cp-muted max-w-xl leading-relaxed">Upload a CSV or Excel file, confirm column mapping, and activate a single trusted dataset for dashboards and AI analysis.</p>
          </div>
          <button className="cp-btn-secondary self-start md:self-auto bg-white/80" onClick={() => void refreshActive()}><RefreshCw className="w-4 h-4" />Refresh status</button>
        </div>
      </div>

      <div className="grid xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-6">
          <section className="cp-card p-6">
            <div
              className={`rounded-2xl border-2 border-dashed p-8 text-center transition ${drag ? 'border-lilac bg-[color:var(--hover)]/50' : 'border-[color:var(--border)] bg-white/50'}`}
              onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) void onFile(f) }}
            >
              <div className="mx-auto h-14 w-14 rounded-2xl bg-[color:var(--accent-icy)] grid place-items-center text-[#5f74b8]"><UploadCloud className="w-7 h-7" /></div>
              <h2 className="mt-4 text-lg font-semibold">Drag and drop your dataset</h2>
              <p className="mt-1 text-sm cp-muted">CSV, XLSX, or XLS. New uploads replace the previous active dataset after successful activation.</p>
              <div className="mt-5 flex flex-col sm:flex-row items-center justify-center gap-3">
                <label className="cp-btn-primary cursor-pointer">
                  <FileSpreadsheet className="w-4 h-4" />Choose file
                  <input className="hidden" type="file" accept=".csv,.xlsx,.xls" onChange={e => void onFile(e.target.files?.[0] || null)} />
                </label>
                {file && <span className="text-sm cp-muted truncate max-w-full">{file.name}</span>}
              </div>
              {busy === 'preview' && <div className="mt-4 text-sm text-[#5f74b8] inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Validating and profiling dataset...</div>}
              {error && <div className="mt-4 text-sm text-rose-600 inline-flex items-center gap-2"><AlertTriangle className="w-4 h-4" />{error}</div>}
            </div>

            {preview && (
              <div className="mt-6 space-y-6">
                <div className="grid sm:grid-cols-4 gap-3">
                  <Stat label="Rows" value={fmtNumber(preview.profile?.rows ?? preview.rows)} />
                  <Stat label="Columns" value={fmtNumber(preview.profile?.columns ?? preview.columns?.length)} />
                  <Stat label="Duplicate rows" value={fmtNumber(preview.quality?.duplicateRows ?? 0)} />
                  <Stat label="Date range" value={preview.profile?.dateRange ? `${preview.profile.dateRange.min} Ã¢â€ â€™ ${preview.profile.dateRange.max}` : 'Not detected'} />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="font-semibold">Column mapping</h3>
                      <p className="text-sm cp-muted">We inferred likely mappings. Adjust anything before activation.</p>
                    </div>
                    <button className="cp-btn-secondary" onClick={() => file && void runPreview(file, mapping)} disabled={!file || busy !== null}><RefreshCw className="w-4 h-4" />Revalidate</button>
                  </div>
                  <div className="mt-4 grid sm:grid-cols-2 gap-3">
                    {CANONICAL_FIELDS.map(([key, label]) => (
                      <label key={key} className="block">
                        <div className="cp-label mb-1.5">{label}{['order_date', 'revenue'].includes(key) ? <span className="text-[#5f74b8]"> *</span> : ''}</div>
                        <select className="cp-input" value={mapping[key] || ''} onChange={e => setMapping(m => ({ ...m, [key]: e.target.value }))}>
                          <option value="">Not mapped</option>
                          {columns.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                  {!mappingComplete && <p className="mt-3 text-sm text-amber-600">Map <span className="font-medium">Revenue</span>, or map <span className="font-medium">Quantity</span> and <span className="font-medium">Unit Price</span>.</p>}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button className="cp-btn-primary" onClick={() => void upload()} disabled={!file || busy !== null || !mappingComplete}>
                    {busy === 'upload' ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    {busy === 'upload' ? 'Activating dataset...' : 'Upload & Activate Dataset'}
                  </button>
                  {preview.quality?.issues?.length ? <span className="text-sm text-amber-600">{preview.quality.issues.length} quality note(s) detected</span> : <span className="text-sm text-emerald-600">No major quality issues detected</span>}
                </div>

                <div>
                  <h3 className="font-semibold mb-3">Preview</h3>
                  <div className="overflow-auto rounded-xl border border-[color:var(--border)]">
                    <table className="min-w-full text-sm">
                      <thead className="bg-[color:var(--hover)]/50 text-ink/80">
                        <tr>{preview.columns.slice(0, 8).map(c => <th key={c.source} className="px-3 py-2 text-left font-medium whitespace-nowrap">{c.source}</th>)}</tr>
                      </thead>
                      <tbody>
                        {preview.previewRows.slice(0, 8).map((row, i) => (
                          <tr key={i} className="border-t border-[color:var(--border)]">
                            {preview.columns.slice(0, 8).map(c => <td key={c.source} className="px-3 py-2 whitespace-nowrap max-w-[220px] truncate">{String(row[c.source] ?? '')}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {result && (
              <div className="mt-6 rounded-2xl bg-[color:var(--hover)]/40 border border-[color:var(--border)] p-4">
                <div className="flex items-center gap-2 font-medium text-[#5f74b8]"><CheckCircle2 className="w-4 h-4" />Dataset activated</div>
                <p className="text-sm cp-muted mt-1">The previous active dataset data, analytics cache, and conversations were cleared for isolation.</p>
                <div className="mt-3 grid sm:grid-cols-3 gap-3 text-sm">
                  <Stat label="Dataset" value={result.profile?.rows ? `${fmtNumber(result.profile.rows)} rows` : result.datasetId} />
                  <Stat label="Status" value={String(result.status || 'active')} />
                  <Stat label="Dataset ID" value={<span className="font-mono text-xs break-all">{result.datasetId}</span>} />
                </div>
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <section className="cp-card p-6">
            <div className="flex items-center gap-2 font-semibold"><Database className="w-4 h-4 text-[#5f74b8]" />Active dataset</div>
            {active ? (
              <div className="mt-4 space-y-3 text-sm">
                <Info label="Name" value={active.name} />
                <Info label="File" value={active.original_filename} />
                <Info label="Rows" value={fmtNumber(active.row_count)} />
                <Info label="Columns" value={fmtNumber(active.column_count)} />
                <Info label="Status" value={<span className="inline-flex rounded-full bg-[color:var(--accent-icy)] px-2 py-0.5 text-xs font-medium text-[#5f74b8]">{active.status}</span>} />
                <Info label="Activated" value={active.activated_at ? new Date(active.activated_at).toLocaleString() : 'Ã¢â‚¬â€'} />
              </div>
            ) : (
              <p className="mt-4 text-sm cp-muted">No active dataset yet. Upload a file to begin.</p>
            )}
          </section>
          <section className="cp-card-soft p-5">
            <h3 className="font-semibold">Trusted activation</h3>
            <ul className="mt-3 space-y-2 text-sm cp-muted">
              <li>Ã¢â‚¬Â¢ One active dataset at a time.</li>
              <li>Ã¢â‚¬Â¢ Validation and mapping before activation.</li>
              <li>Ã¢â‚¬Â¢ Old dataset analytics state is replaced on success.</li>
              <li>Ã¢â‚¬Â¢ Failed uploads keep the previous active dataset.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: any }) {
  return <div className="rounded-xl bg-[color:var(--hover)]/40 border border-[color:var(--border)] p-3"><div className="text-xs cp-muted">{label}</div><div className="mt-1 font-semibold text-sm break-words">{value}</div></div>
}
function Info({ label, value }: { label: string; value: any }) {
  return <div className="flex items-start justify-between gap-4"><span className="cp-muted">{label}</span><span className="text-right font-medium break-words">{value}</span></div>
}
