//backend / src / db.js: PostgreSQL connection and seed data

const { Pool } = require("pg");

// Connection settings come from environment variables set in docker-compose
const pool = new Pool({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || "shop",
    password: process.env.DB_PASSWORD || "shop",
    database: process.env.DB_NAME || "shop",
});

// Create the table and seed a few products on first run
async function initDb() {
    // Retry a few times in case Postgres is still starting up
    for (let attempt = 1; attempt <= 10; attempt++) {
        try {
            await pool.query(`
CREATE TABLE IF NOT EXISTS products (
id SERIAL PRIMARY KEY,
name TEXT NOT NULL,
price_cents INTEGER NOT NULL,
stock INTEGER NOT NULL DEFAULT 0
)
`);

            const { rows } = await pool.query("SELECT COUNT(*) FROM products");
            if (Number(rows[0].count) === 0) {
                await pool.query(`
INSERT INTO products (name, price_cents, stock) VALUES
('Wireless Mouse', 1999, 50),
('Mechanical Keyboard', 7999, 20),
('USB-C Hub', 3499, 35)
`);
            }
            return;
        } catch (err) {
            console.log(`DB not ready (attempt ${attempt}), retrying...`);
            await new Promise((r) => setTimeout(r, 2000));
        }
    }
    throw new Error("Could not connect to the database");
}

module.exports = { pool, initDb };