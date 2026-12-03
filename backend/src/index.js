const express = require("express");
const client = require("prom-client");
const pino = require("pino");
const pinoHttp = require("pino-http");
const { pool, initDb } = require("./db");

const app = express();
app.use(express.json());

// Structured JSON logs go to stdout, which Docker captures automatically
const logger = pino();
app.use(pinoHttp({ logger }));

// Wrapper that passes async errors to the error handler instead of hanging
const wrap = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Metrics ----------
// Collect default Node.js metrics (memory, CPU, event loop lag)
client.collectDefaultMetrics();

// Histogram tracks request count and latency per route and status code
const httpDuration = new client.Histogram({
    name: "http_request_duration_seconds",
    help: "Duration of HTTP requests in seconds",
    labelNames: ["method", "route", "status_code"],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});

// Record a measurement when each response finishes
app.use((req, res, next) => {
    const end = httpDuration.startTimer();
    res.on("finish", () => {
        // Use the route pattern (/products/:id) to avoid too many label values
        const route = req.route ? req.route.path : "unmatched";
        end({ method: req.method, route, status_code: res.statusCode });
    });
    next();
});

// ---------- Routes ----------
app.get("/health", (req, res) => res.json({ status: "ok" }));

app.get(
    "/products",
    wrap(async (req, res) => {
        const { rows } = await pool.query("SELECT * FROM products ORDER BY id");
        res.json(rows);
    })
);

app.get(
    "/products/:id",
    wrap(async (req, res) => {
        const { rows } = await pool.query("SELECT * FROM products WHERE id = $1", [
            req.params.id,
        ]);
        if (rows.length === 0) return res.status(404).json({ error: "Not found" });
        res.json(rows[0]);
    })
);

app.post(
    "/products",
    wrap(async (req, res) => {
        const { name, price_cents, stock } = req.body;
        const { rows } = await pool.query(
            "INSERT INTO products (name, price_cents, stock) VALUES ($1, $2, $3) RETURNING *",
            [name, price_cents, stock || 0]
        );
        res.status(201).json(rows[0]);
    })
);

// Deliberately slow endpoint (1 to 3 seconds) to make latency charts interesting
app.get(
    "/slow",
    wrap(async (req, res) => {
        const delay = 1000 + Math.random() * 2000;
        await new Promise((r) => setTimeout(r, delay));
        res.json({ message: "Finally done", delay_ms: Math.round(delay) });
    })
);

// Deliberately flaky endpoint that fails about 30% of the time
app.get("/flaky", (req, res) => {
    if (Math.random() < 0.3) {
        req.log.error("Flaky endpoint failed on purpose");
        return res.status(500).json({ error: "Random failure" });
    }
    res.json({ message: "Lucky you" });
});

// Prometheus scrapes this endpoint
app.get(
    "/metrics",
    wrap(async (req, res) => {
        res.set("Content-Type", client.register.contentType);
        res.end(await client.register.metrics());
    })
);

// Error handler: logs the problem and returns a clean 500
app.use((err, req, res, next) => {
    req.log.error({ err }, "Unhandled error");
    res.status(500).json({ error: "Internal server error" });
});

// ---------- Start ----------
const port = process.env.PORT || 3000;
initDb()
    .then(() => app.listen(port, () => logger.info(`API listening on ${port}`)))
    .catch((err) => {
        logger.error(err);
        process.exit(1);
    });