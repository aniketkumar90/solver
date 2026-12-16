import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Send, X, ArrowRight } from 'lucide-react';
import { api } from './api';

const QUICK_PROMPTS = [
  'Auto publish kaha se hota hai?',
  'Rule kaha set hota hai?',
  'AI rules batao',
  'Education ka rule set karo',
  '11:00 AM par auto publish lagao'
];


export default function SolverAssistant({ user }) {
  const [open, setOpen] = useState(false);
  const [selectedWebsiteId, setSelectedWebsiteId] = useState('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      content: 'Hi! Main SOLVER AI Assistant hoon. Mujhse kisi bhi page par jaane, AI content rules set karne, ya Auto-Publish schedule karne ke liye pooch sakte hain.',
      actions: [],
      websiteChoices: []
    }
  ]);
  const listRef = useRef(null);
  const navigate = useNavigate();

  // Only show for super_admin and website_manager (admin), never for viewer
  if (!user || user.role === 'viewer') return null;

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open]);

  async function sendMessage(textOverride, websiteIdOverride, confirmActionOverride) {
    const text = String(textOverride ?? input).trim();
    if (!text || busy) return;
    if (!textOverride) setInput('');

    const effWebsiteId = websiteIdOverride ?? selectedWebsiteId;
    const nextHistory = (websiteIdOverride || confirmActionOverride)
      ? messages
      : [...messages, { role: 'user', content: text, actions: [], websiteChoices: [] }];
    if (!websiteIdOverride && !confirmActionOverride) setMessages(nextHistory);

    setBusy(true);
    try {
      const r = await api.post('/assistant/chat', {
        message: text,
        websiteId: effWebsiteId || undefined,
        ...(confirmActionOverride ? { confirmAction: confirmActionOverride } : {}),
        history: nextHistory.slice(-6).map(m => ({ role: m.role, content: m.content }))
      });
      if (r.data?.websiteId) setSelectedWebsiteId(r.data.websiteId);
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: r.data?.reply || 'Done.',
          actions: Array.isArray(r.data?.actions) ? r.data.actions : [],
          websiteChoices: Array.isArray(r.data?.websiteChoices) ? r.data.websiteChoices : [],
          pendingMessage: r.data?.pendingMessage || '',
          pendingConfirmation: r.data?.pendingConfirmation || null
        }
      ]);
    } catch (e) {
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: e.response?.data?.error || 'Could not process request right now.',
          actions: [],
          websiteChoices: []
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
      <div className="assistant-launcher">
        <button
          type="button"
          className="assistant-fab"
          onClick={() => setOpen(v => !v)}
          aria-label={open ? 'Close SOLVER AI Assistant' : 'Open SOLVER AI Assistant'}
          title="SOLVER AI Assistant"
        >
          {open ? <X size={22} /> : <img src="/assets/assistant-avatar.png" alt="" />}
        </button>
        {!open && <span className="assistant-greeting">Namaste</span>}
      </div>

      {open && (
        <aside className="assistant-drawer" aria-label="SOLVER AI Assistant">
          <div className="assistant-head">
            <div className="assistant-head-brand">
              <img className="assistant-head-avatar" src="/assets/assistant-avatar.png" alt="SOLVER AI Assistant" />
              <div className="assistant-head-copy">
              <b>SOLVER AI Assistant</b>
              <small>Manage websites, rules &amp; auto-publish</small>
              </div>
            </div>
            <button type="button" className="assistant-close" onClick={() => setOpen(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          <div className="assistant-messages" ref={listRef}>
            {messages.map((m, idx) => (
              <div key={idx} className={`assistant-msg ${m.role}`}>
                <p>{m.content}</p>
                {m.websiteChoices?.length > 0 && (
                  <div className="assistant-actions">
                    {m.websiteChoices.map(w => (
                      <button
                        key={w.websiteId}
                        type="button"
                        className="btn btn-sm btn-outline"
                        disabled={busy}
                        onClick={() => {
                          setSelectedWebsiteId(w.websiteId);
                          sendMessage(m.pendingMessage, w.websiteId);
                        }}
                      >
                        {w.name}
                      </button>
                    ))}
                  </div>
                )}
                {m.pendingConfirmation && (
                  <div className="assistant-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-dark"
                      disabled={busy}
                      onClick={() => sendMessage('Yes, confirm', m.pendingConfirmation.websiteId, m.pendingConfirmation)}
                    >
                      Yes, Confirm
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      disabled={busy}
                      onClick={() => setMessages(prev => [...prev, { role: 'assistant', content: 'Theek hai, change cancel kar diya hai.', actions: [], websiteChoices: [] }])}
                    >
                      Cancel
                    </button>
                  </div>
                )}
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
