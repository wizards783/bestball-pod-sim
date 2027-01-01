import React, { useEffect, useMemo, useRef, useState } from 'react';

const byName = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

// The teams of one contest whose name contains every typed word, A to Z. Returns [{ i: index in `teams`, name, isMe }].
export function findTeams(teams, query = '', only = () => true) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return teams.map((t, i) => ({ i, name: t.name, isMe: !!t.isMe }))
    .filter((t) => only(t.i) && words.every((w) => `${t.name}${t.isMe ? ' (you)' : ''}`.toLowerCase().includes(w)))
    .sort((a, b) => byName.compare(a.name, b.name));
}

// Pick a team of the contest: a menu in alphabetical order that can be searched by typing.
//   value = index into `teams`;  only(i) = false hides a team.
export default function TeamPicker({ label, teams, value, onChange, only }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const list = useRef(null), input = useRef(null);
  const matches = useMemo(() => (open ? findTeams(teams, q, only) : []), [open, teams, q, only]);
  const cur = teams[value];
  const text = cur ? cur.name + (cur.isMe ? ' (you)' : '') : '';

  const show = () => { if (open) return; setQ(''); setHi(Math.max(0, findTeams(teams, '', only).findIndex((t) => t.i === value))); setOpen(true); };
  const pick = (i) => { onChange(i); setOpen(false); input.current.blur(); };
  // keep the highlighted team in view (inside the menu only, so the page itself never moves)
  useEffect(() => {
    const box = list.current, el = box && box.children[hi];
    if (!el) return;
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight;
  }, [hi, open]);

  return (
    <label>{label}{' '}
      <span className="combo" style={{ display: 'inline-block', width: 260, maxWidth: '100%' }}>
        <input ref={input} type="text" role="combobox" aria-expanded={open} aria-autocomplete="list" autoComplete="off" spellCheck={false} style={{ width: '100%' }}
          title="Click to see every team, or type a name to search" placeholder="Type a name to search…" value={open ? q : text}
          onFocus={show} onClick={show} onBlur={() => setOpen(false)} onChange={(e) => { setQ(e.target.value); setOpen(true); setHi(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); if (open) setHi((h) => Math.min(h + 1, matches.length - 1)); else show(); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
            else if (e.key === 'Enter' && open && matches[hi]) { e.preventDefault(); pick(matches[hi].i); }
            else if (e.key === 'Escape') setOpen(false);
          }} />
        {open && (
          <div className="dropdown" role="listbox" ref={list} style={{ maxHeight: 320, overflowY: 'auto' }} onMouseDown={(e) => e.preventDefault()}>
            {matches.length === 0 && <div className="opt muted">No team matches “{q}”.</div>}
            {matches.map((t, k) => (
              <div key={t.i} role="option" aria-selected={t.i === value} className={'opt' + (k === hi ? ' hi' : '')} onClick={(e) => { e.preventDefault(); pick(t.i); }} onMouseEnter={() => setHi(k)}>
                <span>{t.isMe ? <b>{t.name} (you)</b> : t.name}</span>
              </div>
            ))}
          </div>
        )}
      </span>
    </label>
  );
}
