// SSE-Parser für POST api/chat (fetch-Stream). Rein, ohne DOM – auch in node testbar.
// push(text) nimmt Stücke an und ruft onEvent(name, daten) für jedes vollständige Ereignis.
export function erstelleSSEParser(onEvent) {
  let buf = '';
  function block(raw) {
    let ev = 'message', data = '', hat = false;
    for (const l of raw.split(/\r?\n/)) {
      if (!l || l.startsWith(':')) continue;               // Kommentar (": ping")
      if (l.startsWith('event:')) ev = l.slice(6).trim();
      else if (l.startsWith('data:')) { data += (hat ? '\n' : '') + l.slice(5).replace(/^ /, ''); hat = true; }
    }
    if (!hat) return;
    let d = data;
    try { d = JSON.parse(data); } catch (e) { /* Rohtext durchreichen */ }
    onEvent(ev, d);
  }
  return {
    push(text) {
      buf += text;
      let m;
      while ((m = buf.match(/\r?\n\r?\n/))) {
        const raw = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        block(raw);
      }
    },
    ende() { if (buf.trim()) block(buf); buf = ''; },
  };
}

// Sätze aus einem wachsenden Antworttext herauslösen (für TTS Satz für Satz).
// Gibt {saetze, rest} zurück; ein Satz endet an . ! ? … oder Zeilenumbruch, gefolgt von Leerraum.
export function teileSaetze(text, minLaenge = 12) {
  const saetze = [];
  let start = 0;
  const re = /([.!?…]+["»“)]?)(\s+)|\n+/g;
  let m;
  while ((m = re.exec(text))) {
    const ende = m.index + (m[1] ? m[1].length : 0);
    const s = text.slice(start, ende).trim();
    if (s.length >= minLaenge || (m[0].includes('\n') && s)) { saetze.push(s); start = m.index + m[0].length; }
  }
  return { saetze, rest: text.slice(start) };
}

// Für Sprache aufräumen: Markdown-Zeichen raus
export const fuerSprache = (t) => String(t || '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
