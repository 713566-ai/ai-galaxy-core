# G3 — точная инструкция для пользователя: GitHub Copilot isolated profile

Выполняйте в интерактивном Termux-терминале. Токены и секреты в чат не вставляйте.

Выбранный provider: **`github-copilot`**.  
Auth flow: **OAuth device/browser flow**.  
CLI: OpenCode `v2.6.7`.

## Шаг 1. Создать профиль Galaxy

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

Сохраните `accountRef` и `serviceProfileId`.

## Шаг 2. Настроить изолированное окружение

Подставьте `SERVICE_PROFILE_ID`:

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

Значения переменных:

| Переменная | Значение |
|---|---|
| `HOME` | `$PROFILE_ROOT/home` |
| `XDG_CONFIG_HOME` | `$PROFILE_ROOT/config` |
| `XDG_DATA_HOME` | `$PROFILE_ROOT/data` |
| `XDG_STATE_HOME` | `$PROFILE_ROOT/state` |
| `OPENCODE_DB` | `$PROFILE_ROOT/opencode.db` |
| `TMPDIR` | `$PROFILE_ROOT/tmp` |

`--standalone` означает приватный server OpenCode, а не изоляцию credentials. Изоляцию задают перечисленные пути.

## Шаг 3. Выполнить OAuth login

```bash
opencode auth login github-copilot --standalone
```

Если CLI спросит deployment type, выберите **GitHub.com**. Откройте показанный URL, введите user code и подтвердите доступ GitHub Copilot.

## Шаг 4. Проверить авторизацию и модели в изолированном env

Оставаясь в том же shell с экспортированными переменными:

```bash
opencode auth list --format json --standalone
opencode models --standalone | grep '^github-copilot/' | head -20
```

Ожидается:

- в `auth list` есть `github-copilot` с OAuth connection;
- `models` выводит строки вида `github-copilot/<model>`.

## Шаг 5. Обновить Galaxy AccountManager

В отдельном обычном shell, где доступен engineering API token:

```bash
export GALAXY_ENGINEERING_API_BASE="${GALAXY_ENGINEERING_API_BASE:-http://127.0.0.1:40529}"

curl -sS "$GALAXY_ENGINEERING_API_BASE/accounts" \
  -H "Authorization: Bearer $GALAXY_ENGINEERING_API_TOKEN"
```

Или из каталога `galaxy-vnext/`:

```bash
node - <<'NODE'
const { createOpenCodeAccountManager } = require('./agents/engineering/openCodeAccountManager');
const root = '/data/data/com.termux/files/home/.local/share/ai-galaxy/engineering/state/opencode-accounts';
(async () => {
  const manager = createOpenCodeAccountManager({ root });
  try {
    const accounts = await manager.refresh();
    console.log(JSON.stringify(accounts.filter(a => a.providerId === 'github-copilot'), null, 2));
  } finally {
    await manager.close();
  }
})().catch((error) => { console.error(error.message); process.exitCode = 1; });
NODE
```

## Признаки успеха

В публичном account JSON:

```text
providerId: "github-copilot"
authStatus: "connected"
serviceStatus: "available"
availableModels: непустой массив github-copilot/...
```

`accountManager.binding(accountRef, modelId)` должен вернуть binding, а `serviceForBinding(binding)` — `apiBaseUrl`, `env` и owned service.

## Признаки неуспеха

- `authStatus: "pending"` или `"disconnected"` после OAuth;
- `serviceStatus: "unavailable"`;
- изолированный `auth list` не содержит `github-copilot`;
- `opencode models` не показывает `github-copilot/...`;
- `OPENCODE_DB` указывает на глобальный `~/.local/share/opencode/opencode.db`;
- `binding()` возвращает `null`.

## Проверка утечки credentials без вывода секретов

```bash
# 1. DB находится внутри профиля
test "$(realpath "$OPENCODE_DB")" = "$PROFILE_ROOT/opencode.db" && echo DB_PATH_OK

# 2. Нет symlink на глобальные credentials
find "$PROFILE_ROOT" -type l -ls

# 3. Глобальный auth-файл не должен копироваться в evidence
test ! -e "$PROFILE_ROOT/auth.json" || echo "auth.json present; inspect path metadata only"

# 4. В отчёты сохранять только provider/model/status/path, без token/key/password
env | grep -E '^(HOME|XDG_|OPENCODE_DB|TMPDIR)=' | sed "s#$PROFILE_ROOT#<PROFILE_ROOT>#g"
```

Не выполняйте `opencode auth export` и не печатайте содержимое `opencode.db`, `auth.json`, token’ов или `service-password`.
