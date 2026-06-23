# Cocoon

Локальный семейный мессенджер с чатами, комнатами, контактами, ролями и голосовыми звонками.

## Запуск

Обычный запуск готовой сборки:

```bash
cd /Users/macbook/Documents/app
npm start
```

После запуска приложение будет доступно по адресу:

- `http://127.0.0.1:3001/`

Если нужно открыть с телефона в той же Wi-Fi сети, используйте IP вашего компьютера вместо `127.0.0.1`, например:

- `http://192.168.1.116:3001/`

## Режим разработки

Запуск клиента и сервера с автообновлением:

```bash
cd /Users/macbook/Documents/app
npm run dev
```

## Мобильная оболочка

Проект уже подготовлен под `Capacitor` и теперь умеет собираться как iPhone и Android приложение.

Что уже добавлено:

- [capacitor.config.ts](/Users/macbook/Documents/app/capacitor.config.ts)
- папка [ios](/Users/macbook/Documents/app/ios)
- папка [android](/Users/macbook/Documents/app/android)
- команды `mobile:*` в [package.json](/Users/macbook/Documents/app/package.json)

Основные команды:

```bash
cd /Users/macbook/Documents/app
npm run mobile:sync
npm run mobile:open:ios
npm run mobile:open:android
```

Если нужно запустить на устройстве:

```bash
cd /Users/macbook/Documents/app
npm run mobile:run:ios
npm run mobile:run:android
```

## Какой режим лучше использовать сейчас

Для семьи и тестов удобнее не вшивать backend внутрь приложения, а открывать уже поднятый сервер целиком через `CAP_SERVER_URL`. Тогда мобильная оболочка загружает твой существующий сайт внутри нативного контейнера и не ломает текущую авторизацию, сокеты и чаты.

Пример:

```bash
cd /Users/macbook/Documents/app
CAP_SERVER_URL=https://cocoon.example.com npm run mobile:sync
```

Для локальной сети на Android можно использовать и `http`, например:

```bash
cd /Users/macbook/Documents/app
CAP_SERVER_URL=http://192.168.1.116:3001 npm run mobile:sync
```

Важно:

- для iPhone лучше сразу использовать `HTTPS`
- для настоящих входящих звонков без открытия сайта позже всё равно понадобятся `push`, `CallKit` на iOS и системные call notifications на Android
- текущий шаг готовит мобильную оболочку и путь к TestFlight / internal testing, но не заменяет будущую нативную телефонию

## Следующий этап

После этой подготовки логичный порядок такой:

1. Поднять стабильный `HTTPS` сервер для семьи.
2. Собирать мобильную оболочку с `CAP_SERVER_URL=https://...`.
3. Добавить push-уведомления.
4. Добавить `CallKit` и Android incoming-call UI.
5. Раздавать семье через `TestFlight` и `APK`/internal testing.

## Push-основа уже добавлена

В проект уже встроена первая мобильная база для уведомлений:

- установлен `@capacitor/push-notifications`
- клиент регистрирует push-токен после входа в аккаунт
- сервер хранит токены устройств в SQLite в таблице `push_registrations`
- в настройках приложения показывается статус готовности мобильного устройства

Что ещё нужно сделать руками перед реальными push:

### iPhone

- открыть [ios](/Users/macbook/Documents/app/ios) в Xcode
- включить capability `Push Notifications`
- позже добавить `Background Modes` для удалённых уведомлений и VoIP, когда будем делать входящие звонки

### Android

- добавить `google-services.json` в `android/app/`
- создать Firebase проект для FCM

### После этого

- можно будет посылать обычные push-уведомления
- потом поверх них делать входящий звонок
- для iPhone это следующий шаг с `CallKit`
- для Android это следующий шаг с call-style incoming notifications

## Пересборка проекта

Если нужно сначала собрать проект заново:

```bash
cd /Users/macbook/Documents/app
npm run build
npm start
```

## Полезные команды

Запустить тесты:

```bash
cd /Users/macbook/Documents/app
npm test
```

Остановить сервер, если он запущен в текущем терминале:

```bash
Ctrl + C
```

## Защищённые звонки v2

Для локальной разработки звонки могут работать с dev `STUN`, но для сценария `семья + свой VPS` нужны собственные настройки `TURN/STUN` и защищённый транспорт.

Переменные окружения:

```bash
RTC_STUN_URLS=stun:stun.example.com:3478
RTC_TURN_URLS=turns:turn.example.com:5349?transport=tcp
RTC_TURN_USERNAME=cocoon
RTC_TURN_CREDENTIAL=strong-secret
RTC_REQUIRE_TLS=true
CALL_TECHNICAL_LOGS=false
```

Что это даёт:

- содержимое звонков не пишется в SQLite
- история звонков не сохраняется в чатах
- `SDP`, `ICE`, названия устройств и медиаданные не логируются
- сервер держит только краткоживущий `in-memory` state активного вызова
- при `RTC_REQUIRE_TLS=true` звонки доступны только через `HTTPS/WSS`

Для production рекомендуется:

- поднять собственный `coturn` на VPS
- пускать приложение через reverse proxy с `HTTPS` и `WSS`
- отключить лишние логи на `TURN`
- периодически ротировать `TURN`-секреты

Важно: приложение не обещает абсолютную анонимность. Сетевые метаданные, IP и следы на самом устройстве пользователя полностью не устраняются.
