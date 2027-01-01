# G3 — First Isolated Provider Certification: GitHub Copilot

- **Purpose:** Provide the exact user-action procedure for G3 first-provider certification using one provider (`github-copilot`) with isolated Galaxy profile environment, post-auth checks, success/failure signs and credential-leakage verification. This document does not run login.
- **Date:** 2027-01-01
- **Source data:** `evidence/domain5-closure/domain5-discovery-evidence.json` (discovery timestamp 2027-01-01T02:05:42.784Z; profilesFound=0); installed OpenCode CLI `opencode v2.6.7`; Galaxy account manager root `/data/data/com.termux/files/home/.local/share/ai-galaxy/engineering/state/opencode-accounts`; read-only historical reference `evidence/targeted-closure/g3-user-instructions-exact.md`.
- **Related sources:** `evidence/domain5-closure/g3-first-provider-selection.json`, `g3-post-auth-verification.json`, `account-switching-trace.json`, `domain5-discovery-evidence.json`.
- **Evidentiary status:** `USER_ACTION_REQUIRED` — provider selected and procedure ready; interactive login was not launched; no isolated profile exists yet (profilesFound=0).
- **SHA-256:** `234dea6a43e7ed8612f83f588eff9fc341caf79f8c39ce0f47f2e84f42f489ba` (SHA-256 over this document with this metadata line removed; full-file SHA-256 is recorded in evidence/persistent-storage-manifest.v8.json)

## 1. Scope and non-action boundary

The selected provider is **`github-copilot`** using **OAuth device/browser flow**. Run the interactive login steps only yourself in an interactive Termux terminal. Do not paste tokens, passwords, cookies, `opencode.db` contents or `auth export` output into chat or evidence files. This agent did not run login and did not create fake credentials or profiles.

## 2. Create the isolated Galaxy profile (pending)

From `galaxy-vnext/`:

```bash
cd /data/data/com.termux/files/home/projects/ai-galaxy-core/galaxy-vnext
node - <<'NODE'
const { createOpenCodeAccountManager } = require('./agents/engineering/openCodeAccountManager');
const root = '/data/data/com.termux/files/home/.local/share/ai-galaxy/engineering/state/opencode-accounts';
(async () => {
  const manager = createOpenCodeAccountManager({ root });
  try {
    const account = await manager.createProfile({ providerId: 'github-copilot' });
    console.log(JSON.stringify({
      accountRef: account.accountRef,
      serviceProfileId: account.serviceProfileId,
      providerId: account.providerId,
      authStatus: account.authStatus,
      serviceStatus: account.serviceStatus
    }, null, 2));
  } finally {
    await manager.close();
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
NODE
```

Save `accountRef` and `serviceProfileId`. Creating the pending profile is not authentication.

## 3. Configure isolated profile environment

```bash
ROOT="/data/data/com.termux/files/home/.local/share/ai-galaxy/engineering/state/opencode-accounts"
SERVICE_PROFILE_ID="ocp_..."
PROFILE_ROOT="$ROOT/$SERVICE_PROFILE_ID"

export HOME="$PROFILE_ROOT/home"
export XDG_CONFIG_HOME="$PROFILE_ROOT/config"
export XDG_DATA_HOME="$PROFILE_ROOT/data"
export XDG_STATE_HOME="$PROFILE_ROOT/state"
export OPENCODE_DB="$PROFILE_ROOT/opencode.db"
export TMPDIR="$PROFILE_ROOT/tmp"
export OPENCODE_SERVER_PASSWORD="$(cat "$PROFILE_ROOT/service-password")"
mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$TMPDIR"
```

`--standalone` starts a private OpenCode server; it is **not** credential isolation. Isolation is defined by the profile-scoped `HOME`, XDG directories, `OPENCODE_DB`, `TMPDIR` and profile-owned service password. Never print `OPENCODE_SERVER_PASSWORD`.

## 4. Run interactive OAuth login (user action; agent must not run)

```bash
opencode auth login github-copilot --standalone
```

If prompted for deployment type choose **GitHub.com**. Follow the device/browser OAuth prompt and confirm GitHub Copilot access.

## 5. Post-auth verification

In the same isolated shell:

```bash
opencode auth list --format json --standalone
opencode models --standalone | grep '^github-copilot/' | head -20
```

Then refresh Galaxy AccountManager using existing engineering API token or accountManager.refresh(), and verify:

- `providerId: "github-copilot"`
- `authStatus: "connected"`
- `serviceStatus: "available"`
- non-empty `availableModels` with `github-copilot/...`
- `accountManager.binding(accountRef, modelId)` returns non-null and `serviceForBinding(binding)` returns profile env, loopback `apiBaseUrl` and owned service
- profile path containment: `realpath "$OPENCODE_DB"` equals `$PROFILE_ROOT/opencode.db`; no symlink escapes

## 6. Success and failure signs

Success: isolated auth list shows github-copilot; isolated model discovery shows at least one github-copilot model; Galaxy refresh shows connected/available; binding/serviceForBinding succeed; no credential escapes.

Failure: authStatus remains pending/disconnected after OAuth; serviceStatus unavailable; isolated auth/model list lacks github-copilot; `OPENCODE_DB` resolves to global `~/.local/share/opencode/opencode.db`; symlink escape or copied global `auth.json`; `binding()` returns null. In failure keep G3 `USER_ACTION_REQUIRED`/not certified; do not fabricate connected status.

## 7. Credential-leakage check without printing secrets

```bash
test "$(realpath "$OPENCODE_DB")" = "$PROFILE_ROOT/opencode.db" && echo DB_PATH_OK
find "$PROFILE_ROOT" -type l -ls
test ! -e "$PROFILE_ROOT/auth.json" || echo "auth.json present; inspect metadata only"
env | grep -E '^(HOME|XDG_|OPENCODE_DB|TMPDIR)=' | sed "s#$PROFILE_ROOT#<PROFILE_ROOT>#g"
```

Do not run `opencode auth export` and do not print `opencode.db`, `auth.json`, tokens or `service-password`. Evidence may contain only provider/model IDs, accountRef, serviceProfileId, statuses, path-containment results, redacted auth method/type and timestamps.
