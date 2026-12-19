import React, { useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { Eraser, Pause, Play, RotateCcw, Save } from 'lucide-react';
import { useOs } from '../os/OsContext';
import { vfsReadBytes, vfsReadText, vfsWriteFile } from '../os/vfs';

export function CalculatorApp() {
  const [display, setDisplay] = useState('0');
  const [expr, setExpr] = useState('');
  const [tape, setTape] = useState<string[]>([]);

  const press = (val: string) => {
    if (val === 'C') {
      setDisplay('0');
      setExpr('');
      return;
    }
    if (val === '⌫') {
      setDisplay((d) => (d.length > 1 ? d.slice(0, -1) : '0'));
      return;
    }
    if (val === '=') {
      const full = `${expr}${display}`.replace(/×/g, '*').replace(/÷/g, '/').replace(/[^0-9+\-*/.()% ]/g, '');
      try {
        const result = Function(`"use strict"; return (${full});`)();
        const formatted = String(Number.isFinite(result) ? Number(result.toFixed(10)) : 'Error');
        setTape((t) => [`${expr}${display} = ${formatted}`, ...t].slice(0, 6));
        setDisplay(formatted);
        setExpr('');
      } catch {
        setDisplay('Error');
      }
      return;
    }
    if (['+', '-', '×', '÷'].includes(val)) {
      setExpr(`${expr}${display} ${val} `);
      setDisplay('0');
      return;
    }
    setDisplay((d) => (d === '0' && val !== '.' ? val : d + val));
  };

  const keys = ['C', '⌫', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '-', '1', '2', '3', '+', '0', '.', '='];

  return (
    <div className="flex flex-col h-full p-4 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      <div className="flex-1 flex flex-col justify-end text-right px-2 pb-3 min-h-[100px]">
        {tape.slice(0, 2).map((t, i) => (
          <div key={i} className="text-[11px] text-slate-400 font-mono truncate">{t}</div>
        ))}
        <div className="text-xs text-slate-500 font-mono h-5">{expr}</div>
        <div className="text-4xl font-semibold font-mono tabular-nums truncate">{display}</div>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {keys.map((k) => (
          <button
            key={k}
            onClick={() => press(k)}
            className={`py-3.5 rounded-xl text-sm font-medium transition-colors ${
              k === '='
                ? 'col-span-2 bg-red-600 text-white hover:bg-red-500'
                : ['+', '-', '×', '÷'].includes(k)
                  ? 'bg-red-600/15 text-red-600 dark:text-red-400 hover:bg-red-600/25'
                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {k}
          </button>
        ))}
      </div>
    </div>
  );
}

export function NotepadApp({ payload }: { payload?: Record<string, unknown> }) {
  const { notify } = useOs();
  const initialPath = typeof payload?.filePath === 'string' ? payload.filePath : '/home/user/Documents/notes.md';
  const [path, setPath] = useState(initialPath);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    vfsReadText(path).then(setText).catch(() => setText(''));
  }, [path]);

  const save = async () => {
    await vfsWriteFile(path, text);
    notify('Saved', `Saved ${path}`, 'success');
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-white/10 shrink-0">
        <input value={path} onChange={(e) => setPath(e.target.value)} className="flex-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-950 font-mono border border-slate-200 dark:border-white/10 allow-select" />
        <button onClick={() => setPreview((p) => !p)} className="px-2.5 py-1 rounded border border-slate-200 dark:border-white/15">
          {preview ? 'Edit' : 'Markdown'}
        </button>
        <button onClick={save} className="flex items-center gap-1 px-3 py-1 rounded bg-red-600 text-white font-medium hover:bg-red-500">
          <Save size={12} /> Save
        </button>
      </div>
      {preview ? (
        <div
          className="flex-1 overflow-y-auto os-scroll p-5 text-sm leading-relaxed allow-select [&_h1]:text-xl [&_h1]:font-bold [&_h1]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:mt-4 [&_p]:mb-2 [&_ul]:list-disc [&_ul]:pl-5"
          dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(marked.parse(text, { async: false }) as string) }}
        />
      ) : (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Start typing notes or Markdown..."
          className="flex-1 p-4 bg-transparent resize-none outline-none font-mono text-xs leading-relaxed os-scroll allow-select"
        />
      )}
    </div>
  );
}

export function MediaPlayerApp({ payload }: { payload?: Record<string, unknown> }) {
  const { settings } = useOs();
  const filePath = typeof payload?.filePath === 'string' ? payload.filePath : '/home/user/Music/chime-chord.wav';
  const [url, setUrl] = useState('');
  const [isVideo, setIsVideo] = useState(false);
  const mediaRef = useRef<HTMLMediaElement | null>(null);

  useEffect(() => {
    let created = '';
    const load = async () => {
      try {
        const bytes = await vfsReadBytes(filePath);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const ext = filePath.split('.').pop()?.toLowerCase() || '';
        setIsVideo(['mp4', 'webm'].includes(ext));
        const mime = ext === 'mp4' ? 'video/mp4' : ext === 'webm' ? 'video/webm' : ext === 'mp3' ? 'audio/mpeg' : 'audio/wav';
        created = URL.createObjectURL(new Blob([copy.buffer], { type: mime }));
        setUrl(created);
      } catch {
        setUrl('');
      }
    };
    load();
    return () => {
      if (created) URL.revokeObjectURL(created);
    };
  }, [filePath]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, settings.volume / 100));
    el.muted = settings.muted;
  }, [settings.volume, settings.muted, url, isVideo]);

  return (
    <div className="flex flex-col items-center justify-center h-full p-6 bg-slate-950 text-slate-100 gap-4">
      <div className="text-sm font-medium">{filePath.split('/').pop()}</div>
      {url ? (
        isVideo ? (
          <video ref={(n) => { mediaRef.current = n; }} controls src={url} className="max-w-full max-h-[80%] rounded-xl shadow-xl" />
        ) : (
          <audio ref={(n) => { mediaRef.current = n; }} controls src={url} className="w-full max-w-md" />
        )
      ) : (
        <div className="text-xs text-slate-400">Select an audio or video file from Files to play.</div>
      )}
    </div>
  );
}

export function PaintApp() {
  const { notify } = useOs();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [color, setColor] = useState('#dc2626');
  const [size, setSize] = useState(4);
  const [eraser, setEraser] = useState(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, c.width, c.height);
    }
  }, []);

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const savePng = async () => {
    const c = canvasRef.current;
    if (!c) return;
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
    if (!blob) return;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const name = `sketch-${Date.now().toString().slice(-5)}.png`;
    await vfsWriteFile(`/home/user/Pictures/${name}`, bytes, 'image/png');
    notify('Artwork Saved', `Saved ${name} to Pictures.`, 'success');
  };

  return (
    <div className="flex flex-col h-full bg-slate-900 text-slate-100 text-xs">
      <div className="flex items-center gap-3 px-3 py-2 border-b border-white/10 shrink-0">
        <input type="color" value={color} onChange={(e) => { setColor(e.target.value); setEraser(false); }} className="w-7 h-7 rounded cursor-pointer border-0 bg-transparent" />
        <input type="range" min={1} max={32} value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-24 accent-red-500" />
        <button onClick={() => setEraser((er) => !er)} className={`flex items-center gap-1 px-2.5 py-1 rounded ${eraser ? 'bg-red-600 text-white' : 'bg-white/10'}`}>
          <Eraser size={13} /> Eraser
        </button>
        <button
          onClick={() => {
            const c = canvasRef.current;
            const ctx = c?.getContext('2d');
            if (c && ctx) {
              ctx.fillStyle = '#0f172a';
              ctx.fillRect(0, 0, c.width, c.height);
            }
          }}
          className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15"
        >
          Clear
        </button>
        <button onClick={savePng} className="ml-auto flex items-center gap-1 px-3 py-1 rounded bg-red-600 text-white font-medium hover:bg-red-500">
          <Save size={12} /> Save PNG
        </button>
      </div>
      <div className="flex-1 p-3 flex items-center justify-center overflow-hidden">
        <canvas
          ref={canvasRef}
          width={960}
          height={600}
          onPointerDown={(e) => {
            drawing.current = true;
            const ctx = canvasRef.current?.getContext('2d');
            if (!ctx) return;
            const p = getPos(e);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const ctx = canvasRef.current?.getContext('2d');
            if (!ctx) return;
            const p = getPos(e);
            ctx.strokeStyle = eraser ? '#0f172a' : color;
            ctx.lineWidth = size;
            ctx.lineCap = 'round';
            ctx.lineTo(p.x, p.y);
            ctx.stroke();
          }}
          onPointerUp={() => { drawing.current = false; }}
          onPointerLeave={() => { drawing.current = false; }}
          className="w-full h-full object-contain rounded-lg border border-white/10 cursor-crosshair touch-none"
        />
      </div>
    </div>
  );
}

export function ClockCalendarApp() {
  const [now, setNow] = useState(new Date());
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setElapsed((e) => e + 100), 100);
    return () => clearInterval(id);
  }, [running]);

  const year = now.getFullYear();
  const month = now.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const sec = (elapsed / 1000).toFixed(1);

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 h-full p-6 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100">
      <div className="flex flex-col justify-between">
        <div>
          <div className="text-4xl font-semibold tabular-nums font-mono">{now.toLocaleTimeString()}</div>
          <div className="mt-1 text-xs text-slate-500">{now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</div>
        </div>
        <div className="p-4 rounded-xl border border-slate-200 dark:border-white/10 space-y-3">
          <div className="text-xs font-medium text-slate-500">Stopwatch</div>
          <div className="text-3xl font-mono tabular-nums font-semibold">{sec}s</div>
          <div className="flex gap-2">
            <button onClick={() => setRunning((r) => !r)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium">
              {running ? <Pause size={13} /> : <Play size={13} />} {running ? 'Pause' : 'Start'}
            </button>
            <button onClick={() => { setRunning(false); setElapsed(0); }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/15 text-xs">
              <RotateCcw size={13} /> Reset
            </button>
          </div>
        </div>
      </div>

      <div>
        <div className="text-sm font-semibold mb-3">{now.toLocaleDateString([], { month: 'long', year: 'numeric' })}</div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-slate-500 mb-1">
          {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
          {Array.from({ length: firstDay }).map((_, i) => <div key={`e-${i}`} />)}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const day = i + 1;
            const today = day === now.getDate();
            return (
              <div
                key={day}
                className={`py-1.5 rounded-lg ${today ? 'bg-red-600 text-white font-semibold' : 'hover:bg-slate-100 dark:hover:bg-white/5'}`}
              >
                {day}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
