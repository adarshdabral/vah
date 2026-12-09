import { useEffect, useRef, useState } from 'react'
import { Loader2, Send, Sparkles, Database } from 'lucide-react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { api } from '../lib/api'

function renderMarkdown(md: string): string {
  const raw = marked.parse(md || '', { breaks: true, async: false }) as string
  return DOMPurify.sanitize(raw)
}

type Source = { documentName?: string; excerpt?: string; score?: number }
type Msg = { role: 'user' | 'assistant'; content: string; sources?: Source[] }

const PROMPTS = [
  'Give me an executive summary of this dataset.',
  'What are the top products by revenue?',
  'How is revenue trending over time?',
  'What is our repeat customer rate?',
  'Forecast revenue for the next 30 days.',
]

export default function Chat() {
  const [messages, setMessages] = useState<Msg[]>([{ role: 'assistant', content: "Hi! I'm your CommercePilot analyst. Ask about revenue, trends, products, customers, or forecasts â€” I'll use the active dataset and cite computed sources when available." }])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [activeDataset, setActiveDataset] = useState<any>(null)
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])
  useEffect(() => { (async () => { try { const d = await api<any>('/api/datasets/active'); setActiveDataset(d.dataset || null) } catch { setActiveDataset(null) } })() }, [])

  const refreshActiveDataset = async () => {
    try { const d = await api<any>('/api/datasets/active'); setActiveDataset(d.dataset || null) } catch { setActiveDataset(null) }
  }

  const send = async (text?: string) => {
    const q = (text ?? input).trim()
    if (!q || busy) return
    setInput('')
    setBusy(true)
    await refreshActiveDataset()
    setMessages(m => [...m, { role: 'user', content: q }, { role: 'assistant', content: '', sources: [] }])
    try {
      const payload: any = { message: q }
      if (conversationId) payload.conversationId = conversationId
      const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })

      const cid = res.headers.get('x-conversation-id'); if (cid) setConversationId(cid)
      if (!res.ok && res.status !== 200) {
        const err = await res.json().catch(() => null)
        const code = err?.error?.code
        if (res.status === 409 && code === 'STALE_DATASET') {
          setConversationId(null)
          setMessages(m => { const copy = [...m]; const last = copy[copy.length - 1]; if (last?.role === 'assistant') last.content = 'This conversation belongs to a previous dataset. I started a fresh chat contextâ€”please ask your question again.'; return copy })
          return
        }
        throw new Error(err?.error?.message || `Request failed (${res.status})`)
      }
      if (!res.body) throw new Error('No response body')
      const reader = res.body.getReader(); const dec = new TextDecoder()
      let buf = ''
      while (true) {
        const { value, done } = await reader.read(); if (done) break
        buf += dec.decode(value, { stream: true })
        const lines = buf.split('\n'); buf = lines.pop() || ''
        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const evt = JSON.parse(line)
            if (evt.type === 'token') {
              setMessages(m => { const copy = [...m]; const last = copy[copy.length - 1]; if (last?.role === 'assistant') last.content += evt.content || ''; return copy })
            } else if (evt.type === 'sources') {
              setMessages(m => { const copy = [...m]; const last = copy[copy.length - 1]; if (last?.role === 'assistant') last.sources = evt.sources || []; return copy })
            } else if (evt.type === 'complete' && evt.data) {
              setMessages(m => { const copy = [...m]; const last = copy[copy.length - 1]; if (last?.role === 'assistant') { const ans = evt.data.answer || ''; if (!last.content && ans) last.content = ans; else if (ans && last.content && last.content.trim() !== ans.trim() && !last.content.includes(ans)) { /* keep streamed content */ } if (evt.data.sources) last.sources = evt.data.sources } return copy })
            } else if (evt.type === 'error') {
              setMessages(m => { const copy = [...m]; const last = copy[copy.length - 1]; if (last?.role === 'assistant') last.content += `\n\n[Error] ${evt.error?.message || 'Unknown error'}`; return copy })
            }
          } catch {}
        }
      }
    } catch (e: any) {
      setMessages(m => { const copy = [...m]; const last = copy[copy.length - 1]; if (last?.role === 'assistant') last.content = `Error: ${e.message || String(e)}`; return copy })
    } finally { setBusy(false) }
  }

  return (
    <div className="p-5 md:p-8 h-full min-h-[calc(100vh-7rem)] flex flex-col gap-5">
      <div className="cp-hero rounded-[20px] border border-[color:var(--border)] p-6 md:p-8">
        <div className="relative z-10 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="cp-eyebrow">AI Analyst</div>
            <h1 className="mt-4 text-3xl md:text-5xl font-semibold tracking-tight">Ask questions with <span className="cp-editorial text-[#5f74b8]">confidence.</span></h1>
            <p className="mt-3 cp-muted max-w-2xl">Answers use computed dataset analytics for exact metrics and RAG context for explanations. No fabricated business numbers.</p>
          </div>
          <div className="rounded-2xl border border-[color:var(--border)] bg-white/80 px-4 py-3 text-sm backdrop-blur-sm">
            <div className="flex items-center gap-2 text-[color:var(--muted)] font-medium"><Database className="w-4 h-4" />Active dataset</div>
            <div className="mt-1 text-[color:var(--text)]">{activeDataset ? `${activeDataset.name} Â· ${activeDataset.row_count} rows` : 'No active dataset'}</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {PROMPTS.map(p => <button key={p} className="cp-btn-secondary !py-2 !px-3 !text-xs" onClick={() => void send(p)} disabled={busy}>{p}</button>)}
      </div>

      <div className="flex-1 min-h-[420px] overflow-auto cp-card p-4 md:p-5 space-y-4">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[92%] md:max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${m.role === 'user' ? 'bg-[color:var(--text)] text-white shadow-soft' : 'bg-[color:var(--bg)] border border-[color:var(--border)] text-ink'}`}>
              {m.role === 'assistant' && i === messages.length - 1 && m.content && <div className="mb-2 inline-flex items-center gap-1 rounded-full bg-[color:var(--accent-icy)] px-2 py-0.5 text-[11px] font-medium text-[#5f74b8]">Insight</div>}
              {m.role === 'assistant' && <div className="mb-2 flex items-center gap-2 text-xs font-medium text-[#5f74b8]"><Sparkles className="w-3.5 h-3.5" />CommercePilot Analyst</div>}
              {m.role === 'assistant'
                ? <div className="prose prose-sm max-w-none prose-p:my-2 prose-ul:my-2 prose-li:my-0.5 prose-headings:my-2 prose-strong:text-inherit" dangerouslySetInnerHTML={{ __html: renderMarkdown(m.content || (busy && i === messages.length - 1 ? 'Thinking...' : '')) }} />
                : <div className="whitespace-pre-wrap">{m.content}</div>}
              {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                <div className="mt-3 pt-3 border-t border-[color:var(--border)]">
                  <div className="text-xs font-medium text-[#5f74b8] mb-2">Sources</div>
                  <div className="flex flex-wrap gap-2">
                    {m.sources.slice(0, 4).map((s, si) => <span key={si} className="text-xs rounded-full bg-white border border-[color:var(--border)] px-2 py-1 cp-muted" title={s.excerpt || ''}>{s.documentName || 'Source'}</span>)}
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="cp-card p-3 md:p-4">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() } }}
            className="cp-input !py-3"
            placeholder="Ask about revenue, top products, trends, forecasts, or customer segments..."
          />
          <button onClick={() => void send()} disabled={busy || !input.trim()} className="cp-btn-primary px-5">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}Send
          </button>
        </div>
        <p className="mt-2 text-xs cp-muted">Exact metrics are calculated from dataset analytics. If data is missing, the assistant should say so clearly.</p>
      </div>
    </div>
  )
}
