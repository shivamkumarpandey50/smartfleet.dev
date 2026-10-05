# Local Setup and Runbook

Step-by-step guide to run SmartFleet (Week 1) on a developer machine. Commands are given for **Windows PowerShell** first; bash notes follow where they differ. Run everything from the repository root (the folder that contains `services` and `packages`).

## 1. Prerequisites

| Tool | Version | Check |
|---|---|---|
| Node.js | 20 or 22 LTS | `node -v` |
| pnpm | 9 or newer (tested with 12) | `pnpm -v` |
| Docker Desktop | with Compose v2, engine running | `docker --version` and `docker compose version` |
| Git | any recent | `git --version` |
| `jq` | only for the bash smoke test | `jq --version` |

RAM: 8 GB is comfortable for Week 1. Kafka (Week 2) will need more, so plan for 16 GB if you can.

## 2. Install dependencies

```powershell
pnpm install
```

**pnpm build approvals.** Prisma and argon2 run install scripts. pnpm 11 and newer require them to be approved with `allowBuilds` in `pnpm-workspace.yaml`; pnpm 9 and 10 use `onlyBuiltDependencies` instead. If install stops with `ERR_PNPM_IGNORED_BUILDS`, make sure the file contains:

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

(or run `pnpm approve-builds` and select all four packages). If Prisma or argon2 still complain afterwards, run `pnpm rebuild` once.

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

$content = @"
NODE_ENV=development

POSTGRES_USER=smartfleet
POSTGRES_PASSWORD=${pg}
USER_DATABASE_URL=postgresql://smartfleet:${pg}@localhost:5432/smartfleet_user
RESTAURANT_DATABASE_URL=postgresql://smartfleet:${pg}@localhost:5432/smartfleet_restaurant
ORDER_DATABASE_URL=postgresql://smartfleet:${pg}@localhost:5432/smartfleet_order

JWT_ACCESS_SECRET=${jwt}
JWT_ACCESS_TTL_SECONDS=900
REFRESH_TTL_DAYS=7

GATEWAY_PORT=3000
USER_SERVICE_PORT=3001
RESTAURANT_SERVICE_PORT=3002
ORDER_SERVICE_PORT=3003
USER_SERVICE_URL=http://localhost:3001
RESTAURANT_SERVICE_URL=http://localhost:3002
ORDER_SERVICE_URL=http://localhost:3003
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

**bash:** `cp .env.example .env`, then replace every `change_me...` value (for example `openssl rand -hex 24` for passwords and `openssl rand -hex 32` for `JWT_ACCESS_SECRET`). The password in the three `*_DATABASE_URL` values must equal `POSTGRES_PASSWORD`.

The demo passwords above are for local seed users only. Never reuse them anywhere real.

## 4. Start PostgreSQL

```powershell
pnpm infra:up
```

Wait about 15 to 20 seconds, then verify:

```powershell
docker ps
docker exec smartfleet-postgres psql -U smartfleet -c '\l'
```

Expected: container `smartfleet-postgres` shows `(healthy)` and the list contains `smartfleet_user`, `smartfleet_restaurant`, `smartfleet_order`.

If the databases are missing (empty `init.sql` or an old volume): `docker compose down -v` and run `pnpm infra:up` again. If port 5432 is already used by a local PostgreSQL, either stop it or change the host port in `docker-compose.yml` (for example `"5433:5432"`) and use the same port in the three `*_DATABASE_URL` values.

## 5. Build the shared package

```powershell
pnpm build:common
```

Services import `@smartfleet/common` from its compiled `dist/`, so build it before starting any service (and again after changing it).

## 6. Create tables (migrations)

```powershell
pnpm --filter user-service prisma:migrate --name init
pnpm --filter restaurant-service prisma:migrate --name init
pnpm --filter order-service prisma:migrate --name init
```

Each should end with `Your database is now in sync with your schema` and `Generated Prisma Client`. If pnpm rejects the `--name` argument, run: `pnpm --filter user-service exec dotenv -e ../../.env -- prisma migrate dev --name init`.

### CHECK constraints (second migration, hand-written SQL)

PowerShell, one paste:

```powershell
$utf8 = New-Object System.Text.UTF8Encoding($false)

pnpm --filter restaurant-service prisma:migrate --create-only --name add_checks
pnpm --filter order-service prisma:migrate --create-only --name add_checks

$restaurantSql = @'
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_price_check" CHECK ("pricePaise" > 0);
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_geo_check"
  CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180);
'@

$orderSql = @'
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_check"
  CHECK ("subtotalPaise" >= 0 AND "deliveryFeePaise" >= 0 AND "totalPaise" = "subtotalPaise" + "deliveryFeePaise");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_valid_check"
  CHECK ("quantity" > 0 AND "unitPricePaise" >= 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_check" CHECK ("amountPaise" > 0);
'@

foreach ($pair in @(@('restaurant-service', $restaurantSql), @('order-service', $orderSql))) {
  $dir = Get-ChildItem "services/$($pair[0])/prisma/migrations" -Directory | Where-Object { $_.Name -like '*_add_checks' } | Select-Object -First 1
  [System.IO.File]::WriteAllText((Join-Path $dir.FullName 'migration.sql'), $pair[1], $utf8)
}

pnpm --filter restaurant-service prisma:migrate
pnpm --filter order-service prisma:migrate
```

bash: run the two `--create-only` commands, paste the SQL from [`DATABASE-DESIGN.md`](DATABASE-DESIGN.md#5-constraints) into each new `migration.sql`, then run both `prisma:migrate` commands without arguments.

## 7. Seed demo data

```powershell
pnpm --filter user-service seed
pnpm --filter restaurant-service seed
```

Expected: `Seeded 4 users` and `Seeded 3 restaurants` (or `Restaurants already seeded, skipping`).

| Demo user | Email | Password (from `.env`) |
|---|---|---|
| Customer | `customer@smartfleet.dev` | `SEED_PASSWORD` (`Demo12345` with the script above) |
| Restaurant owner | `owner@smartfleet.dev` | `SEED_PASSWORD` |
| Driver | `driver@smartfleet.dev` | `SEED_PASSWORD` (no driver features until Week 3) |
| Admin | `ADMIN_EMAIL` | `ADMIN_PASSWORD` (`Admin12345` with the script above) |

The seed is safe to re-run for users (it upserts by email).

## 8. Run everything

Unit tests first (optional but quick):

```powershell
pnpm --filter order-service test
```

Expected: 5 tests pass.

Start the four backend processes, each in its own window:

```powershell
$root = (Get-Location).Path
foreach ($s in 'dev:user','dev:restaurant','dev:order','dev:gateway') {
  Start-Process powershell -ArgumentList '-NoExit','-Command',"Set-Location '$root'; pnpm $s"
}
```

bash: run `pnpm dev:user`, `pnpm dev:restaurant`, `pnpm dev:order`, `pnpm dev:gateway` in four terminals.

Each window should show `Nest application successfully started` after 20 to 30 seconds. Check:

```powershell
foreach ($p in 3000,3001,3002,3003) {
  try { $r = Invoke-RestMethod "http://localhost:$p/health"; Write-Host "port $p UP ($($r.data.service))" -ForegroundColor Green }
  catch { Write-Host "port $p DOWN" -ForegroundColor Red }
}
```

Frontend (separate terminal):

```powershell
pnpm dev:web
```

Open `http://localhost:5173`. Restart a service after changing `.env`.

## 9. API smoke test

PowerShell script that exercises the whole order flow, including the expected failures. Lines marked `FAIL` with the code in brackets are **expected** (they prove the rules work).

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
function Show($label, $r) {
  if ($r.success) { Write-Host ("OK   {0}  -> status={1}" -f $label, $r.data.status) -ForegroundColor Green }
  else { Write-Host ("FAIL {0}  -> {1} {2}: {3}" -f $label, $r.statusCode, $r.errorCode, $r.message) -ForegroundColor Yellow }
}
function Login($email, $pw) { (Call 'POST' '/auth/login' $null @{ email = $email; password = $pw }).data.accessToken }

$CT = Login 'customer@smartfleet.dev' $envVars['SEED_PASSWORD']
$OT = Login 'owner@smartfleet.dev'    $envVars['SEED_PASSWORD']
$AT = Login $envVars['ADMIN_EMAIL']   $envVars['ADMIN_PASSWORD']
if (-not $CT -or -not $OT -or -not $AT) { throw 'Login failed - did the seed run?' }

$rid  = (Call 'GET' '/restaurants?cuisine=north%20indian').data.items[0].id
$menu = (Call 'GET' "/restaurants/$rid/menu").data
$m1 = $menu[0].items[0].id
$m2 = $menu[0].items[1].id

$key = "demo-$(Get-Random)"
$orderBody = @{
  items = @(@{ menuItemId = $m1; quantity = 2 }, @{ menuItemId = $m2; quantity = 1 })
  deliveryAddress = 'Sector 29, Gurugram'; deliveryLat = 28.4595; deliveryLng = 77.0266
}
$o1 = Call 'POST' '/orders' $CT $orderBody @{ 'Idempotency-Key' = $key }
$o2 = Call 'POST' '/orders' $CT $orderBody @{ 'Idempotency-Key' = $key }
Show '1. create order' $o1
Write-Host ("     same Idempotency-Key twice -> same order id? {0}" -f ($o1.data.id -eq $o2.data.id))
$id = $o1.data.id

Show '2. accept BEFORE payment (expect 409 PAYMENT_REQUIRED)' (Call 'PATCH' "/orders/$id/status" $OT @{ status = 'CONFIRMED' })
Show '3. pay'                                                  (Call 'POST' "/orders/$id/pay" $CT @{ method = 'UPI' })
Show '4. pay again (expect 409 ALREADY_PAID)'                  (Call 'POST' "/orders/$id/pay" $CT @{ method = 'UPI' })
foreach ($s in 'CONFIRMED','PREPARING','READY_FOR_PICKUP') {
  Show "5. restaurant -> $s" (Call 'PATCH' "/orders/$id/status" $OT @{ status = $s })
}
Show '6. invalid jump to DELIVERED (expect 409 INVALID_ORDER_TRANSITION)' (Call 'PATCH' "/orders/$id/status" $OT @{ status = 'DELIVERED' })
Show '7. customer tries restaurant action (expect 403 FORBIDDEN)'         (Call 'PATCH' "/orders/$id/status" $CT @{ status = 'PREPARING' })
Show '8. no token (expect 401 UNAUTHORIZED)'                              (Call 'GET' '/orders/my-orders')
foreach ($s in 'PICKED_UP','OUT_FOR_DELIVERY','DELIVERED') {
  Show "9. admin -> $s" (Call 'PATCH' "/orders/$id/status" $AT @{ status = $s })
}
Write-Host "`n10. admin aggregation:"
(Call 'GET' '/admin/orders' $AT).data.byStatus | Format-Table
Write-Host '11. order timeline:'
(Call 'GET' "/orders/$id" $CT).data.history | Select-Object toStatus, actorRole, createdAt | Format-Table
```

Expected: steps 1, 3, 5 and 9 print `OK`; steps 2, 4, 6, 7, 8 print `FAIL` with exactly the bracketed error codes; the two creates return the same id; the timeline shows 7 rows (creation plus 6 transitions).

## 10. Try the UI (four roles at once)

Tokens are kept in `sessionStorage`, so each browser **tab** has its own login. Open four tabs on `http://localhost:5173`:

1. **Customer** (`customer@smartfleet.dev`): open a restaurant, add items, go to Cart, "Place order and pay". The order page shows status and timeline and refreshes every 5 seconds.
2. **Restaurant owner** (`owner@smartfleet.dev`): Dashboard, then Accept, Start preparing, Mark ready.
3. **Admin**: can log in but has no dedicated UI yet; use the API (below).
4. **Driver**: can log in; delivery features arrive in Week 3.

### Finish an order as admin (until delivery-service exists)

```powershell
$base = 'http://localhost:3000/api'
$envVars = @{}
Get-Content .env | ForEach-Object { if ($_ -match '^\s*([^#=\s][^=]*)=(.*)$') { $envVars[$matches[1].Trim()] = $matches[2].Trim() } }
$login = Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType 'application/json' -Body (@{ email = $envVars['ADMIN_EMAIL']; password = $envVars['ADMIN_PASSWORD'] } | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.data.accessToken)" }
$orders = (Invoke-RestMethod -Uri "$base/admin/orders?status=READY_FOR_PICKUP" -Headers $h).data.items
foreach ($o in $orders) {
  foreach ($s in 'PICKED_UP','OUT_FOR_DELIVERY','DELIVERED') {
    $r = Invoke-RestMethod -Method Patch -Uri "$base/orders/$($o.id)/status" -Headers $h -ContentType 'application/json' -Body (@{ status = $s } | ConvertTo-Json)
    Write-Host ("#{0} -> {1}" -f $o.id.Substring(0,8), $r.data.status)
  }
}
```

## 11. Useful commands

| Task | Command |
|---|---|
| Stop database | `pnpm infra:down` |
| Wipe database completely (all data) | `docker compose down -v` then `pnpm infra:up`, then repeat sections 6 and 7 |
| Open psql on the order database | `docker exec -it smartfleet-postgres psql -U smartfleet -d smartfleet_order` |
| Prove a CHECK constraint | `@'` + SQL + `'@ \| docker exec -i smartfleet-postgres psql -U smartfleet -d smartfleet_order` (insert an order item with quantity 0) |
| Regenerate a Prisma client | `pnpm --filter <service> prisma:generate` |
| Rebuild shared package | `pnpm build:common` |
| Inspect data visually | `pnpm --filter <service> exec dotenv -e ../../.env -- prisma studio` |

## 12. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `ERR_PNPM_IGNORED_BUILDS` | Add `allowBuilds` (pnpm 11+) or `onlyBuiltDependencies` (pnpm 9/10) as shown in section 2, or run `pnpm approve-builds` |
| `failed to connect to the docker API` | Docker Desktop is not running; start it and wait for "Engine running" |
| `port is already allocated` (5432) | A local PostgreSQL is running; stop it or remap the host port (section 4) |
| `P1000 Authentication failed` | Password in `*_DATABASE_URL` differs from `POSTGRES_PASSWORD`, or an old volume has another password: `docker compose down -v` |
| `P1001 Can't reach database` | Container not healthy yet or wrong port; check `docker ps` |
| `database "smartfleet_user" does not exist` | `init.sql` did not run; `docker compose down -v` and start again |
| `Cannot find module '@smartfleet/common'` | Run `pnpm build:common` |
| `Cannot find module '../../generated/prisma'` | Run the migration or `prisma:generate` for that service |
| `EADDRINUSE :::3001` (or 3000, 3002, 3003) | An old process still holds the port; close the old window |
| Login returns `401 INVALID_CREDENTIALS` after re-seeding | Users seeded earlier keep their old password hash; reset the user database or update the password |
| Gateway returns `502 BAD_GATEWAY` | The target service is not running or crashed; read that service's window |
| `Cannot POST /login` through the gateway | The proxy path rewrite is wrong; `serviceProxy` must rebuild the path from `originalUrl` (see README, lessons learned) |
| `429 TOO_MANY_REQUESTS` | Login limit is 10 per minute per IP; wait one minute |
| Calling a service port directly returns 401 | By design: services need the gateway's identity headers; use port 3000 |
| Two roles in one browser overwrite each other | Use separate tabs (tokens are per tab in `sessionStorage`) or separate browser profiles |
| Postgres image fails on Apple Silicon | Add `platform: linux/amd64` to the `postgres` service |
| Red `generated/prisma` errors in the editor | Run `prisma:generate` / migrate for that service and restart the TypeScript server |

## 13. Git workflow

Branches: `main`, `develop`, `feature/*`, `fix/*`, `chore/*`. Use pull requests and conventional commits (`feat:`, `fix:`, `chore:`, `docs:`).

Check that secrets and generated files are ignored before the first commit:

```powershell
git check-ignore -v .env services/user-service/generated apps/frontend/node_modules
```

Suggested commit sequence for the Week 1 code:

```powershell
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json .gitignore .env.example docker-compose.yml infrastructure docs README.md
git commit -m "chore: add monorepo and docker postgres setup"
git add packages
git commit -m "feat: add shared common package"
git add services/api-gateway
git commit -m "feat: add api gateway with auth, rate limit and proxy"
git add services/user-service
git commit -m "feat: add user service with jwt auth and refresh token rotation"
git add services/restaurant-service
git commit -m "feat: add restaurant service with menu and cursor pagination"
git add services/order-service
git commit -m "feat: add order service with state machine and simulated payment"
git add apps
git commit -m "feat: add react order flow"
```