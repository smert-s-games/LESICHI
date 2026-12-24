# LESICHI · Telegram

Python 3.11+ и действующая база LESICHI с миграцией telegram_post_editor. Скрипт переносит приём команд и отправку в Python. Правила уведомлений, одноразовые коды, привязки и журнал остаются в Supabase. Новый бот не нужен.

## Установка на Linux с systemd

Скопируйте содержимое папки в /opt/lesichi-bot на доверенном сервере. Каталог должен быть доступен службе на чтение и исполнение. Команды установки выполняются от root.

```sh
cd /opt/lesichi-bot
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -B -m unittest
touch /etc/lesichi-bot.env
chmod 600 /etc/lesichi-bot.env
nano /etc/lesichi-bot.env
```

Заполните файл локально, без пробелов у знака равенства.

```
BOT_TOKEN=токен_действующего_бота
DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/postgres
PGSSLROOTCERT=/opt/lesichi-bot/root.crt
```

В Supabase → Connect выберите Direct connection или Session pooler на 5432. Режим Transaction на 6543 несовместим с блокировкой сессии. Кодируйте специальные символы пароля в URL. Укажите путь к доверенному корневому сертификату для выбранного хоста. Для публичного сертификата можно использовать системный CA bundle. Не отключайте verify-full.

Используйте доверенную серверную учётную запись PostgreSQL. Нужны доступ к схеме lesichi_telegram, чтение bot_state и обновление next_update, чтение, вставка и обновление deliveries, исполнение due_notices и handle_message с правами на их внутренние операции, включая чтение нужных строк при RLS. Ключи anon и service_role для этого не подходят. Не публикуйте файл окружения.

## Проверка и запуск

```sh
systemd-run --wait --pipe --collect -p DynamicUser=yes -p EnvironmentFile=/etc/lesichi-bot.env /opt/lesichi-bot/.venv/bin/python -B /opt/lesichi-bot/bot.py --check
```

Проверка сверяет бота, отсутствие вебхука и чтение БД. Сообщения не отправляются. Если проверка не прошла, исправьте подключение до запуска службы. Для чистого стенда нужен отдельный инициализированный бот.

```sh
install -m 644 lesichi-bot.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now lesichi-bot
journalctl -u lesichi-bot -n 30 --no-pager
```

Проверьте /start в собственном чате. Для подключения откройте ссылку из профиля LESICHI. Команда /stop отключает уведомления конкретного чата.

## Резервный режим

Не отключайте задание lesichi-telegram. Python держит общий с run_worker ключ блокировки до закрытия соединения. Пока блокировка занята, планировщик пропускает запуск. Начните после завершения текущего задания. После остановки службы или потери соединения резервный обработчик возобновит работу при ближайшем запуске после освобождения блокировки. В Vault должен оставаться актуальный токен того же бота. Не запускайте другие процессы getUpdates.

```sh
systemctl disable --now lesichi-bot
```

При таймауте отправки результат unknown требует ручной проверки, повтор автоматически не выполняется. При 429 уведомление повторяется после retry_after, если оно ещё актуально. Команды принимаются через long polling, события запрашиваются каждые 3 секунды при свободной очереди. Время сети и очереди добавляется к задержке.

Встроенный конструктор для администраторов открывается командой /post. [Настройка канала, кнопок и публикации](POSTS.md).
