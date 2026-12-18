import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRegQuery, withEntry, withoutEntry, hasEntry, installAutoRun, removeAutoRun } from '../src/shell/autorun.js';

const OURS = 'C:\\Users\\Sharif Hasan\\.secretmgr\\autorun.cmd';
const CLINK = '"C:\\Program Files (x86)\\clink\\clink.bat" inject --autorun';

/** A registry that holds one AutoRun value and records every call, answering like reg.exe. */
function fakeRegistry(initial) {
  const reg = { value: initial ?? null, calls: [] };
  reg.run = (_cmd, args) => {
    reg.calls.push(args);
    if (args[0] === 'query') {
      return reg.value === null
        ? { status: 1, stdout: '', stderr: 'ERROR: The system was unable to find the specified registry key or value.' }
        : { status: 0, stdout: `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Command Processor\r\n    AutoRun    ${reg.value.type}    ${reg.value.data}\r\n\r\n`, stderr: '' };
    }
    if (args[0] === 'add') {
      reg.value = { type: args[args.indexOf('/t') + 1], data: args[args.indexOf('/d') + 1] };
      return { status: 0, stdout: '', stderr: '' };
    }
    if (args[0] === 'delete') {
      reg.value = null;
      return { status: 0, stdout: '', stderr: '' };
    }
    throw new Error(`unexpected ${args}`);
  };
  return reg;
}

test('parseRegQuery reads the value and its type, spaces and quotes included', () => {
  const out = `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Command Processor\r\n    AutoRun    REG_EXPAND_SZ    ${CLINK}\r\n`;
  assert.deepEqual(parseRegQuery(out), { type: 'REG_EXPAND_SZ', value: CLINK });
  assert.equal(parseRegQuery(''), null);
  assert.equal(parseRegQuery('ERROR: not found'), null);
});

test('nothing there: the value is just our script', () => {
  assert.equal(withEntry(undefined, OURS), `"${OURS}"`);
  assert.equal(withEntry('   ', OURS), `"${OURS}"`);
});

test('Clink is there: ours is added after it, Clink untouched', () => {
  assert.equal(withEntry(CLINK, OURS), `${CLINK} & "${OURS}"`);
});

test('adding twice changes nothing', () => {
  const once = withEntry(CLINK, OURS);
  assert.equal(withEntry(once, OURS), once);
  assert.equal(withEntry(`"${OURS}"`, OURS), `"${OURS}"`);
  assert.equal(hasEntry(once.toLowerCase(), OURS), true, 'registry paths are case-insensitive');
});

test('removal takes only ours out, whichever position it is in', () => {
  assert.equal(withoutEntry(`${CLINK} & "${OURS}"`, OURS), CLINK);
  assert.equal(withoutEntry(`"${OURS}" & ${CLINK}`, OURS), CLINK);
  assert.equal(withoutEntry(`${CLINK} & "${OURS}" & echo hi`, OURS), `${CLINK} & echo hi`);
  assert.equal(withoutEntry(`"${OURS}"`, OURS), '');
  assert.equal(withoutEntry(CLINK, OURS), CLINK);
});

test('install on top of Clink keeps Clink and the registry type; a second install writes nothing', () => {
  const reg = fakeRegistry({ type: 'REG_EXPAND_SZ', data: CLINK });
  assert.equal(installAutoRun(OURS, reg.run).status, 'added to existing');
  assert.deepEqual(reg.value, { type: 'REG_EXPAND_SZ', data: `${CLINK} & "${OURS}"` });
  const writes = reg.calls.filter((a) => a[0] === 'add').length;
  assert.equal(installAutoRun(OURS, reg.run).status, 'unchanged');
  assert.equal(reg.calls.filter((a) => a[0] === 'add').length, writes, 'no second write');
});

test('install with no AutoRun value creates it', () => {
  const reg = fakeRegistry(null);
  assert.equal(installAutoRun(OURS, reg.run).status, 'added');
  assert.deepEqual(reg.value, { type: 'REG_SZ', data: `"${OURS}"` });
});

test('uninstall keeps Clink; deletes the value only when nothing else is left', () => {
  const both = fakeRegistry({ type: 'REG_SZ', data: `${CLINK} & "${OURS}"` });
  assert.equal(removeAutoRun(OURS, both.run).status, 'removed, others kept');
  assert.deepEqual(both.value, { type: 'REG_SZ', data: CLINK });
  assert.equal(both.calls.some((a) => a[0] === 'delete'), false);

  const alone = fakeRegistry({ type: 'REG_SZ', data: `"${OURS}"` });
  assert.equal(removeAutoRun(OURS, alone.run).status, 'removed');
  assert.equal(alone.value, null);

  const clinkOnly = fakeRegistry({ type: 'REG_SZ', data: CLINK });
  assert.equal(removeAutoRun(OURS, clinkOnly.run).status, 'absent');
  assert.deepEqual(clinkOnly.value, { type: 'REG_SZ', data: CLINK }, 'someone else\'s value is never touched');
  assert.equal(removeAutoRun(OURS, fakeRegistry(null).run).status, 'absent');
});

test('a failed registry write is reported, not hidden', () => {
  const run = (_c, args) => (args[0] === 'query' ? { status: 1, stdout: '' } : { status: 1, stderr: 'ERROR: Access is denied.' });
  const r = installAutoRun(OURS, run);
  assert.equal(r.status, 'failed');
  assert.match(r.error, /Access is denied/);
});
