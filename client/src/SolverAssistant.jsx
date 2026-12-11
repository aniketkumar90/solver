import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bot, Send, X, ArrowRight } from 'lucide-react';
import { api } from './api';

const QUICK_PROMPTS = [
  'Auto publish kaha se hota hai?',
  'AI rules batao',
  'Education ka rule set karo',
  'Sports niche ka rule set karo',
  '11:00 AM par auto publish schedule karo'
];

export default function SolverAssistant({ user }) {
  const [open, setOpen] = useState(false);
  const [websites, setWebsites] = useState([]);
  const [selectedWebsiteId, setSelectedWebsiteId] = useState('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      content: 'Hi! Main SOLVER AI Assistant hoon. Mujhse kisi bhi page par jaane, AI content rules (Education, Sports, Tech, etc.) set karne, ya Auto-Publish schedule karne ke liye pooch sakte hain.',
      actions: []
    }
  ]);
  const listRef = useRef(null);
  const navigate = useNavigate();
  const loc = useLocation();

  // Only show for super_admin and website_manager (admin), never for viewer
  if (!user || user.role === 'viewer') return null;

  useEffect(() => {
    if (!open) return;
    api.get('/websites', { params: { limit: 50 } })
      .then(r => {
        const items = r.data?.items || [];
        setWebsites(items);
        if (!selectedWebsiteId && items.length > 0) {
          setSelectedWebsiteId(items[0].websiteId);
        }
      })
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    const m = loc.pathname.match(/\/(?:websites|environments)\/([^/?]+)/);
    if (m && m[1]) {
      const match = websites.find(w => w.websiteId === m[1] || w.name?.toLowerCase().replace(/[^a-z0-9]+/g, '-') === m[1]);
      if (match) setSelectedWebsiteId(match.websiteId);
    }
  }, [loc.pathname, websites]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open]);

  async function sendMessage(textOverride) {
    const text = String(textOverride ?? input).trim();
    if (!text || busy) return;
    if (!textOverride) setInput('');

    const nextHistory = [...messages, { role: 'user', content: text }];
    setMessages(nextHistory);
    setBusy(true);
    try {
      const r = await api.post('/assistant/chat', {
        message: text,
        websiteId: selectedWebsiteId || undefined,
        history: nextHistory.slice(-6).map(m => ({ role: m.role, content: m.content }))
      });
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: r.data?.reply || 'Done.',
          actions: Array.isArray(r.data?.actions) ? r.data.actions : [],
          executed: r.data?.executed || null
        }
      ]);
    } catch (e) {
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: e.response?.data?.error || 'Could not process request right now.',
          actions: []
        }
      ]);
    } finally {
      setBusy(false);
    }
  }

  function handleActionClick(path) {
    if (!path) return;
    navigate(path);
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        className="assistant-fab"
        onClick={() => setOpen(v => !v)}
        aria-label={open ? 'Close SOLVER AI Assistant' : 'Open SOLVER AI Assistant'}
        title="SOLVER AI Assistant"
      >
        {open ? <X size={22} /> : <Bot size={22} />}
      </button>

      {open && (
        <aside className="assistant-drawer" aria-label="SOLVER AI Assistant">
          <div className="assistant-head">
            <div>
              <b>SOLVER AI Assistant</b>
              <small>Manage websites, rules &amp; auto-publish</small>
            </div>
            <button type="button" className="assistant-close" onClick={() => setOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          {websites.length > 0 && (
            <div className="assistant-site-bar">
              <label>
                <span>Website</span>
                <select value={selectedWebsiteId} onChange={e => setSelectedWebsiteId(e.target.value)}>
                  {websites.map(w => (
                    <option key={w.websiteId} value={w.websiteId}>{w.name}</option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <div className="assistant-messages" ref={listRef}>
            {messages.map((m, idx) => (
              <div key={idx} className={`assistant-msg ${m.role}`}>
                <p>{m.content}</p>
                {m.actions?.length > 0 && (
                  <div className="assistant-actions">
                    {m.actions.map((act, i) => (
                      <button key={i} type="button" className="btn btn-sm btn-dark" onClick={() => handleActionClick(act.path)}>
                        {act.label} <ArrowRight size={13} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="assistant-msg assistant"><p>Thinking…</p></div>}
          </div>

          <div className="assistant-chips">
            {QUICK_PROMPTS.map(q => (
              <button key={q} type="button" className="assistant-chip" onClick={() => sendMessage(q)} disabled={busy}>
                {q}
              </button>
            ))}
          </div>

          <form
            className="assistant-form"
            onSubmit={e => {
              e.preventDefault();
              sendMessage();
            }}
          >
            <input
              value={input}
              onChange={e => setInput(e.target.value)}
              placeholder="Ask anything or give a command…"
              disabled={busy}
            />
            <button type="submit" className="btn btn-dark" disabled={busy || !input.trim()} aria-label="Send">
              <Send size={15} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
