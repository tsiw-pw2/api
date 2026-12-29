#!/usr/bin/env node
/**
 * Acrescenta à base de dados as colunas novas (o sync() do arranque só cria tabelas em falta)
 * e os tipos de resíduo que faltam no catálogo.
 * Não apaga nem altera dados. Pode correr-se várias vezes.
 *
 * Uso: pnpm run db:migrate
 */
import dotenv from "dotenv"
import path from "path"
import { fileURLToPath } from "url"
import { WASTE_ADDITIONS } from "./seed/waste-additions.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(__dirname, "..", ".env") })

// Base original do projecto: fica como está; o trabalho faz-se na cópia.
const PROTECTED_DATABASE = "limpeza_praias"

const COLUMNS = [
  { table: "campanha", column: "vagas", definition: "INT UNSIGNED NULL AFTER estado" },
  { table: "campanha", column: "hora_fim", definition: "TIME NULL AFTER hora_encontro" },
  { table: "campanha", column: "o_que_levar", definition: "VARCHAR(255) NULL" },
  { table: "utilizador", column: "eliminada_em", definition: "DATETIME NULL" },
  { table: "utilizador", column: "entidade_nome", definition: "VARCHAR(150) NULL" },
  { table: "utilizador", column: "entidade_concelho", definition: "VARCHAR(128) NULL" },
  { table: "utilizador", column: "entidade_email", definition: "VARCHAR(255) NULL" }
]

// Junta os tipos em falta. Os que já existem ficam como estão, mesmo renomeados ou eliminados na web.
async function addMissingWaste(sequelize) {
  const { Op } = await import("sequelize")
  const { WasteType } = await import("../models/waste_type.model.js")
  const { Waste } = await import("../models/waste.model.js")
  await sequelize.transaction(async (transaction) => {
    const now = new Date()
    const findOrAdd = async (model, values) => {
      const existing = await model.findOne({
        where: { [Op.or]: [{ id: values.id }, { name: values.name }] },
        paranoid: false,
        transaction
      })
      console.log(`  • ${values.name} ${existing ? "já existe" : "acrescentado"}`)
      return existing ?? model.create({ ...values, createdAt: now, updatedAt: now }, { transaction })
    }
    for (const { waste, ...type } of WASTE_ADDITIONS) {
      const { id: wasteTypeId } = await findOrAdd(WasteType, type)
      await findOrAdd(Waste, { ...waste, wasteTypeId })
    }
  })
}

async function main() {
  if ((process.env.DB_NAME ?? "").trim().toLowerCase() === PROTECTED_DATABASE) {
    throw new Error(`Recusado: a base ${PROTECTED_DATABASE} é a original e não deve ser alterada.`)
  }
  const { isPostgres, sequelize } = await import("../models/sequelize.js")
  try {
    // As bases Postgres nasceram depois destas colunas: o arranque da API cria-as já completas.
    for (const { table, column, definition } of isPostgres ? [] : COLUMNS) {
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
    await addMissingWaste(sequelize)
    console.log(`✓ Base ${process.env.DB_NAME} actualizada.`)
  } finally {
    await sequelize.close()
  }
}

main().catch((err) => {
  console.error("Erro:", err.message)
  process.exit(1)
})
