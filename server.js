import express from 'express';
import mysql from 'mysql2/promise';

const app = express();
app.use(express.json({ limit: '5mb' }));

// Abilita CORS per permettere le chiamate dal tuo index.html
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const pool = mysql.createPool({
  uri: process.env.DATABASE_URL,
  waitForConnections: true,
  connectionLimit: 4,
  ssl: { rejectUnauthorized: false }
});

// Crea automaticamente la tabella di appoggio se non esiste ancora
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_kv (
      k VARCHAR(255) NOT NULL PRIMARY KEY,
      v_json LONGTEXT NOT NULL,
      updated_ms BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}

// Endpoint di controllo (utile per verificare che il server sia acceso)
app.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'turni-chioggia-api' });
});

// Lettura stato (compatibile con index.html)
app.get('/api/db', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT k, v_json FROM app_kv');
    const out = {};
    for (const r of rows) {
      out[r.k] = JSON.parse(r.v_json);
    }
    res.json(out);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Scrittura stato (compatibile con index.html)
app.post('/api/db', async (req, res) => {
  const ops = req.body || {};
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const [k, val] of Object.entries(ops)) {
      const t = Number(val?.t || Date.now());
      await conn.query(
        `INSERT INTO app_kv (k, v_json, updated_ms) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE
           v_json = IF(VALUES(updated_ms) >= updated_ms, VALUES(v_json), v_json),
           updated_ms = GREATEST(updated_ms, VALUES(updated_ms))`,
        [k, JSON.stringify(val), t]
      );
    }
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback();
    res.status(500).json({ error: e.message });
  } finally {
    conn.release();
  }
});

const PORT = process.env.PORT || 3000;
initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server attivo sulla porta ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Errore inizializzazione DB:', err);
    process.exit(1);
  });
