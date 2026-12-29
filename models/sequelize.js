// Instância Sequelize isolada: os modelos importam só daqui para evitar dependência circular com db.config.js.
import fs from "node:fs"
import { Sequelize } from "sequelize"

// "postgres" (Supabase) ou "mysql".
export const dialect = process.env.DB_DIALECT || "mysql"
export const isPostgres = dialect === "postgres"

// O Supabase pede ligação cifrada. Com DB_SSL_CA (o certificado descarregado do painel) confirma-se também quem responde.
function sslOptions() {
  if (process.env.DB_SSL !== "1") return {}
  const ca = process.env.DB_SSL_CA ? fs.readFileSync(process.env.DB_SSL_CA, "utf8") : undefined
  return { dialectOptions: { ssl: { require: true, rejectUnauthorized: Boolean(ca), ca } } }
}

export const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || (isPostgres ? 5432 : 3306)),
    dialect,
    logging: process.env.DB_LOG_SQL === "1" ? (sql) => console.log(sql) : false,
    // O detalhe de uma limpeza faz várias consultas ao mesmo tempo. O plano gratuito do Supabase aceita 15 ligações.
    pool: { max: 7, idle: 60_000 },
    ...sslOptions()
  }
)
