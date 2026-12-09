import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, RefreshCw, Sparkles } from 'lucide-react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, fmtCurrency, fmtNumber, fmtPct } from '../lib/api'

const COLORS = ['#819CE8', '#B8CDF7', '#A5B8EA', '#D2DDF5', '#94A8D8', '#E5EEFF']

export default function Dashboard() {
  const [data, setData] = useState<any>(null)
  const [forecast, setForecast] = useState<any>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [filters, setFilters] = useState({ date_from: '', date_to: '', region: '', category: '', channel: '' })

  const load = async (next = filters) => {
    setLoading(true); setError(null)
    try {
      const qs = new URLSearchParams()
      Object.entries(next).forEach(([k, v]) => { if (v) qs.set(k, v) })
      const suffix = qs.toString() ? `?${qs.toString()}` : ''
      const [d, f] = await Promise.all([
        api<any>(`/api/datasets/dashboard${suffix}`),
        api<any>('/api/datasets/forecast?horizon=30'),
      ])
      setData(d)
      setForecast(f)
    } catch (e: any) { setError(e.message || String(e)) }
    finally { setLoading(false) }
  }

  useEffect(() => { void load() }, [])

  const k = data?.kpis || {}
  const options = data?.filterOptions || { regions: [], categories: [], channels: [] }
  const cards = useMemo(() => [
    { label: 'Total Revenue', value: fmtCurrency(k.totalRevenue) },
    { label: 'Total Orders', value: fmtNumber(k.totalOrders) },
    { label: 'Avg Order Value', value: fmtCurrency(k.avgOrderValue) },
    { label: 'Revenue Growth', value: fmtPct(k.revenueGrowthPct) },
    { label: 'Customers', value: fmtNumber(k.customerCount) },
    { label: 'Repeat Rate', value: fmtPct(k.repeatCustomerRatePct) },
  ], [k])

  if (error) return <div className="p-8"><div className="cp-card p-6 text-red-600 flex items-center gap-2"><AlertTriangle className="w-4 h-4" />{error}</div></div>
  if (loading && !data) return <div className="p-8 cp-muted">Loading dashboard...</div>

  return (
    <div className="p-5 md:p-8 space-y-6">
      <div className="cp-hero rounded-[20px] border border-[color:var(--border)] p-6 md:p-8">
        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="cp-eyebrow">Executive Dashboard</div>
            <h1 className="mt-4 text-3xl md:text-5xl font-semibold tracking-tight">Business performance at a <span className="cp-editorial text-[#5f74b8]">glance.</span></h1>
            <p className="mt-3 cp-muted max-w-2xl">Live metrics computed from the active dataset. All figures are grounded in stored analytics data.</p>
          </div>
          <button className="cp-btn-secondary bg-white/80 self-start" onClick={() => void load()}><RefreshCw className="w-4 h-4" />Refresh</button>
        </div>
      </div>

      <section className="cp-card p-4 md:p-5">
        <div className="grid sm:grid-cols-2 xl:grid-cols-6 gap-3">
          <Filter label="From" type="date" value={filters.date_from} onChange={(v: string) => setFilters(f => ({ ...f, date_from: v }))} />
          <Filter label="To" type="date" value={filters.date_to} onChange={(v: string) => setFilters(f => ({ ...f, date_to: v }))} />
          <Select label="Region" value={filters.region} options={options.regions || []} onChange={(v: string) => setFilters(f => ({ ...f, region: v }))} />
          <Select label="Category" value={filters.category} options={options.categories || []} onChange={(v: string) => setFilters(f => ({ ...f, category: v }))} />
          <Select label="Channel" value={filters.channel} options={options.channels || []} onChange={(v: string) => setFilters(f => ({ ...f, channel: v }))} />
          <div className="flex items-end gap-2">
            <button className="cp-btn-primary w-full" onClick={() => void load()}>Apply</button>
            <button className="cp-btn-secondary w-full" onClick={() => { const next = { date_from: '', date_to: '', region: '', category: '', channel: '' }; setFilters(next); void load(next) }}>Reset</button>
          </div>
        </div>
      </section>

      <section className="grid sm:grid-cols-2 xl:grid-cols-6 gap-4">
        {cards.map((c) => <Kpi key={c.label} label={c.label} value={c.value} growth={c.label === 'Revenue Growth' ? k.revenueGrowthPct : null} />)}
      </section>

      <section className="grid xl:grid-cols-2 gap-6">
        <ChartCard title="Sales over time" subtitle="Monthly revenue trend">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data?.charts?.salesOverTime || []}>
              <defs><linearGradient id="rev" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#819CE8" stopOpacity={0.35} /><stop offset="95%" stopColor="#819CE8" stopOpacity={0} /></linearGradient></defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E7E9F0" />
              <XAxis dataKey="period" tick={{ fill: '#737785', fontSize: 12 }} />
              <YAxis tick={{ fill: '#737785', fontSize: 12 }} />
              <Tooltip formatter={(v: any) => fmtCurrency(v)} />
              <Area type="monotone" dataKey="revenue" stroke="#819CE8" fill="url(#rev)" strokeWidth={2.5} />
            </AreaChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Revenue by region" subtitle="Where sales are concentrated">
          <ResponsiveContainer width="100%" height="100%"><BarChart data={data?.charts?.salesByRegion || []}><CartesianGrid strokeDasharray="3 3" stroke="#E7E9F0" /><XAxis dataKey="region" tick={{ fill: '#737785', fontSize: 12 }} /><YAxis tick={{ fill: '#737785', fontSize: 12 }} /><Tooltip formatter={(v: any) => fmtCurrency(v)} /><Bar dataKey="revenue" fill="#B8CDF7" radius={[8, 8, 0, 0]} /></BarChart></ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Top products" subtitle="Highest revenue products">
          <ResponsiveContainer width="100%" height="100%"><BarChart data={data?.charts?.topProducts || []} layout="vertical" margin={{ left: 24, right: 12 }}><CartesianGrid strokeDasharray="3 3" stroke="#E7E9F0" /><XAxis type="number" tick={{ fill: '#737785', fontSize: 12 }} /><YAxis type="category" dataKey="product" width={120} tick={{ fill: '#737785', fontSize: 12 }} /><Tooltip formatter={(v: any) => fmtCurrency(v)} /><Bar dataKey="revenue" fill="#819CE8" radius={[0, 8, 8, 0]} /></BarChart></ResponsiveContainer>
        </ChartCard>
        <ChartCard title="Category contribution" subtitle="Revenue share by category">
          <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={data?.charts?.salesByCategory || []} dataKey="revenue" nameKey="category" innerRadius={70} outerRadius={105} paddingAngle={3}>{(data?.charts?.salesByCategory || []).map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v: any) => fmtCurrency(v)} /></PieChart></ResponsiveContainer>
        </ChartCard>
      </section>

      <section className="grid xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 cp-card p-5">
          <div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold text-lg">Revenue forecast</h2><p className="text-sm cp-muted">30-day directional forecast from historical daily revenue.</p></div>{forecast?.available ? <span className="text-xs rounded-full bg-[color:var(--accent-icy)] text-[#5f74b8] px-2.5 py-1">MAE {fmtCurrency(forecast.mae)}</span> : null}</div>
          <div className="h-80 mt-4">
            {forecast?.available ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={forecast.points || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E7E9F0" />
                  <XAxis dataKey="date" tick={{ fill: '#737785', fontSize: 12 }} hide />
                  <YAxis tick={{ fill: '#737785', fontSize: 12 }} />
                  <Tooltip formatter={(v: any) => fmtCurrency(v)} />
                  <Line type="monotone" dataKey="upper" stroke="#D2DDF5" dot={false} strokeWidth={1.5} />
                  <Line type="monotone" dataKey="forecast" stroke="#819CE8" dot={false} strokeWidth={2.5} />
                  <Line type="monotone" dataKey="lower" stroke="#D2DDF5" dot={false} strokeWidth={1.5} />
                </LineChart>
              </ResponsiveContainer>
            ) : <div className="h-full grid place-items-center text-sm cp-muted">{forecast?.reason || 'Forecast unavailable.'}</div>}
          </div>
          {forecast?.assumptions?.length ? <p className="text-xs cp-muted mt-3">Assumptions: {forecast.assumptions.join(' ')}</p> : null}
        </div>
        <div className="cp-card p-5">
          <div className="flex items-center gap-2 font-semibold"><Sparkles className="w-4 h-4 text-[#5f74b8]" />AI insights</div>
          <div className="mt-4 space-y-3">
            {(data?.insights || []).slice(0, 5).map((ins: any, i: number) => (
              <div key={i} className="rounded-xl bg-[color:var(--bg)] border border-[color:var(--border)] p-3">
                <div className="text-sm font-medium">{ins.title}</div>
                <div className="text-sm cp-muted mt-1 leading-relaxed">{ins.text}</div>
              </div>
            ))}
            {!data?.insights?.length && <div className="text-sm cp-muted">No insights available.</div>}
          </div>
        </div>
      </section>

      <section className="grid xl:grid-cols-2 gap-6">
        <TableCard title="RFM customer segments" subtitle="Top customers by monetary value">
          <table className="min-w-full text-sm"><thead className="text-left cp-muted"><tr><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Segment</th><th className="py-2 pr-3">RFM</th><th className="py-2 pr-3">Revenue</th></tr></thead><tbody>
            {(data?.tables?.rfmCustomers || []).slice(0, 8).map((r: any, i: number) => <tr key={i} className="border-t border-[color:var(--border)]"><td className="py-2 pr-3 font-medium">{r.customer}</td><td className="py-2 pr-3">{r.segment}</td><td className="py-2 pr-3">{r.rfmScore}</td><td className="py-2 pr-3">{fmtCurrency(r.monetary)}</td></tr>)}
            {!data?.tables?.rfmCustomers?.length && <tr><td className="py-3 cp-muted" colSpan={4}>RFM requires customer and date fields.</td></tr>}
          </tbody></table>
        </TableCard>
        <TableCard title="Recommendations" subtitle="Evidence-based next actions">
          <div className="space-y-3">
            {(data?.recommendations || []).map((r: string, i: number) => <div key={i} className="rounded-xl bg-white border border-[color:var(--border)] p-3 text-sm leading-relaxed"><span className="text-[#5f74b8] font-medium mr-2">{i + 1}.</span>{r}</div>)}
          </div>
        </TableCard>
      </section>
    </div>
  )
}

function Kpi({ label, value, growth }: { label: string; value: string; growth?: number | null }) {
  const up = typeof growth === 'number' ? growth >= 0 : null
  return (
    <div className="cp-card p-5">
      <div className="text-xs font-medium tracking-wide uppercase text-[color:var(--muted)]">{label}</div>
      <div className="mt-3 text-2xl font-semibold tracking-tight text-[color:var(--text)]">{value}</div>
      {typeof growth === 'number' && <div className={`mt-2 text-xs inline-flex items-center gap-1 ${up ? 'text-emerald-600' : 'text-rose-500'}`}>{up ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}{fmtPct(growth)} vs prior period</div>}
    </div>
  )
}
function ChartCard({ title, subtitle, children }: any) {
  return <div className="cp-card p-5"><div className="mb-4"><h2 className="font-semibold text-lg">{title}</h2><p className="text-sm cp-muted">{subtitle}</p></div><div className="h-72">{children}</div></div>
}
function TableCard({ title, subtitle, children }: any) {
  return <div className="cp-card p-5"><div className="mb-4"><h2 className="font-semibold text-lg">{title}</h2><p className="text-sm cp-muted">{subtitle}</p></div><div className="overflow-auto">{children}</div></div>
}
function Filter({ label, type, value, onChange }: any) {
  return <label className="block"><div className="text-xs cp-muted mb-1.5">{label}</div><input type={type} className="cp-input" value={value} onChange={e => onChange(e.target.value)} /></label>
}
function Select({ label, value, options, onChange }: any) {
  return <label className="block"><div className="text-xs cp-muted mb-1.5">{label}</div><select className="cp-input" value={value} onChange={e => onChange(e.target.value)}><option value="">All</option>{options.map((o: string) => <option key={o} value={o}>{o}</option>)}</select></label>
}
