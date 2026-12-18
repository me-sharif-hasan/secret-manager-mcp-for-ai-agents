import { spawnSync } from 'node:child_process';

/**
 * cmd.exe runs the registry value HKCU\Software\Microsoft\Command Processor\AutoRun at the start of every window.
 * Other tools live there too (Clink, which gives cmd its suggestions, installs itself in that value), so we must
 * never replace it: we add our script to it, and take only our script out again.
 */
const KEY = 'HKCU\\Software\\Microsoft\\Command Processor';
const SEP = ' & ';

const quoted = (script) => `"${script}"`;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The AutoRun value and its registry type from `reg query` output, or null when it is not set. */
export function parseRegQuery(stdout) {
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const m = /^\s+AutoRun\s+(REG_[A-Z_]+)\s+(.*?)\s*$/i.exec(line);
    if (m) return { type: m[1].toUpperCase(), value: m[2] };
  }
  return null;
}

/** Our script as the value should have it: appended to whatever is already there, once. */
export function withEntry(existing, script) {
  const current = (existing || '').trim();
  if (!current) return quoted(script);
  if (hasEntry(current, script)) return current;
  return `${current}${SEP}${quoted(script)}`;
}

export function hasEntry(value, script) {
  return new RegExp(`"?${escapeRe(script)}"?`, 'i').test(value || '');
}

/** The value with our script (and its joining `&`) taken out; everything else is left exactly as it was. */
export function withoutEntry(existing, script) {
  const ours = `"?${escapeRe(script)}"?`;
  let v = existing || '';
  v = v.replace(new RegExp(`\\s*&\\s*${ours}`, 'ig'), ''); // "... & ours"
  v = v.replace(new RegExp(`${ours}\\s*&\\s*`, 'ig'), ''); // "ours & ..."
  v = v.replace(new RegExp(ours, 'ig'), ''); // ours alone
  return v.trim();
}

function read(run) {
  const r = run('reg', ['query', KEY, '/v', 'AutoRun'], { encoding: 'utf8' });
  return r.status === 0 ? parseRegQuery(r.stdout) : null;
}

function write(run, value, type) {
  return run('reg', ['add', KEY, '/v', 'AutoRun', '/t', type || 'REG_SZ', '/d', value, '/f'], { encoding: 'utf8' });
}

/** Adds our script to AutoRun without disturbing what is there. Returns { status, previous }. */
export function installAutoRun(script, run = spawnSync) {
  const current = read(run);
  const next = withEntry(current?.value, script);
  if (current && next === current.value) return { status: 'unchanged', previous: current.value };
  const r = write(run, next, current?.type);
  if (r.status !== 0) return { status: 'failed', error: `${r.stderr || r.error || ''}`.trim(), previous: current?.value ?? null };
  return { status: current?.value ? 'added to existing' : 'added', previous: current?.value ?? null };
}

/** Takes our script out of AutoRun. The value is deleted only when nothing else is left in it. */
export function removeAutoRun(script, run = spawnSync) {
  const current = read(run);
  if (!current || !hasEntry(current.value, script)) return { status: 'absent' };
  const rest = withoutEntry(current.value, script);
  const r = rest
    ? write(run, rest, current.type)
    : run('reg', ['delete', KEY, '/v', 'AutoRun', '/f'], { encoding: 'utf8' });
  return r.status === 0 ? { status: rest ? 'removed, others kept' : 'removed', remaining: rest } : { status: 'failed', error: `${r.stderr || r.error || ''}`.trim() };
}
