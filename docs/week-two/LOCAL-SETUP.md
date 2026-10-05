# Local Setup and Runbook

Step-by-step guide to run all of SmartFleet (Weeks 1 and 2) on a developer machine. Commands are for **Windows PowerShell**; bash notes appear where they differ. Run everything from the repository root (the folder that contains `services` and `packages`).

What you will run:

| Component | Port | Started by |
|---|---|---|
| PostgreSQL + PostGIS (`smartfleet-postgres`) | host 5433 | Docker Compose |
| Redis (`smartfleet-redis`) | 6379 | Docker Compose |
| Kafka, single node (`smartfleet-kafka`) | 127.0.0.1:9092 | Docker Compose |
| api-gateway | 3000 | `scripts/dev.ps1` |
| user-service | 3001 | `scripts/dev.ps1` |
| restaurant-service | 3002 | `scripts/dev.ps1` |
| order-service | 3003 | `scripts/dev.ps1` |
| delivery-service | 3004 | `scripts/dev.ps1` |
| notification-service | 3005 | `scripts/dev.ps1` |
| analytics-service | 3006 | `scripts/dev.ps1` |
| React app | 5173 | `pnpm dev:web` |

## 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Windows | 10 or 11 with PowerShell | |
| Node.js | 20 or 22 LTS | `node -v` |
| pnpm | 9 or newer (tested with 12) | `pnpm -v` |
| Docker Desktop | WSL2 backend, Compose v2, engine running | `docker --version` and `docker compose version` |
| Git | any recent | `git --version` |

**Memory (8 GB machines).** Everything runs on 8 GB if you cap Docker and use the low-memory launcher:

1. Limit WSL2 (Docker's VM). Create `%UserProfile%\.wslconfig`:

```powershell
$p = Join-Path $env:USERPROFILE '.wslconfig'
if (Test-Path $p) { Copy-Item $p "$p.bak" -Force }
[System.IO.File]::WriteAllText($p, "[wsl2]`nmemory=3GB`nswap=4GB`n", (New-Object System.Text.UTF8Encoding($false)))
wsl --shutdown
```

Then restart Docker Desktop and wait for "Engine running".

2. Start services with `scripts/dev.ps1` (built mode, `node dist/main`), and use watch mode only for the service you are editing (section 8).
3. Close extra browser tabs and editor windows. Check headroom with:

```powershell
(Get-Counter '\Memory\Available MBytes').CounterSamples.CookedValue
docker stats --no-stream
```

Windows "Free" memory ignores cache; look at **Available**. If Available stays under about 500 MB and disk activity is high, the machine is swapping.

## 2. Install dependencies

```powershell
pnpm install
```

**pnpm build approvals.** Prisma and argon2 run install scripts. pnpm 11 and newer require them to be approved with `allowBuilds` in `pnpm-workspace.yaml`; pnpm 9 and 10 use `onlyBuiltDependencies`. If install stops with `ERR_PNPM_IGNORED_BUILDS`, make sure the file contains:

```yaml
packages:
  - "apps/*"
  - "services/*"
  - "packages/*"

allowBuilds:
  "@prisma/client": true
  "@prisma/engines": true
  prisma: true
  argon2: true
```

(or run `pnpm approve-builds` and select all four packages). If Prisma or argon2 still complain, run `pnpm rebuild` once.

## 3. Create the `.env` file

The root `.env` holds every setting. It is git-ignored; `.env.example` is the template.

**PowerShell: generate secrets automatically** (does not overwrite an existing `.env`):

```powershell
if (Test-Path .env) { Write-Host '.env already exists - not overwriting'; return }

function New-Secret($n) { -join ((48..57) + (65..90) + (97..122) | Get-Random -Count $n | ForEach-Object { [char]$_ }) }
$pg  = New-Secret 24
$jwt = New-Secret 48
$adminPw = 'Admin12345'   # local development only
$demoPw  = 'Demo12345'    # local development only
$db = 'postgresql://smartfleet:' + $pg + '@localhost:5433'

$content = @"
NODE_ENV=development

POSTGRES_USER=smartfleet
POSTGRES_PASSWORD=${pg}
USER_DATABASE_URL=${db}/smartfleet_user
RESTAURANT_DATABASE_URL=${db}/smartfleet_restaurant
ORDER_DATABASE_URL=${db}/smartfleet_order
DELIVERY_DATABASE_URL=${db}/smartfleet_delivery
NOTIFICATION_DATABASE_URL=${db}/smartfleet_notification
ANALYTICS_DATABASE_URL=${db}/smartfleet_analytics

JWT_ACCESS_SECRET=${jwt}
JWT_ACCESS_TTL_SECONDS=900
REFRESH_TTL_DAYS=7

REDIS_URL=redis://localhost:6379
KAFKA_BROKERS=127.0.0.1:9092

GATEWAY_PORT=3000
USER_SERVICE_PORT=3001
RESTAURANT_SERVICE_PORT=3002
ORDER_SERVICE_PORT=3003
DELIVERY_SERVICE_PORT=3004
NOTIFICATION_SERVICE_PORT=3005
ANALYTICS_SERVICE_PORT=3006
USER_SERVICE_URL=http://localhost:3001
RESTAURANT_SERVICE_URL=http://localhost:3002
ORDER_SERVICE_URL=http://localhost:3003
DELIVERY_SERVICE_URL=http://localhost:3004
NOTIFICATION_SERVICE_URL=http://localhost:3005
ANALYTICS_SERVICE_URL=http://localhost:3006
CORS_ORIGIN=http://localhost:5173

ADMIN_EMAIL=admin@smartfleet.dev
ADMIN_PASSWORD=${adminPw}
SEED_PASSWORD=${demoPw}
"@

$utf8 = New-Object System.Text.UTF8Encoding($false)   # no BOM
$content = $content -replace "`r`n", "`n"
[System.IO.File]::WriteAllText((Join-Path (Get-Location).Path '.env'), $content, $utf8)
Write-Host '.env created'
```

**bash:** `cp .env.example .env`, then replace every `change_me...` value. The password inside every `*_DATABASE_URL` must equal `POSTGRES_PASSWORD`.

The demo passwords above are for local seed users only. Never reuse them anywhere real. Restart services after changing `.env`.

## 4. Start the infrastructure (PostgreSQL, Redis, Kafka)

```powershell
pnpm infra:up
```

Wait until the three containers are healthy (Kafka takes the longest, up to about a minute):

```powershell
for ($i = 0; $i -lt 60; $i++) {
  $s = docker inspect -f '{{.State.Health.Status}}' smartfleet-kafka 2>$null
  if ($s -eq 'healthy') { break }
  Start-Sleep -Seconds 3
}
docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

Create the Kafka topics (7 topics plus 7 dead-letter topics; safe to run again):

```powershell
.\infrastructure\kafka\create-topics.ps1
```

If PowerShell refuses to run the script: `powershell -ExecutionPolicy Bypass -File .\infrastructure\kafka\create-topics.ps1`.

Verify:

```powershell
docker exec smartfleet-postgres psql -U smartfleet -c '\l'
docker exec smartfleet-redis redis-cli ping
docker exec smartfleet-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list
```

Expected: six databases (`smartfleet_user`, `smartfleet_restaurant`, `smartfleet_order`, `smartfleet_delivery`, `smartfleet_notification`, `smartfleet_analytics`), `PONG`, and 14 topics (`order.created`, `order.created.dlq`, ...).

Notes:

- `init.sql` creates the databases only on the first start of an empty volume. If one is missing: `docker exec smartfleet-postgres psql -U smartfleet -c 'CREATE DATABASE smartfleet_delivery;'` (same for the others) or `docker compose down -v` and start again (this erases all data).
- Kafka has no data volume in development: **recreating** the container loses its messages; stopping and starting keeps them. After recreating, run the topics script again.
- Port 5433 on the host maps to 5432 in the container, to avoid clashing with a local PostgreSQL.

## 5. Build the shared packages

```powershell
pnpm --filter @smartfleet/common build
pnpm --filter @smartfleet/kafka build
```

Services import these from their compiled `dist/`, so build them before starting any service and again after changing them. (`scripts/dev.ps1 -Build` also does this.)

## 6. Create tables (migrations)

Migrations are committed in each service's `prisma/migrations` folder (including the hand-written CHECK constraints and the PostGIS extension), so on a fresh clone you only apply them:

```powershell
pnpm --filter user-service prisma:migrate
pnpm --filter restaurant-service prisma:migrate
pnpm --filter order-service prisma:migrate
pnpm --filter delivery-service prisma:migrate
pnpm --filter notification-service prisma:migrate
pnpm --filter analytics-service prisma:migrate
```

Each should end with `Your database is now in sync with your schema` and `Generated Prisma Client`. If Prisma asks for a migration name or reports a modified migration, stop and read the message (see section 14).

Never edit a migration after it was applied. To change a table, create a new migration. To add hand-written SQL (CHECK constraints), run `pnpm --filter <service> prisma:migrate --create-only --name <name>`, put the SQL in the new `migration.sql`, then run `prisma:migrate` again. If pnpm rejects the arguments, use `pnpm --filter <service> exec dotenv -e ../../.env -- prisma migrate dev --name <name>`.

## 7. Seed demo data

```powershell
pnpm --filter user-service seed
pnpm --filter restaurant-service seed
```

Expected: `Seeded 4 users`, and `Seeded 3 restaurants` (or `Restaurants already seeded, skipping`) followed by `PostGIS location set for ...`.

| Demo user | Email | Password (from `.env`) |
|---|---|---|
| Customer | `customer@smartfleet.dev` | `SEED_PASSWORD` (`Demo12345` with the script above) |
| Restaurant owner | `owner@smartfleet.dev` | `SEED_PASSWORD` |
| Driver | `driver@smartfleet.dev` | `SEED_PASSWORD` |
| Admin | `ADMIN_EMAIL` | `ADMIN_PASSWORD` (`Admin12345` with the script above) |

You can also register more customers, restaurant owners and delivery partners on the Register page.

## 8. Run everything

Unit tests first (optional, quick):

```powershell
pnpm --filter order-service test
```

Expected: 5 tests pass.

Start all seven backend processes (each in a minimized window) with the launcher:

```powershell
.\scripts\dev.ps1 -Build              # first time, and after pulling code: builds libs and services, then starts them
.\scripts\dev.ps1                     # later: start with the existing builds
.\scripts\dev.ps1 -Watch order-service   # light mode for all, watch mode only for the service you edit
.\scripts\dev.ps1 -Stop               # stop all seven
```

`-Build` takes a few minutes on an 8 GB machine. After starting, wait 40 to 60 seconds, then check:

```powershell
foreach ($p in 3000..3006) {
  try { $r = Invoke-RestMethod "http://localhost:$p/health"; Write-Host "port $p UP ($($r.data.service))" -ForegroundColor Green }
  catch { Write-Host "port $p DOWN" -ForegroundColor Red }
}
```

Expected: all seven `UP`. The notification, analytics and delivery windows should log `consumer "..." running on [...]`. While Kafka or the topics are not ready you will see `cannot start (...); retry in 15000ms`; that is the self-healing start loop and stops once Kafka is reachable.

bash: run `pnpm --filter <service> start:dev` for each service in its own terminal.

Frontend (separate terminal):

```powershell
pnpm dev:web
```

Open `http://localhost:5173`.

## 9. Smoke tests (API, Kafka, failure drills)

Paste the helper block once per PowerShell window; the sections below reuse it.

### 9.0 Helpers

```powershell
$base = 'http://localhost:3000/api'
$envVars = @{}
Get-Content .env | ForEach-Object { if ($_ -match '^\s*([^#=\s][^=]*)=(.*)$') { $envVars[$matches[1].Trim()] = $matches[2].Trim() } }

function Call($method, $path, $token = $null, $body = $null, $headers = @{}) {
  $h = @{ 'Content-Type' = 'application/json' }
  foreach ($k in $headers.Keys) { $h[$k] = $headers[$k] }
  if ($token) { $h['Authorization'] = "Bearer $token" }
  $req = @{ Method = $method; Uri = "$base$path"; Headers = $h }
  if ($null -ne $body) { $req['Body'] = ($body | ConvertTo-Json -Depth 10 -Compress) }
  try { return Invoke-RestMethod @req }
  catch {
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { return ($_.ErrorDetails.Message | ConvertFrom-Json) }
    throw
  }
}
function AuthCall($path, $body) {   # waits out the login rate limit instead of returning $null
  for ($i = 0; $i -lt 6; $i++) {
    $r = Call 'POST' $path $null $body
    if ($r.data.accessToken) { return $r.data.accessToken }
    if ($r.errorCode -eq 'TOO_MANY_REQUESTS') { Write-Host '  auth rate limit, waiting 15s...' -ForegroundColor Yellow; Start-Sleep -Seconds 15; continue }
    throw "auth failed: $($r.errorCode) $($r.message)"
  }
  throw 'still rate limited'
}
function Login($email, $pw) { AuthCall '/auth/login' @{ email = $email; password = $pw } }
function Show($label, $r) {
  if ($r.success) { Write-Host ("OK   {0}  -> status={1}" -f $label, $r.data.status) -ForegroundColor Green }
  else { Write-Host ("FAIL {0}  -> {1} {2}: {3}" -f $label, $r.statusCode, $r.errorCode, $r.message) -ForegroundColor Yellow }
}
function Sql($db, $query) { $query | docker exec -i smartfleet-postgres psql -U smartfleet -d $db -t -A }
function Kafka($tool, $argString) { Invoke-Expression "docker exec smartfleet-kafka /opt/kafka/bin/$tool $argString" }

$CT = Login 'customer@smartfleet.dev' $envVars['SEED_PASSWORD']
$OT = Login 'owner@smartfleet.dev'    $envVars['SEED_PASSWORD']
$AT = Login $envVars['ADMIN_EMAIL']   $envVars['ADMIN_PASSWORD']
$D1 = Login 'driver@smartfleet.dev'   $envVars['SEED_PASSWORD']
```

Do not run the rate-limit test (section 9.4) before other tests; it uses up the login limit (10 per minute).

### 9.1 Order flow, rules and expected failures

Lines marked `FAIL` with the code in brackets are **expected** (they prove the rules work).

```powershell
$rid  = (Call 'GET' '/restaurants?cuisine=north%20indian').data.items[0].id
$menu = (Call 'GET' "/restaurants/$rid/menu").data
$orderBody = @{
  items = @(@{ menuItemId = $menu[0].items[0].id; quantity = 2 }, @{ menuItemId = $menu[0].items[1].id; quantity = 1 })
  deliveryAddress = 'Sector 29, Gurugram'; deliveryLat = 28.4700; deliveryLng = 77.0400
}
$key = "demo-$(Get-Random)"
$o1 = Call 'POST' '/orders' $CT $orderBody @{ 'Idempotency-Key' = $key }
$o2 = Call 'POST' '/orders' $CT $orderBody @{ 'Idempotency-Key' = $key }
Show '1. create order' $o1
Write-Host ("     same Idempotency-Key twice -> same order id? {0}" -f ($o1.data.id -eq $o2.data.id))
$id = $o1.data.id

Show '2. accept BEFORE payment (expect 409 PAYMENT_REQUIRED)' (Call 'PATCH' "/orders/$id/status" $OT @{ status = 'CONFIRMED' })
Show '3. pay'                                                  (Call 'POST' "/orders/$id/pay" $CT @{ method = 'UPI' })
Show '4. pay again (expect 409 ALREADY_PAID)'                  (Call 'POST' "/orders/$id/pay" $CT @{ method = 'UPI' })
Show '5a. restaurant -> CONFIRMED'                             (Call 'PATCH' "/orders/$id/status" $OT @{ status = 'CONFIRMED' })
Show '6. invalid jump to DELIVERED (expect 409 INVALID_ORDER_TRANSITION)' (Call 'PATCH' "/orders/$id/status" $OT @{ status = 'DELIVERED' })
Show '7. customer tries restaurant action (expect 403 FORBIDDEN)'         (Call 'PATCH' "/orders/$id/status" $CT @{ status = 'PREPARING' })
Show '8. no token (expect 401 UNAUTHORIZED)'                              (Call 'GET' '/orders/my-orders')
```

Expected: steps 1, 3, 5a print `OK`; steps 2, 4, 6, 7, 8 print `FAIL` with exactly the bracketed codes; the two creates return the same id.

### 9.2 Kafka flow: delivery, notifications and analytics appear by themselves

Continue with the same order (it is `CONFIRMED` after step 5a):

```powershell
$did = ''
for ($i = 0; $i -lt 15 -and -not $did; $i++) {
  Start-Sleep -Seconds 2
  $did = ('' + (Sql 'smartfleet_delivery' "SELECT id FROM deliveries WHERE ""orderId"" = '$id';")).Trim()
}
if (-not $did) { throw 'delivery not created in 30 s - read the delivery-service window' }
Sql 'smartfleet_delivery' "SELECT id, status, ""customerId"" FROM deliveries WHERE ""orderId"" = '$id';"
Write-Host '--- outbox rows of this order (published?) ---'
Sql 'smartfleet_order' "SELECT topic, ""publishedAt"" IS NOT NULL AS published FROM outbox_events WHERE key = '$id' ORDER BY ""createdAt"";"

$null = Call 'PATCH' '/deliveries/partners/me/status' $D1 @{ status = 'AVAILABLE'; lat = 28.4600; lng = 77.0270 }
$acc = Call 'POST' "/deliveries/$did/accept" $D1 @{}
Write-Host "accept -> success=$($acc.success) status=$($acc.data.status) $($acc.errorCode)"
Start-Sleep -Seconds 5

(Call 'GET' '/notifications' $CT).data | Select-Object -First 6 title, body, type | Format-Table -AutoSize
(Call 'GET' '/notifications' $OT).data | Select-Object -First 4 title, type | Format-Table -AutoSize
(Call 'GET' '/admin/analytics?days=1' $AT).data.totals | Format-List
Kafka 'kafka-consumer-groups.sh' '--bootstrap-server localhost:9092 --describe --group delivery-service'
```

Expected: a `PENDING` delivery with the customer id; all outbox rows `published = t`; accept returns `ACCEPTED`; the customer sees Order placed, Payment received, Order accepted, Driver assigned; the owner sees New order and Order paid; analytics counters are above zero; consumer group lag is 0 where messages exist.

### 9.3 PostGIS and Redis checks

```powershell
Write-Host '--- restaurants within 3 km of Spice Route (expect Spice Route 0 m and Pizza Corner about 1900 m) ---'
(Call 'GET' '/restaurants?lat=28.4595&lng=77.0266&radiusKm=3').data.items | Select-Object name, @{n='meters';e={[math]::Round($_.distanceMeters)}} | Format-Table
Write-Host '--- cache: key exists after reading a menu ---'
$null = Call 'GET' "/restaurants/$rid/menu"
docker exec smartfleet-redis redis-cli KEYS 'menu:*'
docker exec smartfleet-redis redis-cli TTL "menu:$rid"
Write-Host '--- driver live location in Redis ---'
docker exec smartfleet-redis redis-cli KEYS 'driver:location:*'
```

### 9.4 Failure drills

Duplicate event (expect no change):

```powershell
$before = Sql 'smartfleet_delivery' "SELECT (SELECT count(*) FROM deliveries) || ' deliveries, ' || (SELECT count(*) FROM processed_events) || ' processed';"
$evt = (Sql 'smartfleet_order' "SELECT payload::text FROM outbox_events WHERE topic = 'order.confirmed' ORDER BY ""createdAt"" DESC LIMIT 1;").Trim()
($evt, $evt, $evt) | docker exec -i smartfleet-kafka /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic order.confirmed
Start-Sleep -Seconds 6
$after = Sql 'smartfleet_delivery' "SELECT (SELECT count(*) FROM deliveries) || ' deliveries, ' || (SELECT count(*) FROM processed_events) || ' processed';"
Write-Host "before: $before"; Write-Host "after : $after   (expect identical)"
```

Retry and dead-letter queue:

```powershell
'this is not json' | docker exec -i smartfleet-kafka /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic order.confirmed
$bad = @{ eventId = [guid]::NewGuid().ToString(); type = 'order.confirmed'; version = 1; occurredAt = (Get-Date).ToUniversalTime().ToString('o'); correlationId = 'dlq-test'
  payload = @{ orderId = 'dlq-test-order'; customerId = 'c'; restaurantId = 'r'; restaurantName = 'x'; pickupLat = $null; pickupLng = $null; dropLat = 1; dropLng = 1; deliveryAddress = 'x' } } | ConvertTo-Json -Compress -Depth 5
$bad | docker exec -i smartfleet-kafka /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic order.confirmed
$cancel = @{ eventId = [guid]::NewGuid().ToString(); type = 'order.cancelled'; version = 1; occurredAt = (Get-Date).ToUniversalTime().ToString('o'); correlationId = 'retry-test'
  payload = @{ orderId = 'no-such-order'; customerId = 'c'; restaurantOwnerId = 'o'; previousStatus = 'CONFIRMED'; cancelledByRole = 'ADMIN'; reason = $null } } | ConvertTo-Json -Compress -Depth 5
$cancel | docker exec -i smartfleet-kafka /opt/kafka/bin/kafka-console-producer.sh --bootstrap-server localhost:9092 --topic order.cancelled
Start-Sleep -Seconds 10
Kafka 'kafka-console-consumer.sh' '--bootstrap-server localhost:9092 --topic order.confirmed.dlq --from-beginning --timeout-ms 8000 --property print.headers=true'
Kafka 'kafka-console-consumer.sh' '--bootstrap-server localhost:9092 --topic order.cancelled.dlq --from-beginning --timeout-ms 8000 --property print.headers=true'
```

Expected: `order.confirmed.dlq` holds the garbage message once **per consumer group** (three copies, see `x-consumer-group`) and the missing-coordinates message (`x-attempts:1`); `order.cancelled.dlq` holds one message with `x-attempts:4`. A `TimeoutException` printed at the end of a console consumer only means "no more messages". These test events also add junk to notifications and analytics (see section 13 to clean).

Kafka outage (the outbox pattern):

```powershell
docker stop smartfleet-kafka
$o = Call 'POST' '/orders' $CT $orderBody @{ 'Idempotency-Key' = "down-$(Get-Random)" }
Write-Host "order created while Kafka is DOWN: success=$($o.success)"
Write-Host "unpublished outbox rows: $(Sql 'smartfleet_order' 'SELECT count(*) FROM outbox_events WHERE ""publishedAt"" IS NULL;')"
docker start smartfleet-kafka
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 5
  $n = (Sql 'smartfleet_order' 'SELECT count(*) FROM outbox_events WHERE "publishedAt" IS NULL;').Trim()
  Write-Host "  t+$($i*5)s unpublished=$n"
  if ($n -eq '0') { break }
}
```

Expected: the order is created, unpublished rises to at least 1, then returns to 0 within a minute after Kafka is back.

Login rate limit (run last, then wait one minute):

```powershell
1..12 | ForEach-Object { $r = Call 'POST' '/auth/login' $null @{ email = 'nobody@x.dev'; password = 'wrongpass' }; "{0,2}: {1} {2}" -f $_, $r.statusCode, $r.errorCode }
```

Expected: 10 times `401 INVALID_CREDENTIALS`, then `429 TOO_MANY_REQUESTS`.

## 10. Daily routine

| Task | Command |
|---|---|
| Start the day | Open Docker Desktop (wait for "Engine running") -> `pnpm infra:up` -> `.\scripts\dev.ps1` -> `pnpm dev:web` |
| Edit one service with live reload | `.\scripts\dev.ps1 -Stop`, then `.\scripts\dev.ps1 -Watch <service>` |
| Rebuild after pulling code | `.\scripts\dev.ps1 -Stop`, then `.\scripts\dev.ps1 -Build` |
| Stop services | `.\scripts\dev.ps1 -Stop` |
| Stop infrastructure (keeps data) | `pnpm infra:down` (Kafka loses its messages when the container is removed) |

## 11. Try the UI (all roles at once)

Tokens are kept in `sessionStorage`, so each browser **tab** has its own login. Open five tabs on `http://localhost:5173`:

1. **Customer** (`customer@smartfleet.dev`)
2. **Restaurant owner** (`owner@smartfleet.dev`)
3. **Driver A** (`driver@smartfleet.dev`)
4. **Driver B** (register a new account with the role "Delivery partner")
5. **Admin** (`ADMIN_EMAIL`)

Walkthrough:

1. **Customer, near me (PostGIS).** On the restaurant list switch on "Near me", keep 28.4595 / 77.0266 and radius 3 km: two restaurants with distances appear; 10 km shows three.
2. **Customer, order.** Open Spice Route, add items, Cart, "Place order and pay".
3. **Owner, notification and dashboard.** The Notifications link shows a badge (New order, Order paid). Dashboard: Accept, Start preparing, Mark ready.
4. **Admin, events.** Overview counters rise. Events tab: the order's outbox rows are published, and the Kafka table shows message counts per topic with DLQ counts.
5. **Drivers, the lock.** In both driver tabs press "Go online" (use different coordinates, for example 28.4600/77.0270 and 28.4650/77.0300). The delivery created by Kafka appears under "Available deliveries" in both. Press **Accept** in both as close together as you can: one succeeds; the other shows `DELIVERY_BEING_ACCEPTED` or `ALREADY_ASSIGNED`. For a guaranteed collision, use the 3-driver script in `WEEK-2.md` section 11 (test E).
6. **Customer, notifications.** The Notifications link shows Order placed, Payment received, Order accepted, Driver assigned.
7. **Admin, drivers and system.** Drivers tab: one partner is `BUSY`; run the nearby search. System tab: all 7 services up with latency.
8. **Kafka outage in the UI.** `docker stop smartfleet-kafka`, place another order as the customer (it works), watch Admin -> Events show "Unpublished: 1" in red and the Kafka table error, then `docker start smartfleet-kafka`: unpublished returns to 0 and the notification appears.

Until delivery pickup and completion exist (Week 3), finish an order as admin:

```powershell
$h = @{ Authorization = "Bearer $AT" }
$orders = (Invoke-RestMethod -Uri "$base/admin/orders?status=READY_FOR_PICKUP" -Headers $h).data.items
foreach ($o in $orders) {
  foreach ($s in 'PICKED_UP','OUT_FOR_DELIVERY','DELIVERED') {
    $r = Invoke-RestMethod -Method Patch -Uri "$base/orders/$($o.id)/status" -Headers $h -ContentType 'application/json' -Body (@{ status = $s } | ConvertTo-Json)
    Write-Host ("#{0} -> {1}" -f $o.id.Substring(0,8), $r.data.status)
  }
}
```

## 12. Useful commands

| Task | Command |
|---|---|
| Open psql on a database | `docker exec -it smartfleet-postgres psql -U smartfleet -d smartfleet_order` |
| Kafka topics | `docker exec smartfleet-kafka /opt/kafka/bin/kafka-topics.sh --bootstrap-server localhost:9092 --list` |
| Consumer group lag | `docker exec smartfleet-kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group delivery-service` |
| Read a topic | `docker exec smartfleet-kafka /opt/kafka/bin/kafka-console-consumer.sh --bootstrap-server localhost:9092 --topic order.created --from-beginning --timeout-ms 8000` |
| Redis keys | `docker exec smartfleet-redis redis-cli KEYS '*'` |
| Regenerate a Prisma client | `pnpm --filter <service> prisma:generate` |
| Rebuild shared packages | `pnpm --filter @smartfleet/common build` and `pnpm --filter @smartfleet/kafka build` |
| Inspect data visually | `pnpm --filter <service> exec dotenv -e ../../.env -- prisma studio` |

## 13. Reset and clean data

| Goal | How |
|---|---|
| Remove test events from the UI (notifications for users `c` and `o`, analytics counters) | `Sql 'smartfleet_notification' "DELETE FROM notifications WHERE ""userId"" IN ('c','o');"` and `Sql 'smartfleet_analytics' 'TRUNCATE daily_metrics, processed_events;'` (helpers from 9.0) |
| Clear Redis | `docker exec smartfleet-redis redis-cli FLUSHALL` (cache, counters, locations; nothing here is a source of truth) |
| Reset one database | `pnpm --filter <service> exec dotenv -e ../../.env -- prisma migrate reset --force` (then seed again if it is the user or restaurant database) |
| Wipe everything | `.\scripts\dev.ps1 -Stop`, `docker compose down -v`, `pnpm infra:up`, topics script, migrations (section 6), seeds (section 7) |

## 14. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `ERR_PNPM_IGNORED_BUILDS` | Add `allowBuilds` (pnpm 11+) or `onlyBuiltDependencies` (pnpm 9/10), or run `pnpm approve-builds` (section 2) |
| `failed to connect to the docker API` | Docker Desktop is not running (or restarted after a reboot): start it, wait for "Engine running", then `pnpm infra:up` |
| `P1001 Can't reach database server` | Postgres container is not running or not healthy yet; check `docker ps`; check the port in the URL matches the compose mapping (5433) |
| `P1000 Authentication failed` | Password in `*_DATABASE_URL` differs from `POSTGRES_PASSWORD`, or an old volume has another password: `docker compose down -v` |
| `database "smartfleet_x" does not exist` | `init.sql` did not run for it; create it with `CREATE DATABASE` (section 4) |
| `Migration ... was modified after it was applied` | A migration file was edited after applying. Do not edit applied migrations. For a throwaway database use `prisma migrate reset --force` |
| `constraint ... already exists` during migrate | A custom SQL block was added twice to one `migration.sql`; remove the duplicate, then reset that database |
| `Cannot find module '@smartfleet/common'` or `'@smartfleet/kafka'` | Build the shared packages (section 5) |
| `Cannot find module '../../generated/prisma'` | Run the migration or `prisma:generate` for that service |
| Services log `[BrokerPool] Closed connection` / `consumer ... cannot start (Closed connection)` | The broker is unreachable from the host. Check `KAFKA_LISTENERS` binds `0.0.0.0` for the client listener and `KAFKA_ADVERTISED_LISTENERS` is `127.0.0.1:9092`; check `KAFKA_BROKERS=127.0.0.1:9092`; recreate the container after changing compose |
| `This server does not host this topic-partition` | Topics do not exist (new Kafka container). Run `create-topics.ps1`; services recover on their own |
| `The group coordinator is not available` | Kafka just started; transient, disappears in seconds |
| `TimeoutException` printed by a console consumer | No (more) messages; not an error |
| Delivery not created after confirming | Read the delivery-service window. `no restaurant coordinates` = an order created before the coordinates field existed; create a new order |
| Outbox rows stay unpublished | Kafka down or unreachable; read the order-service window (`outbox relay failed ...`); they publish automatically once Kafka is back |
| `Cannot POST /login` through the gateway | The proxy path rewrite is wrong; `serviceProxy` must rebuild the path from `originalUrl` |
| Gateway returns `502 BAD_GATEWAY` | The target service is not running or crashed; read that service's window |
| `429 TOO_MANY_REQUESTS` | Login limit is 10 per minute per IP; wait one minute |
| Calling a service port directly returns 401 | By design: services need the gateway's identity headers; use port 3000 |
| Login returns `401 INVALID_CREDENTIALS` after re-seeding | Users seeded earlier keep their old password hash; reset the user database |
| Two roles in one browser overwrite each other | Use separate tabs (tokens are per tab in `sessionStorage`) or separate browser profiles |
| `EADDRINUSE` on a service port | An old process holds the port: `.\scripts\dev.ps1 -Stop` |
| Everything is slow, fans spin | Low memory: see section 1; use built mode, close apps, check `docker stats` |
| Red `generated/prisma` errors in the editor | Run `prisma:generate` / migrate for that service and restart the TypeScript server |
| Postgres image fails on Apple Silicon | Add `platform: linux/amd64` to the `postgres` service |

## 15. Git workflow

Branches: `main`, `develop`, `feature/*`, `fix/*`, `chore/*`. Use pull requests and conventional commits (`feat:`, `fix:`, `chore:`, `docs:`).

Check that secrets and generated files are ignored before committing:

```powershell
git check-ignore -v .env services/user-service/generated apps/frontend/node_modules
```

Suggested commits for Week 2:

```powershell
git add packages/kafka pnpm-lock.yaml
git commit -m "feat: add shared kafka library with envelope, publisher, consumer, outbox relay"
git add docker-compose.yml infrastructure .env.example
git commit -m "chore: add single-node kafka and topic creation script"
git add services/restaurant-service services/order-service
git commit -m "feat: publish order and payment events through a transactional outbox"
git add services/delivery-service
git commit -m "feat: create deliveries from order.confirmed with idempotent consumer, retry and dlq"
git add services/notification-service services/analytics-service
git commit -m "feat: add notification and analytics services consuming kafka events"
git add services/api-gateway scripts
git commit -m "feat: route notifications and analytics and add low-memory dev launcher"
git add docs
git commit -m "docs: document week 2 and update runbook, api and database design"
```