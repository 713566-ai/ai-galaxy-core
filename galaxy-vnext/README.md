# Galaxy Core v1.0 (`galaxy-vnext`)

Изолированное новое ядро в отдельной структуре. Legacy-серверы V136/V137/V138 не запускаются и не импортируются в runtime.

## Запуск (Termux)

```bash
cd ~/projects/ai-galaxy-core/galaxy-vnext
node tests/run-tests.js

# Режим записи: токен обязателен
GALAXY_API_TOKEN=local-secret GALAXY_DATA_DIR=./data node api/server.js

# Только чтение (без токена): GET доступны, POST /api/command отклоняется
GALAXY_READ_ONLY=1 GALAXY_DATA_DIR=./data node api/server.js
```

По умолчанию API слушает `http://127.0.0.1:8787`.

Переменные окружения:
- `GALAXY_HOST` (по умолчанию `127.0.0.1`), `GALAXY_PORT` (по умолчанию `8787`)
- `GALAXY_DATA_DIR` (по умолчанию `./data` внутри `galaxy-vnext`)
- `GALAXY_SEED`, `GALAXY_WORLD_ID`, `GALAXY_TICK_STEP_MS`
- `GALAXY_API_TOKEN` — обязателен для режима записи; отображает клиента на роль `operator` (`sourceKind: api`, `scopes: []`)
- `GALAXY_ADMIN_TOKEN` (опционально) — роль `admin` (`scopes: ['admin:commands']`)
- `GALAXY_SYSTEM_TOKEN` (опционально) — роль `system` (`scopes: ['system:tick']`)
- `GALAXY_READ_ONLY=1` — безопасный запуск без токена (только GET)

Клиент передаёт **только** `x-galaxy-token`. Роль, `source`, `command class`, `priorityClass` и `scopes` назначаются исключительно сервером по таблице токенов; заголовки/поля `x-galaxy-role`, `x-galaxy-scopes`, `class`, `priorityClass`, `actor` от клиента игнорируются. При отсутствии `GALAXY_API_TOKEN` сервер отказывается запускаться в режиме записи (`auth.token_required`), а ядро не принимает команды без явного `authContext`.

Тик через локальный CLI (system-процесс; требует, чтобы API-сервер был остановлен, т.к. `kernel.lock` гарантирует одного writer'а):
```bash
GALAXY_DATA_DIR=./data node tick.js
```

Тик через API (требуется `GALAXY_SYSTEM_TOKEN`):
```bash
curl -X POST http://127.0.0.1:8787/api/command \
  -H 'content-type: application/json' \
  -H 'x-galaxy-token: <GALAXY_SYSTEM_TOKEN>' \
  -d '{"commandId":"cmd_tick_1","type":"system.advance_tick","expectedTick":0,"payload":{}}'
```

## Endpoints

- `GET /api/health` (включая `writeEnabled`)
- `GET /api/state` (включая `storageMeta.scheduler`)
- `GET /api/events?afterSeq=0&limit=100`
- `GET /api/agents`, `GET /api/empires`
- `POST /api/command` (требует токен и режим записи)

Пример команды:
```bash
curl -X POST http://127.0.0.1:8787/api/command \
  -H 'content-type: application/json' \
  -H 'x-galaxy-token: local-secret' \
  -d '{"commandId":"cmd_civ_1","type":"civilization.create","payload":{"civilizationId":"civ1","name":"Civ One"}}'
```

Поддерживаемые типы команд: `civilization.create`, `empire.create`, `agent.create`, `agent.set_goal`, `empire.set_policy`, `relation.set`, `economy.trade`, `tech.research`, `sim.noop`, `system.advance_tick`.

## Архитектура

- `kernel/kernel.js` — единственный владелец `WorldState`; все изменения через `proposeCommand`/`applyNext` (или `submitCommand`/`tick`) и транзакции фиксации.
- `domain/worldState.js`, `domain/worldBuilder.js` — каноническое состояние, хеши, relation helpers, инициализация мира.
- `rng/rng.js` — детерминированный `xoshiro128**` + `splitmix32`, потоки RNG и восстанавливаемое состояние.
- `clock/` — дискретное sim-time (`tick`, `tickStepMs`, `simTimeMs`).
- `commands/registry.js`, `commands/commandQueue.js` — валидация/авторизация команд и детерминированный WDRR-планировщик.
- `events/eventBus.js` — `EventEnvelope` с последовательными `seq` и `eventCanonicalHash`.
- `persistence/persistence.js`, `kernel/recovery.js` — WAL `S0`–`S8`, atomic snapshot, events JSONL, восстановление roll-forward/rollback, компактизация.
- `api/server.js` — локальный HTTP API без внешних зависимостей.
- `adapters/legacyAdapters.js` — безопасные конвертеры legacy-форм (без импорта серверов).
- `tests/run-tests.js` — полный набор тестов (Phase 1 + Phase 2).

## Phase 2 hardening

- **WDRR**: веса `system:4, admin:2, operator:2, agent:1, user:1`, квант 1024 байта, стоимость `ceil(bytes/quantum)`, пустые очереди сбрасывают deficit, защита от голодания, состояние `storageMeta.scheduler` восстанавливается после перезапуска, без wall-clock.
- **WAL crash-матрица `S0`–`S8`**: controlled fault injection для `TX-ENQUEUE`, `TX-APPLY`, `TX-COMPACTION`; после каждого сбоя проверяются состояние, `seq`, domain hash, `eventCanonicalHash` и отсутствие повторного применения команд. Компактизация заменяет event log при живом journal (`onAfterS7`), поэтому сбой замены восстанавливается.
- **Storage safety**: `ENOSPC`/`fsync`/`rename`/частичный JSONL/повреждённый journal/второй writer (`kernel.lock` + in-process fencing); при ошибке хранения команда не подтверждается.
- **Android/Termux budgets**: реальные размеры snapshot/journal/event log/queue/idempotency измерены на предельном состоянии мира (см. `tests/phase2-android-limits.js`), лимиты не отсекают допустимое состояние.

## Известные ограничения

- Нет LLM-интеграции и внешней мультипроцессной оркестрации; авторизация локальная по токенам окружения.
- `WorldState` хранится целиком в JSON-снапшоте; при дальнейшем росте мира потребуется инкрементальное хранение.
- `fsync` каталога выполняется best-effort (на Android/Termux может не поддерживаться).


## Galaxy Network (GAL-NET)

Standalone network runtime (independent of `SimulationKernel`):

```bash
# Local discovery / encrypted peer transport
node run-network.js

# Bind all local interfaces and advertise a reachable public endpoint.
# Seed nodes are JSON objects with host and UDP port.
GALAXY_NET_HOST=0.0.0.0 \
GALAXY_NET_PUBLIC_HOST=<public-ip-or-dns> \
GALAXY_NET_PORT=4100 \
GALAXY_NET_SEEDS='[{"host":"seed.example.net","port":4100}]' \
GALAXY_NET_LAN_DISCOVERY=1 \
node run-network.js
```

Network data is stored under `~/.ai-galaxy/network/` by default:
`node-identity.json` and `node-registry.json`. Override the directory with
`GALAXY_NET_DATA_DIR`. `GALAXY_NET_REFRESH_MS` controls periodic discovery;
`GALAXY_NET_CAPABILITIES` and `GALAXY_NET_LEGACY_PEERS` accept JSON arrays.
`GALAXY_NET_STUN_SERVERS` optionally accepts up to eight RFC 5389 IPv4 STUN
endpoints, for example `'[{"host":"stun.example.net","port":3478}]'`;
`GALAXY_NET_STUN_REFRESH_MS` controls refresh (default 300000 ms). STUN uses
the same bound UDP socket and publishes the mapped endpoint inside the signed
node advertisement. Peers verify the signature, exchange the candidate through
signed referrals and probe it alongside other endpoints. This is not full
ICE/TURN: candidate-pair nomination, consent freshness and restart handling
remain outstanding. Run `npm run test:domain11-stun` for the
local UDP protocol test.
Set `GALAXY_NET_LAN_DISCOVERY=1` to enable UDP multicast discovery on the
local network; optionally override `GALAXY_NET_LAN_MULTICAST_ADDRESS` and
`GALAXY_NET_LAN_MULTICAST_PORT`. LAN multicast uses TTL 1 and is opt-in.

Discovery uses signed advertisements, configured rendezvous/seed nodes, bounded
signed peer referrals and dynamic topology gossip. Peers perform an authenticated
SecureChannel handshake before they are admitted to the persistent registry.
Rendezvous-observed UDP endpoints are used for simultaneous UDP hole-punch
attempts; set `GALAXY_NET_PUBLIC_HOST` when the node has a stable reachable
public address. Optional STUN Binding adds a signed server-reflexive candidate to endpoint
selection. Symmetric or restrictive NAT may still require TURN/relay support;
full ICE nomination and consent freshness are not yet implemented, and
universal NAT traversal is not claimed. VPN/TUN and Tor-like onion routing are
separate network modes and are not implemented by this discovery runtime.

Opaque relay forwarding can be enabled separately with
`GALAXY_NET_RELAY_ENABLED=1`. This requires
`GALAXY_NET_OWNER_PUBLIC_KEY_FILE` containing the node owner's public key;
the consent ledger defaults to `~/.ai-galaxy/network/node-consent.json` and
can be overridden with `GALAXY_NET_CONSENT_FILE`. The runtime loads the
owner-signed `mesh-relay` grant from that ledger. Without a valid grant, relay
forwarding remains default-deny and the node does not advertise
`relay-forwarding`. This is opaque forwarding, not onion routing or VPN.
