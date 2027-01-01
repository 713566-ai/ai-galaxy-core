'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');

function mkTmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'galaxy-vnext-'));
}
function rmrf(dir) { fs.rmSync(dir, { recursive: true, force: true }); }

async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`PASS ${name} (${Date.now() - t0}ms)`);
    return { name, ok: true };
  } catch (e) {
    console.error(`FAIL ${name}`);
    console.error(e && e.stack ? e.stack : e);
    return { name, ok: false, error: e };
  }
}

function opAuth() { return { role: 'operator', sourceKind: 'api', sourceId: 'test', tokenId: 't', scopes: [] }; }
function adminAuth() { return { role: 'admin', sourceKind: 'api', sourceId: 'test', tokenId: 'a', scopes: ['admin:commands'] }; }
function sysAuth() { return { role: 'system', sourceKind: 'system', sourceId: 'test', tokenId: 'sys', scopes: ['system:tick'] }; }
function agentAuth() { return { role: 'agent', sourceKind: 'agent', sourceId: 'test', tokenId: 'ag', scopes: [] }; }
function userAuth() { return { role: 'user', sourceKind: 'api', sourceId: 'test', tokenId: 'u', scopes: [] }; }

module.exports = { fs, path, os, assert, mkTmp, rmrf, test, opAuth, adminAuth, sysAuth, agentAuth, userAuth };
