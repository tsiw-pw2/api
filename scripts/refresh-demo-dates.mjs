#!/usr/bin/env node
/**
 * Avança as datas das campanhas de demonstração para o dia de hoje, sem apagar dados.
 * Contas, inscrições e campanhas criadas à mão não são alteradas.
 *
 * Uso: pnpm run db:refresh-dates (pode correr-se várias vezes)
 */
import dotenv from "dotenv"
import path from "path"
import { fileURLToPath } from "url"
import { addDays } from "./seed/dates.mjs"
import { IDS } from "./seed/ids.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(__dirname, "..", ".env") })

// No seed, a campanha em curso começa 3 dias antes do dia em que o seed corre.
const IN_PROGRESS_START_OFFSET = -3

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.SEED_ALLOW !== "1") {
    throw new Error("Recusado em NODE_ENV=production. Define SEED_ALLOW=1 se tiveres a certeza.")
  }
  const { isPostgres, sequelize } = await import("../models/sequelize.js")
  const plusDays = (column) => (isPostgres ? `${column} + make_interval(days => :days)` : `DATE_ADD(${column}, INTERVAL :days DAY)`)
  try {
    const target = addDays(new Date(), IN_PROGRESS_START_OFFSET)
    const [[row]] = await sequelize.query(
      `SELECT ${isPostgres ? "CAST(:target AS date) - data_inicio" : "DATEDIFF(:target, data_inicio)"} AS days FROM campanha WHERE id = :id`,
      { replacements: { target, id: IDS.campaigns.inProgress } }
    )
    if (!row) throw new Error("Campanhas de demonstração não encontradas. Corre primeiro pnpm run db:seed.")

    const days = Number(row.days)
    if (days === 0) {
      console.log("As datas de demonstração já estão actualizadas.")
      return
    }

    const replacements = { days, ids: Object.values(IDS.campaigns) }
    await sequelize.transaction(async (transaction) => {
      await sequelize.query(
        `UPDATE campanha
         SET data_inicio = ${plusDays("data_inicio")},
             data_fim = ${plusDays("data_fim")}
         WHERE id IN (:ids)`,
        { replacements, transaction }
      )
      // Recolhas e comentários acompanham as campanhas, mas nunca ficam com data futura.
      for (const table of ["recolha_residuo", "comentario"]) {
        await sequelize.query(
          `UPDATE ${table}
           SET created_at = ${plusDays("created_at")}
           WHERE campanha_id IN (:ids) AND ${plusDays("created_at")} <= ${isPostgres ? "now()" : "UTC_TIMESTAMP()"}`,
          { replacements, transaction }
        )
      }
    })
    console.log(`✓ Datas de demonstração avançadas ${days} dia(s).`)
  } finally {
    await sequelize.close()
  }
}

main().catch((err) => {
  console.error("Erro:", err.message)
  process.exit(1)
})
