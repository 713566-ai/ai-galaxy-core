'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const OUTPUT_PATH = process.env.DOMAIN5_DISCOVERY_OUTPUT || null;
const OLLAMA_URL = process.env.GALAXY_OLLAMA_URL || 'http://127.0.0.1:11434';

function checksum(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function commandPresence(name, args) {
  const result = spawnSync(name, args, { encoding: 'utf8', timeout: 15000, shell: false });
  return {
    executable: name,
    available: !result.error,
    exitCode: result.status,
    errorCode: result.error && result.error.code || null,
    version: result.status === 0 ? String(result.stdout || '').trim().split(/\r?\n/)[0].slice(0, 120) : null,
  };
}

async function safeOllamaProbe() {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const tagsResponse = await fetch(`${OLLAMA_URL}/api/tags`, { signal: controller.signal });
    const tagsText = await tagsResponse.text();
    let tags = null;
    try { tags = JSON.parse(tagsText); } catch (_) {}
    const models = Array.isArray(tags && tags.models)
      ? tags.models.map((model) => ({
        name: model.name,
        size: model.size,
        modifiedAt: model.modified_at,
        family: model.details && model.details.family,
        parameterSize: model.details && model.details.parameter_size,
        quantization: model.details && model.details.quantization_level,
      })) : [];
    let showCapabilities = null;
    if (models.length) {
      const showResponse = await fetch(`${OLLAMA_URL}/api/show`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ model: models[0].name }),
      });
      if (showResponse.ok) {
        const show = await showResponse.json();
        showCapabilities = Array.isArray(show.capabilities) ? show.capabilities : [];
      }
    }
    const probeStarted = Date.now();
    const chatResponse = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: models.length ? models[0].name : 'qwen3:4b',
        stream: false,
        think: false,
        messages: [{ role: 'user', content: 'Reply with only: OK' }],
        options: { num_predict: 4, temperature: 0 },
      }),
    });
    const chatText = await chatResponse.text();
    let chat = null;
    try { chat = JSON.parse(chatText); } catch (_) {}
    const content = chat && chat.message && typeof chat.message.content === 'string'
      ? chat.message.content : null;
    return {
      tags: {
        httpStatus: tagsResponse.status,
        modelCount: models.length,
        models,
      },
      show: {
        model: models.length ? models[0].name : null,
        capabilities: showCapabilities,
      },
      chatProbe: {
        timestamp: new Date().toISOString(),
        httpStatus: chatResponse.status,
        latencyMs: Date.now() - probeStarted,
        contentPresent: typeof content === 'string' && content.trim().length > 0,
        contentBytes: content === null ? null : Buffer.byteLength(content, 'utf8'),
        contentSha256: content === null ? null : crypto.createHash('sha256').update(content).digest('hex'),
        done: chat ? chat.done === true : null,
        doneReason: chat && typeof chat.done_reason === 'string' ? chat.done_reason : null,
        evalCount: chat && typeof chat.eval_count === 'number' ? chat.eval_count : null,
      },
      totalMs: Date.now() - started,
    };
  } catch (error) {
    return {
      timestamp: new Date().toISOString(),
      error: {
        name: error && error.name || null,
        code: error && error.code || null,
        message: String(error && error.message || error).slice(0, 300),
        aborted: controller.signal.aborted,
      },
      totalMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const accountRoots = [
    path.join(os.homedir(), '.local/share/galaxy/opencode-accounts'),
    path.join(os.homedir(), '.local/share/ai-galaxy/engineering/state/opencode-accounts'),
  ].map((root) => {
    const registryPath = path.join(root, 'accounts.json');
    const item = {
      root,
      exists: fs.existsSync(root),
      registryExists: fs.existsSync(registryPath),
      accountCount: null,
      checksumValid: null,
      profileDirectories: [],
      accounts: [],
    };
    if (item.registryExists) {
      try {
        const saved = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
        const { checksum: savedChecksum, ...body } = saved;
        item.accountCount = Array.isArray(saved.accounts) ? saved.accounts.length : null;
        item.checksumValid = typeof savedChecksum === 'string' && savedChecksum === checksum(body);
        item.accounts = (saved.accounts || []).map((account) => ({
          accountRef: account.accountRef,
          providerId: account.providerId,
          serviceProfileId: account.serviceProfileId,
          authStatus: account.authStatus,
          serviceStatus: account.serviceStatus,
          availableModelCount: Array.isArray(account.availableModels) ? account.availableModels.length : 0,
        }));
      } catch (error) {
        item.error = String(error && error.code || error && error.name || 'registry_read_error');
      }
    }
    if (item.exists) {
      item.profileDirectories = fs.readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory()).map((entry) => entry.name).slice(0, 50);
    }
    return item;
  });

  let ollamaUrl = { present: false };
  try {
    const url = new URL(OLLAMA_URL);
    ollamaUrl = {
      present: true,
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || null,
      isLoopback: ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname),
      hasCredentials: Boolean(url.username || url.password),
      hasQuery: Boolean(url.search),
    };
  } catch (_) {
    ollamaUrl = { present: true, validUrl: false };
  }

  const mechanisms = {
    opencode: commandPresence('opencode', ['--version']),
    ollama: commandPresence('ollama', ['--version']),
    node: commandPresence('node', ['--version']),
  };
  const ollama = await safeOllamaProbe();
  const profileCount = accountRoots.reduce((sum, root) => sum + (root.accountCount || 0), 0);
  const profileDirectories = accountRoots.flatMap((root) => root.profileDirectories || []);
  const realInferenceAvailable = Boolean(
    ollama &&
    ollama.tags && ollama.tags.httpStatus === 200 &&
    ollama.chatProbe && ollama.chatProbe.httpStatus === 200 &&
    ollama.chatProbe.contentPresent === true,
  );
  const report = {
    timestamp: new Date().toISOString(),
    accountRoots,
    profilesFound: profileCount,
    profileDirectoriesFound: profileDirectories,
    localMechanisms: mechanisms,
    ollamaUrl,
    ollama,
    realInferenceAvailable,
    checkedSources: [
      ...accountRoots.map((root) => root.root),
      'local loopback Ollama HTTP endpoint /api/tags, /api/show, /api/chat',
      'local executables opencode, ollama, node',
      'global OpenCode auth metadata is external and is not an isolated Galaxy profile; not used',
    ],
  };
  const json = JSON.stringify(report, null, 2);
  if (OUTPUT_PATH) {
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    fs.writeFileSync(OUTPUT_PATH, json, { mode: 0o600 });
  }
  console.log(json);
  if (!realInferenceAvailable) process.exitCode = 2;
}

main().catch((error) => {
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
