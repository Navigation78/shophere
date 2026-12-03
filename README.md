
# Monitored E-commerce API with Docker, Prometheus and Grafana

## 1. What this project is

A small e-commerce backend that runs as four containers, started together with one command. Prometheus collects numbers about the API, and Grafana draws them as charts.

```
Your browser / curl
        |
        v
  [ api ]  Express app, port 3000  ---reads/writes--->  [ db ]  PostgreSQL
     ^
     |  scrapes /metrics every 5 seconds
     |
[ prometheus ]  port 9090
     ^
     |  queries
     |
[ grafana ]  port 3001  (dashboards)
```

The React frontend and Kubernetes are not built yet. This first stage covers the DevOps side: containers, metrics, logs and visualization.

## 2. Key concepts

| Term | Meaning |
|---|---|
| Image | A packaged, read-only blueprint (operating system layer, Node.js, your code). |
| Container | A running copy of an image. You can start, stop and delete it without touching the image. |
| Dockerfile | The recipe for building your own image. |
| Docker Compose | A file (`docker-compose.yml`) that describes several containers and runs them together. |
| Volume | Storage that lives outside a container so data survives restarts (database data, Grafana dashboards). |
| Network | Compose puts all four containers on a private network. They reach each other by service name (`db`, `api`, `prometheus`), not `localhost`. |
| Port mapping | `3001:3000` means "computer port 3001 goes to container port 3000". |
| Metrics | Numbers over time (requests per second, latency, error rate). |
| Logs | Text records of events, such as "Flaky endpoint failed". |

## 3. File structure

```
shophere/
  docker-compose.yml          Runs all four containers together
  .gitignore                  Files Git should never track (node_modules, .env)
  README.md                   This file
  backend/
    Dockerfile                Recipe to build the API image
    .dockerignore             Files Docker should not copy into the image
    package.json              Lists the Node libraries the API needs
    src/
      index.js                The Express API: routes, metrics, logging
      db.js                   PostgreSQL connection, table creation, seed data
  monitoring/
    prometheus.yml            Tells Prometheus where to collect metrics
    grafana/
      provisioning/
        datasources/
          datasource.yml      Auto-connects Grafana to Prometheus
  frontend/
    src/                      Empty for now, the React app goes here later
```

The two `src` folders are unrelated. `backend/src` holds API code, and `frontend/src` will hold React code later.

## 4. The backend files

**package.json** lists five libraries: `express` (the web server), `pg` (PostgreSQL client), `pino` and `pino-http` (JSON logging), and `prom-client` (metrics).

**db.js** connects to PostgreSQL using environment variables (host, user, password). On startup it creates a `products` table and inserts three sample products if the table is empty. It retries up to 10 times, because Postgres can start slower than the API.

**index.js** has four parts:

- Logging: every request is logged as a JSON line to the console, which Docker captures.
- Metrics: a histogram called `http_request_duration_seconds` records the route, method, status code and duration of each request. Prometheus reads it at `/metrics`.
- Routes:

| Route | Purpose |
|---|---|
| `GET /health` | Simple "I am alive" check |
| `GET /products` | List all products from PostgreSQL |
| `GET /products/:id` | One product, or a 404 |
| `POST /products` | Add a product |
| `GET /slow` | Waits 1 to 3 seconds on purpose, to make latency charts interesting |
| `GET /flaky` | Fails about 30% of the time on purpose, to make error charts interesting |
| `GET /metrics` | Prometheus reads this |

- Error handler: a `wrap` helper passes async errors to one handler that logs them and returns a clean 500.

**Dockerfile**, line by line:

```dockerfile
FROM node:20-alpine        # start from a small official Node image
WORKDIR /app               # work inside /app in the container
COPY package*.json ./      # copy dependency list first (Docker caches this step)
RUN npm install --omit=dev # install libraries
COPY src ./src             # then copy your code
USER node                  # do not run as root, safer
EXPOSE 3000                # documents the port
CMD ["npm", "start"]       # command that runs when the container starts
```

## 5. docker-compose.yml, service by service

- **db**: the ready-made `postgres:16-alpine` image. A healthcheck runs `pg_isready` so Docker knows when the database accepts connections. Data is stored in the `pgdata` volume.
- **api**: built from `./backend` using the Dockerfile. It waits for `db` to be healthy (`depends_on`) and reaches it with `DB_HOST: db`.
- **prometheus**: ready-made image. `prometheus.yml` is mounted into it. It scrapes `api:3000` every 5 seconds.
- **grafana**: ready-made image. The `provisioning` folder is mounted so Grafana can read `datasource.yml` at startup. Dashboards are stored in the `grafanadata` volume.

Docker names containers after the folder: `shophere-api-1`, `shophere-db-1`, and so on.

## 6. Monitoring and visualization

**Prometheus** (`localhost:9090`) is a database for numbers over time. The page `localhost:9090/targets` shows whether it can reach the API (it should say UP).

**Grafana** (`localhost:3001`, default login `admin` / `admin`) draws charts from Prometheus. The data source URL is `http://prometheus:9090`. Use the service name, not `localhost`, because Grafana runs in its own container.

**The three dashboard panels** (switch the query editor from Builder to Code mode to paste these):

```
# Panel 1, "Requests per second"
# rate() turns a running total into a per-second speed, sum ... by (route) groups it per route
sum(rate(http_request_duration_seconds_count[1m])) by (route)

# Panel 2, "Error rate %"
# Requests with a 5xx status divided by all requests, times 100.
# Expect roughly 10 percent because /flaky fails 30% of the time and gets a third of the traffic.
sum(rate(http_request_duration_seconds_count{status_code=~"5.."}[1m]))
  / sum(rate(http_request_duration_seconds_count[1m])) * 100

# Panel 3, "p95 latency by route"
# 95% of requests were faster than this value. /slow should stand out at 2 to 3 seconds.
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[1m])) by (le, route))
```

**Traffic generator** (charts stay empty without requests):

```bash
# Hits all endpoints in a loop, press Ctrl+C to stop
while true; do
  curl -s localhost:3000/products > /dev/null
  curl -s localhost:3000/flaky > /dev/null
  curl -s localhost:3000/slow > /dev/null &
  sleep 0.5
done
```

## 7. Command cheat sheet (Git Bash)

```bash
cd ~/Desktop/REF/shophere/shophere   # go to the project folder

docker compose up --build -d         # build images and start everything in the background
docker compose ps                    # list containers and their status
docker compose logs -f api           # follow the API logs (Ctrl+C to stop following)
docker compose restart grafana       # restart one service
docker compose stop                  # stop everything, keeps all data
docker compose start                 # start it again
docker compose down                  # remove containers, keeps volumes (data)
docker compose down -v               # DANGER: also deletes volumes (database and dashboards)

docker images                        # list images on your machine
docker system df                     # show disk space used by Docker

# Run a command inside a container (MSYS_NO_PATHCONV stops Git Bash breaking Linux paths)
MSYS_NO_PATHCONV=1 docker compose exec grafana cat /etc/grafana/provisioning/datasources/datasource.yml
```

## 8. Problems hit and how they were fixed

| Problem | Cause | Fix |
|---|---|---|
| "failed to connect to the docker API" | Docker Desktop's engine was not running | Open the Docker Desktop app and wait for "Engine running" |
| About 15 unknown containers | A local Supabase stack from earlier testing | Removed with `supabase stop --project-id ... --no-backup`. The online Supabase project was never touched. |
| Disk nearly full | Supabase images plus build cache | Cleaned up, leaving about 300 MB in use |
| All 8 project files were 0 bytes | Files were created but never filled | Filled them using `cat > file << 'EOF'` |
| Grafana had no Prometheus option | `datasource.yml` was empty when Grafana first started, and Grafana reads it only at startup | Restart Grafana, or add the data source manually |
| `cat: can't open 'C:/Program Files/Git/...'` | Git Bash rewrote a Linux path | Put `MSYS_NO_PATHCONV=1` in front of the command |
| Could not log in to Grafana | Default login is `admin` / `admin`, and a changed password lives in the volume | Reset with `grafana cli admin reset-admin-password` |

## 9. Git status

The repo has two branches, `main` and `feature/project-setup`. Plan: finish the dashboard, commit the files, merge into `main`, and make `main` the default branch on GitHub (Settings, then Branches).

## 10. Progress and next steps

**Done:** API, PostgreSQL, Prometheus and Grafana running in containers. Grafana is connected to Prometheus.

**To finish:**

1. Add the three panels and save the dashboard
2. Screenshot the dashboard and add it to this README
3. Commit and push, then set `main` as the default branch

**Later:**

1. Loki for searchable logs inside Grafana
2. Alert rules, for example "error rate above 5 percent for 2 minutes"
3. The React frontend in its own container
4. Kubernetes with `kind`
5. A GitHub Actions workflow that builds the images

