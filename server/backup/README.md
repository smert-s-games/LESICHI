# LESICHI · резервные копии на Windows

Изолированная дополнительная копия схем `public`, `lesichi_internal` и `lesichi_telegram`. Архив формируется в потоке из pg_dump в age. В каталоге остаются только зашифрованный файл и его SHA-256. В коде нет отправки копий, удаления старых архивов или записи в БД.

Не заменяет резервирование Supabase. Для восстановления всего проекта отдельно нужны Auth, роли, расширения, миграции, секреты функций и файлы Storage. Убедитесь, что у проекта есть доступные точки восстановления и независимые копии объектов хранилища.

## Настройка

1. Сначала используйте staging. Установите Python 3.11+, клиентские утилиты PostgreSQL той же основной версии, что и сервер, и [age](https://github.com/FiloSottile/age/releases). Проверьте происхождение утилит. Выберите отдельную учётную запись Windows без прав администратора.
2. Создайте закрытые каталоги вне репозитория и веб-корня для конфигурации и архивов. В свойствах NTFS отключите наследование прав, оставьте доступ только учётной записи задания и доверенным администраторам. Защитите и сам скрипт от подмены. Не используйте синхронизируемые папки.
3. На отдельном доверенном устройстве создайте ключ командой `age-keygen -o E:\keys\lesichi-staging.txt`. Сохраните закрытый ключ и его резервный экземпляр вне сервера. На сервер перенесите только публичную строку `age1…`. Для production используйте другую пару.
4. Из настроек БД проекта сохраните корневой сертификат. Создайте закрытый текстовый файл `pgpass.conf` без BOM, одной строкой вида `db.krgpgsxpkdghlcccvcal.supabase.co:5432:postgres:postgres:ПАРОЛЬ`. Экранируйте двоеточие и обратную косую черту в пароле как `\:` и `\\`. Не используйте маски. Если нет IPv6, возьмите хост Session pooler из Connect, измените его в обоих файлах, а имя пользователя в pgpass на `postgres.krgpgsxpkdghlcccvcal`. Порт 5432, проверка TLS verify-full обязательна.
5. Сохраните локально `D:\Private\staging.json`, заменив пути и публичный ключ. Учетные данные базы в JSON не входят.

```json
{
  "project": "staging",
  "host": "db.krgpgsxpkdghlcccvcal.supabase.co",
  "destination": "D:/Archives/staging",
  "recipient": "age1...",
  "ca": "D:/Private/prod-ca-staging.crt",
  "passfile": "D:/Private/pgpass.conf",
  "age": "D:/Tools/age.exe",
  "pg_dump": "C:/Program Files/PostgreSQL/17/bin/pg_dump.exe",
  "pg_restore": "C:/Program Files/PostgreSQL/17/bin/pg_restore.exe"
}
```

## Проверки и расписание

Из папки скрипта в PowerShell. Первые две команды выполняются без сети. План проверяет пути и формат настроек, корректность ключа и подключения проверяет первая копия.

```powershell
python -B -m unittest -v test_backup
python backup.py plan D:\Private\staging.json
python backup.py backup D:\Private\staging.json
python backup.py check D:\Private\staging.json
```

После успешной проверки зарегистрируйте ежедневный запуск. Уточните абсолютные пути в командах. По умолчанию задание выполняется в сеансе текущего пользователя. На постоянно работающем сервере выберите в планировщике «Выполнять вне зависимости от регистрации пользователя» и введите данные служебной учётной записи в диалоге Windows. Время локальное.

```powershell
$python = (Get-Command python.exe).Source
$script = (Resolve-Path .\backup.py).Path
$cfg = 'D:\Private\staging.json'
$name = 'LESICHI-staging-backup'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 75)
foreach ($mode in 'backup','check') {
    $time = if ($mode -eq 'backup') { '02:00' } else { '03:30' }
    $action = New-ScheduledTaskAction -Execute $python -Argument ('"{0}" {1} "{2}"' -f $script,$mode,$cfg)
    $trigger = New-ScheduledTaskTrigger -Daily -At $time
    Register-ScheduledTask -TaskName "$name-$mode" -Action $action -Trigger $trigger -Settings $settings
}
Get-ScheduledTaskInfo -TaskName "$name-check"
```

Проверяйте LastRunTime и LastTaskResult обоих заданий ежедневно. Код 0 означает успех. Подключите контроль отсутствия запусков и ненулевых кодов к своему мониторингу. Команда check требует файл проекта не старше 26 часов с совпадающей суммой. Контрольная сумма выявляет повреждения, но не защищает от подмены обоих файлов. Следите за местом, храните независимый экземпляр в защищённом хранилище с запретом перезаписи. Срок хранения согласуйте отдельно.

## Контроль восстановления

На отдельном доверенном устройстве в течение 26 часов после создания первой копии и далее ежемесячно скопируйте пару файлов из архива, скрипт и только поля project, destination, age и pg_restore в локальный JSON с местными путями. Запустите без подключения к сети.

```powershell
python backup.py verify D:\Private\offline.json --identity E:\keys\lesichi-staging.txt
```

Команда проверяет последнюю копию, расшифровывает в памяти и передаёт поток pg_restore для разбора всего архива с выводом в NUL. Она не исполняет SQL.

Для полноценной репетиции создайте одноразовую изолированную копию совместимой среды Supabase с зависимостями и соответствующим состоянием Auth. Отключите исходящую сеть, cron, вебхуки, отправку Telegram и платежи. Восстанавливайте только доверенный архив в чистые целевые схемы, проверьте ошибки и зависимости. Сверьте количество строк и связи профилей, встреч, записей, пакетов и оплат, проверьте доступы и инварианты баланса. Запишите дату UTC, имя копии, результат, длительность и отклонения без персональных данных. Удалите тестовую среду после проверки.

Только после репетиции создайте отдельную конфигурацию и задания для `production` с идентификатором `jmwzomkmxxridgtixdvb`, своими сертификатом, pgpass, каталогом и ключом. Не направляйте восстановление в рабочую или общую тестовую БД.
