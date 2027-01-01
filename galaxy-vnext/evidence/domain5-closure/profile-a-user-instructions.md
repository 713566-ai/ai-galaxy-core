# Profile A Creation and Authentication Instructions — GitHub Copilot

- **Purpose:** Provide the isolation-confirmed user procedure to create and authenticate only Galaxy profile A with provider `github-copilot`. Stage 1 prepared this procedure after factually confirming OpenCode auth storage isolation; this run did not create profile A, did not run OAuth, did not create profile B, did not switch A→B and did not create a v9 manifest.
- **Date:** 2027-01-01
- **Source data:** `evidence/domain5-closure/profile-a-isolation-confirmation.json` (`isolationConfirmed: true`); `evidence/domain5-closure/g3-first-provider-selection.json` (selected provider `github-copilot`); `agents/engineering/openCodeAccountManager.js`; installed OpenCode CLI `opencode v2.6.7`; read-only prior procedure `evidence/domain5-closure/g3-user-auth-instructions.md`.
- **Related sources:** `evidence/domain5-closure/profile-a-isolation-confirmation.json`, `profile-a-creation-process.json`, `g3-first-provider-selection.json`, `g3-post-auth-verification.json`, `domain5-discovery-evidence.json`.
- **Evidentiary status:** `USER_ACTION_REQUIRED` — procedure ready; profile A does not exist yet and interactive user OAuth is required.
- **SHA-256:** `e320aa356f896ddcad87092954324a88f058827bc7a80546a0bbdc1371a9584c` (SHA-256 over this document with this metadata line removed; full-file SHA-256 may be verified separately; v9 manifest is not created in this Stage 1 run)

## 1. Confirmed isolation basis

Isolation is confirmed factually for OpenCode v2.6.7, not merely assumed from different directories:

- OpenCode stores provider credentials in the SQLite `credential` table of the database selected by `OPENCODE_DB` (or the profile data directory's default `opencode.db`). `auth list`, `auth export/import` and the server `/api/credential` routes use that database.
- In the profile environment, `OPENCODE_DB="$PROFILE_ROOT/opencode.db"` and `XDG_DATA_HOME="$PROFILE_ROOT/data"`; the legacy `auth.json` path resolves to `$PROFILE_ROOT/data/opencode/auth.json`, still inside the profile.
- No OS keyring/keytar/libsecret/safeStorage credential storage was found for OpenCode provider auth.
- A non-OAuth isolated probe with this profile-style environment resolved all paths under the probe root, created its own SQLite DB at the `OPENCODE_DB` path with a `credential` table, and returned `[]` from `opencode auth list --format json --standalone` while the host global DB metadata contained credentials.
- `--standalone` alone is not credential isolation. Isolation comes from the profile-scoped `HOME`, `XDG_*`, `OPENCODE_DB`, `TMPDIR` and profile-owned `OPENCODE_SERVER_PASSWORD` being applied to both the managed service and the CLI.

Detailed source/probe evidence and SHA-256 are in `evidence/domain5-closure/profile-a-isolation-confirmation.json`.

## 2. Create the pending profile A (not authentication)

From `galaxy-vnext/`, run:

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

Save the real `accountRef` and `serviceProfileId`. Do not invent or edit these identifiers. Creating the pending profile is not authentication.

## 3. Configure and verify the isolated profile environment

Use the real `serviceProfileId` returned above (do not paste shell `#` comments if copying line by line):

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

Never print `OPENCODE_SERVER_PASSWORD` or the contents of `service-password`. Before login, verify isolation:

```bash
test "$(realpath "$OPENCODE_DB")" = "$PROFILE_ROOT/opencode.db" && echo DB_PATH_OK
opencode debug paths
opencode auth list --format json --standalone
```

Expected before login: `DB_PATH_OK`; `home`, `data`, `config`, `state`, `tmp`, `log`, `repos` and `db` all point inside `$PROFILE_ROOT`; `auth list` returns `[]`. `XDG_CACHE_HOME` may be left unset because OpenCode then uses `$PROFILE_ROOT/home/.cache/opencode`.

## 4. Run interactive OAuth login (user action only)

Run this yourself in an interactive Termux terminal. The agent must not run it:

```bash
opencode auth login github-copilot --standalone
```

If prompted for deployment type, choose **GitHub.com**. Follow the device/browser OAuth prompt and confirm GitHub Copilot access. Do not paste tokens, cookies, codes, passwords, `auth.json`, `opencode.db` contents or `opencode auth export` output into chat or evidence files.

## 5. Post-auth verification

In the same isolated shell:

```bash
test "$(realpath "$OPENCODE_DB")" = "$PROFILE_ROOT/opencode.db" && echo DB_PATH_OK
test -f "$PROFILE_ROOT/opencode.db" && echo DB_FILE_OK
find "$PROFILE_ROOT" -type l -ls
opencode auth list --format json --standalone
opencode models --standalone | grep '^github-copilot/' | head -20
```

Optionally check credential metadata without reading secret values:

```bash
python3 - <<'PY'
import os, sqlite3
p = os.environ['OPENCODE_DB']
con = sqlite3.connect(f'file:{p}?mode=ro', uri=True)
print('credential_rows=', con.execute('SELECT COUNT(*) FROM credential').fetchone()[0])
print('active_credential_rows=', con.execute('SELECT COUNT(*) FROM credential WHERE active = 1').fetchone()[0])
print('session_rows=', con.execute('SELECT COUNT(*) FROM session_v2').fetchone()[0])
con.close()
PY
```

Do not query or print the `value` column. Then refresh Galaxy AccountManager using the existing engineering API token or `accountManager.refresh()` and verify:

- `providerId: "github-copilot"`
- `authStatus: "connected"`
- `serviceStatus: "available"`
- non-empty `availableModels` with `github-copilot/...` entries
- `accountManager.binding(accountRef, modelId)` returns non-null and `serviceForBinding(binding)` returns profile env, loopback `apiBaseUrl` and the profile-owned service
- the managed service starts with the profile env and remains loopback-only

## 6. Success and failure signs

**Success:** profile DB exists at `$PROFILE_ROOT/opencode.db`; `OPENCODE_DB` resolves inside `PROFILE_ROOT`; at least one active credential row exists in the profile DB; isolated `auth list` shows `github-copilot`; isolated model discovery lists at least one `github-copilot/...` model; Galaxy refresh reports `connected` / `available` with non-empty models; binding and `serviceForBinding` succeed; no symlink escapes or credential leaks.

**Failure:** `authStatus` remains `pending`, `disconnected` or `error` after OAuth; `serviceStatus` is unavailable; isolated `auth list` lacks `github-copilot`; `OPENCODE_DB` resolves to host global `~/.local/share/opencode/opencode.db` or any path outside `PROFILE_ROOT`; credentials appear in host global DB instead of profile DB; symlink points outside `PROFILE_ROOT`; global `auth.json`/`opencode.db` was copied into the profile; `binding()` returns null. On failure keep G3/profile A `USER_ACTION_REQUIRED` / not certified and do not fabricate connected status.

## 7. Credential-leakage check (no secret printing)

```bash
test "$(realpath "$OPENCODE_DB")" = "$PROFILE_ROOT/opencode.db" && echo DB_PATH_OK
find "$PROFILE_ROOT" -type l -ls
env | grep -E '^(HOME|XDG_|OPENCODE_DB|TMPDIR)=' | sed "s#$PROFILE_ROOT#<PROFILE_ROOT>#g"
```

- Never run `opencode auth export` for profile A evidence.
- Never print `$OPENCODE_SERVER_PASSWORD`, `service-password`, tokens, cookies, `auth.json` contents, `opencode.db` contents or the `credential.value` column.
- Evidence may contain only provider/model IDs, `accountRef`, `serviceProfileId`, statuses, path-containment results, metadata row counts and timestamps.
- Do not copy host global auth storage into the profile and do not point `OPENCODE_DB` or `XDG_*` at host directories.

## 8. Stage 1 boundary

This procedure covers profile A only. It does not instruct creating profile B, performing A→B switching, refreshing post-switch sessions, running live inference, creating a v9 manifest, changing protected evidence/statuses, or committing/pushing. Those remain for later authorized runs after the user completes profile A OAuth.
