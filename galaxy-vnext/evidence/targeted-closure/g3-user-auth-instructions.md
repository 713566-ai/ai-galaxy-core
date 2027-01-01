# G3 — Первая изолированная сертификация: GitHub Copilot

Статус: **ожидает действия пользователя**. Интерактивный login агент не выполняет. Секреты в чат не выводить.

## 1. Что используется

- Provider ID: `github-copilot`
- Auth type: OAuth device/browser flow
- CLI: `opencode` v2.6.7
- Galaxy AccountManager root:

```text
/data/data/com.termux/files/home/.local/share/ai-galaxy/engineering/state/opencode-accounts
```

`--standalone` запускает приватный server вместо background service. Он **не является** механизмом изоляции credentials. Изоляцию задают переменные `HOME`, `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `OPENCODE_DB`, `TMPDIR`.

## 2. Создать профиль Galaxy

В интерактивном Termux-терминале из каталога `galaxy-vnext/` выполните:

```bash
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
      authStatus: account.authStatus,
      serviceStatus: account.serviceStatus
    }, null, 2));
  } finally {
    await manager.close();
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
NODE
```

Сохраните выведенные `accountRef` и `serviceProfileId`. Это создаст реальный pending-профиль, но не выполнит OAuth login.

## 3. Войти в изолированный профиль

Подставьте `SERVICE_PROFILE_ID`:

```bash
ROOT="/data/data/com.termux/files/home/.local/share/ai-galaxy/engineering/state/opencode-accounts"
PROFILE_ROOT="$ROOT/SERVICE_PROFILE_ID"

export HOME="$PROFILE_ROOT/home"
export XDG_CONFIG_HOME="$PROFILE_ROOT/config"
export XDG_DATA_HOME="$PROFILE_ROOT/data"
export XDG_STATE_HOME="$PROFILE_ROOT/state"
export OPENCODE_DB="$PROFILE_ROOT/opencode.db"
export TMPDIR="$PROFILE_ROOT/tmp"
export OPENCODE_SERVER_PASSWORD="$(cat "$PROFILE_ROOT/service-password")"

mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$TMPDIR"
opencode auth login github-copilot --standalone
```

Если CLI спросит deployment type, выберите **GitHub.com**. Следуйте device-code инструкции и подтвердите доступ в браузере.

Альтернатива через Galaxy API после создания профиля:

```bash
# Только в интерактивном TTY; используйте существующий GALAXY_ENGINEERING_API_TOKEN.
curl -sS -X POST "http://127.0.0.1:40529/accounts/ACCOUNT_REF/auth" \
  -H "Authorization: Bearer $GALAXY_ENGINEERING_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{}'
```

Если API вернёт `interactive_terminal_required`, используйте прямой CLI-способ выше в Termux.

## 4. После авторизации

Не печатайте token, содержимое `opencode.db`, `auth.json` или service-password.

Выполните проверки из `g3-post-auth-verification.json`. Минимально:

```bash
# В том же изолированном env:
opencode auth list --format json --standalone
opencode models --standalone | grep '^github-copilot/' | head
```

Затем обновите Galaxy registry:

```bash
curl -sS "http://127.0.0.1:40529/accounts" \
  -H "Authorization: Bearer $GALAXY_ENGINEERING_API_TOKEN"
```

Ожидается:

- `authStatus: "connected"`;
- `serviceStatus: "available"`;
- `providerId: "github-copilot"`;
- непустой `availableModels`;
- `binding(...)` не возвращает `null`.

## 5. Признаки неуспеха

- `authStatus: "pending"` или `"disconnected"` после завершения OAuth;
- `serviceStatus: "unavailable"`;
- `opencode auth list` в изолированном env не показывает `github-copilot`;
- `opencode models` не показывает `github-copilot/...`;
- `OPENCODE_DB` указывает не на профиль, а на глобальный `~/.local/share/opencode/opencode.db`;
- появились symlink на глобальные credentials;
- Galaxy `binding()` возвращает `null`.

В этом случае G3 остаётся `IMPLEMENTED, NOT VERIFIED`; фиктивный connected-статус не создаётся.
