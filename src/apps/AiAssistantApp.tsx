import React, { useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { Send, Trash2, X } from 'lucide-react';
import { useOs } from '../os/OsContext';
import { hasBackendApi } from '../os/runtimeEnv';

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

export function AiAssistantApp() {
  const { aiContext, setAiContext } = useOs();
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'model',
      text: 'Ask me to write code, explain shell commands (Linux or PowerShell), debug scripts, or scaffold a custom `.posapp` package for ProanOS.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, loading]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = input.trim();
    if (!prompt || loading) return;
    const history = messages;
    setMessages((prev) => [...prev, { role: 'user', text: prompt }]);
    setInput('');
    setLoading(true);
    try {
      const online = await hasBackendApi();
      if (!online) {
        setMessages((prev) => [
          ...prev,
          {
            role: 'model',
            text: 'The AI Coding Assistant requires the ProanOS Node.js backend with `GEMINI_API_KEY` configured. On static hosting (like GitHub Pages), all local apps, terminal, editor, browser, and VFS continue working.',
          },
        ]);
        return;
      }
      const res = await fetch('./api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          history,
          contextFile: aiContext?.file,
          contextCode: aiContext?.code,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => [...prev, { role: 'model', text: `Error: ${data.error || 'Request failed.'}` }]);
      } else {
        setMessages((prev) => [...prev, { role: 'model', text: data.text || 'No response.' }]);
      }
    } catch {
      setMessages((prev) => [...prev, { role: 'model', text: 'Network error reaching the ProanOS AI service.' }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-white/10 text-xs shrink-0">
        <span className="font-medium">ProanOS Coding Assistant</span>
        <button
          onClick={() => setMessages(messages.slice(0, 1))}
          className="flex items-center gap-1 text-slate-500 hover:text-slate-800 dark:hover:text-white"
        >
          <Trash2 size={13} /> Clear
        </button>
      </div>

      {aiContext && (
        <div className="flex items-center justify-between px-4 py-1.5 bg-red-500/10 border-b border-red-500/20 text-[11px] text-red-600 dark:text-blue-300">
          <span className="truncate font-mono">Context: {aiContext.file}</span>
          <button onClick={() => setAiContext(null)} className="hover:opacity-75"><X size={13} /></button>
        </div>
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto os-scroll p-4 space-y-3 allow-select">
        {messages.map((m, i) => (
          <div
            key={i}
            className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
              m.role === 'user'
                ? 'ml-10 bg-red-600 text-white'
                : 'mr-6 bg-slate-100 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 [&_pre]:mt-2 [&_pre]:p-2.5 [&_pre]:rounded-lg [&_pre]:bg-slate-950 [&_pre]:text-slate-100 [&_pre]:overflow-x-auto [&_code]:font-mono [&_p]:mb-1.5 last:[&_p]:mb-0'
            }`}
          >
            {m.role === 'user' ? (
              m.text
            ) : (
              <div
                dangerouslySetInnerHTML={{
                  __html: DOMPurify.sanitize(marked.parse(m.text, { async: false }) as string),
                }}
              />
            )}
          </div>
        ))}
        {loading && (
          <div className="mr-6 rounded-xl px-3.5 py-2.5 text-xs bg-slate-100 dark:bg-slate-800/60 text-slate-500">
            Thinking...
          </div>
        )}
      </div>

      <form onSubmit={send} className="p-3 border-t border-slate-200 dark:border-white/10 flex gap-2 shrink-0">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about code, bash, or PowerShell..."
          className="flex-1 px-3 py-2 text-xs rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-red-500 allow-select"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="px-3.5 py-2 rounded-lg bg-red-600 text-white hover:bg-red-500 disabled:opacity-40 transition-colors"
        >
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
