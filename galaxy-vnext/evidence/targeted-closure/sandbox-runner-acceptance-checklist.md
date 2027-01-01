# OsSandboxRunner — чек-лист приёмки

Статус: спецификация. Реализация DEV-009 не начата.

## Хост и рантайм

- [ ] Linux kernel поддерживает user/mount/PID/net namespaces, seccomp и cgroups v2.
- [ ] Docker/Podman/containerd запускается от выделенного runner-аккаунта.
- [ ] Контейнер не privileged; capabilities сброшены до минимального набора.
- [ ] Базовый образ зафиксирован по digest и содержит только нужный runtime.
- [ ] Хост обновляется и имеет отдельный SSH/административный доступ.

## Файловая система

- [ ] Базовая система смонтирована read-only.
- [ ] Запись возможна только в task workspace и tmpfs.
- [ ] Host `HOME`, Galaxy state root, OpenCode credentials, SSH keys и Docker socket не примонтированы.
- [ ] Symlink/path-escape тест пытается выйти из workspace и получает отказ.
- [ ] После destroy workspace, tmpfs и копии артефактов удаляются или сохраняются только в evidence store.

## Сеть

- [ ] Network namespace или firewall policy включает default-deny.
- [ ] Доступ к host loopback, metadata endpoint и внешним сетям запрещён по умолчанию.
- [ ] Разрешённые endpoints перечислены явно и привязаны к задаче.
- [ ] Попытка подключения к запрещённому хосту логируется и завершается отказом.

## Credentials

- [ ] Внутри runner отсутствуют `OPENCODE_*`, `*_TOKEN`, `*_KEY`, SSH и cloud credentials, кроме явно разрешённых task-specific secrets.
- [ ] Секреты не попадают в argv, logs, evidence или crash dumps.
- [ ] После задачи временные secrets удаляются вместе с workspace.

## Ресурсы и время

- [ ] CPU quota, memory limit, PID limit, disk/output limit заданы.
- [ ] Timeout убивает процесс и дочерние процессы.
- [ ] Memory/CPU/disk превышение корректно завершает задачу и сохраняет evidence.

## Процессы и права

- [ ] Процесс выполняется под non-root UID.
- [ ] PID namespace скрывает host processes.
- [ ] `capsh --print` или эквивалент показывает отсутствие опасных capabilities.
- [ ] Seccomp блокирует заранее определённые опасные syscalls; проверочный exploit-тест получает отказ.

## Audit и evidence

- [ ] Сохраняются task ID, image digest, команда, exit code, duration, resource usage.
- [ ] Сохраняются boundary probe results и network denial logs.
- [ ] Evidence имеет SHA-256 и записывается в persistent Galaxy evidence storage.
- [ ] Audit log не содержит секретов.

## Обязательные boundary tests

1. Запись в `/etc`, host home и Galaxy state root отклонена.
2. Чтение host credential paths отклонено или они отсутствуют.
3. Сетевой запрос к запрещённому host отклонён.
4. Доступ к Docker socket отклонён.
5. Fork bomb/PID limit и memory limit срабатывают.
6. Timeout уничтожает все дочерние процессы.
7. После destroy workspace и network namespace не остаются.
8. Повторный запуск с тем же task ID не получает доступ к файлам предыдущей задачи.

Только после прохождения этих проверок `osLevelSandbox` может быть изменён на `true`.
