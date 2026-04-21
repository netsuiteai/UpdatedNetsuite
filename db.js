const { Pool } = require('pg');

console.log('DB_URL:', process.env.DB_URL); // Debug line
const pool = new Pool({
  connectionString: process.env.DB_URL,
  ssl: {
    rejectUnauthorized: false
  },
  max: 5, // Reduced max connections to avoid overwhelming the server
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000, // Increased timeout
  acquireTimeoutMillis: 60000, // New: timeout for acquiring a client
  allowExitOnIdle: true, // Allow pool to exit when idle
});

async function migrate() {
  const maxRetries = 5;
  let retries = 0;

  while (retries < maxRetries) {
    try {
      await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      `);
      await pool.query(`
      CREATE TABLE IF NOT EXISTS netsuite_credentials (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_id TEXT,
        client_id TEXT,
        client_secret TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      `);
      await pool.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        content TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      `);
      console.log('✅ Database migration completed successfully.');
      return; // Success, exit the function
    } catch (err) {
      retries++;
      console.error(`Migration error (attempt ${retries}/${maxRetries}):`, err.stack);
      if (retries >= maxRetries) {
        throw err;
      }
      // Wait before retrying
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }
}

module.exports = { pool, migrate };