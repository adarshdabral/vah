import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { BarChart3, Database, MessageSquareText, Sparkles } from 'lucide-react'

const navItems = [
  { to: '/', label: 'Data Workspace', icon: Database },
  { to: '/dashboard', label: 'Dashboard', icon: BarChart3 },
  { to: '/chat', label: 'AI Analyst', icon: MessageSquareText },
]

export default function Layout() {
  const location = useLocation()
  return (
    <div className="min-h-screen text-[color:var(--text)] bg-[color:var(--bg)]">
      <div className="mx-auto max-w-[1600px] px-4 py-4 md:px-6 md:py-6">
        <div className="cp-card overflow-hidden min-h-[calc(100vh-2rem)] md:min-h-[calc(100vh-3rem)] bg-white/95">
          <div className="flex min-h-[inherit] flex-col lg:flex-row">
            <aside className="w-full lg:w-72 border-b lg:border-b-0 lg:border-r border-[color:var(--border)] bg-white p-5 md:p-6">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-2xl bg-[color:var(--text)] text-white grid place-items-center shadow-soft"><Sparkles className="w-5 h-5" /></div>
                <div>
                  <div className="font-semibold text-lg tracking-tight">CommercePilot AI</div>
                  <div className="text-xs cp-muted">Calm intelligence for commerce</div>
                </div>
              </div>
              <nav className="mt-8 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-1.5">
                {navItems.map(({ to, label, icon: Icon }) => {
                  const active = location.pathname === to
                  return (
                    <NavLink key={to} to={to} className={`flex items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium transition-all duration-200 ${active ? 'bg-[color:var(--hover)] text-[color:var(--text)]' : 'text-[color:var(--muted)] hover:bg-[color:var(--bg)] hover:text-[color:var(--text)]'}`}>
                      <Icon className={`w-4 h-4 ${active ? 'text-[color:var(--accent)]' : ''}`} />
                      <span>{label}</span>
                    </NavLink>
                  )
                })}
              </nav>
              <div className="mt-8 hidden lg:block rounded-2xl border border-[color:var(--border)] bg-[color:var(--bg)] p-4">
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[color:var(--muted)]">Workspace</div>
                <p className="mt-2 text-sm cp-muted leading-relaxed">Upload a dataset once, then explore trusted metrics, forecasts, and grounded AI answers.</p>
              </div>
            </aside>
            <main className="flex-1 min-w-0 bg-[color:var(--bg)]">
              <Outlet />
            </main>
          </div>
        </div>
      </div>
    </div>
  )
}
