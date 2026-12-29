import { isPostgres, sequelize } from "../../models/sequelize.js"

const TABLES = [
  "refresh_token",
  "envio_recolha",
  "recolha_residuo",
  "comentario",
  "inscricao",
  "campanha_praia",
  "campanha",
  "praia",
  "localizacao_praia",
  "residuo",
  "tipo_residuo",
  "utilizador"
]

/** Apaga todos os dados das tabelas da aplicação (mantém o esquema). */
export async function clearDatabase() {
  if (isPostgres) {
    await sequelize.query(`TRUNCATE TABLE ${TABLES.map((table) => `"${table}"`).join(", ")} CASCADE`)
    return
  }
  await sequelize.query("SET FOREIGN_KEY_CHECKS = 0")
  try {
    for (const table of TABLES) {
      await sequelize.query(`TRUNCATE TABLE \`${table}\``)
    }
  } finally {
    await sequelize.query("SET FOREIGN_KEY_CHECKS = 1")
  }
}
