import fs from 'node:fs';
import { file } from './paths.js';

/**
 * User settings in `config.json`. Only the dashboard (and the owner's own editor) writes it: no MCP tool and no
 * agent command can change it, because the agent is blocked from the data directory.
 */
export function readConfig() {
  try {
    const parsed = JSON.parse(fs.readFileSync(file('config.json'), 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeConfig(patch) {
  const next = { ...readConfig(), ...patch };
  const f = file('config.json');
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, f);
  return next;
}

/** On unless the owner explicitly turned it off. A broken or missing file therefore keeps redaction on. */
export function isRedactionOn() {
  return readConfig().redactOutput !== false;
}
