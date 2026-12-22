#!/usr/bin/env node
/**
 * Acrescenta à base de dados as colunas novas (o sync() do arranque só cria tabelas em falta).
 * Não apaga nem altera dados. Pode correr-se várias vezes.
 *
 * Uso: pnpm run db:migrate
 */
import dotenv from "dotenv"
import path from "path"
import { fileURLToPath } from "url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(__dirname, "..", ".env") })

// Base original do projecto: fica como está; o trabalho faz-se na cópia.
const PROTECTED_DATABASE = "limpeza_praias"

const COLUMNS = [
  { table: "campanha", column: "vagas", definition: "INT UNSIGNED NULL AFTER estado" }
]

async function main() {
  if ((process.env.DB_NAME ?? "").trim().toLowerCase() === PROTECTED_DATABASE) {
    throw new Error(`Recusado: a base ${PROTECTED_DATABASE} é a original e não deve ser alterada.`)
  }
  const { sequelize } = await import("../models/sequelize.js")
  try {
    for (const { table, column, definition } of COLUMNS) {
      const [rows] = await sequelize.query(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table AND COLUMN_NAME = :column`,
        { replacements: { table, column } }
      )
      if (rows.length > 0) {
        console.log(`  • ${table}.${column} já existe`)
        continue
      }
      await sequelize.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`)
      console.log(`  • ${table}.${column} criada`)
    }
    console.log(`✓ Base ${process.env.DB_NAME} actualizada.`)
  } finally {
    await sequelize.close()
  }
}

main().catch((err) => {
  console.error("Erro:", err.message)
  process.exit(1)
})
