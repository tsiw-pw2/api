#!/usr/bin/env node
/**
 * Apaga todos os dados e deixa a aplicação pronta para testes manuais:
 * uma conta por cargo, praias e resíduos. Sem campanhas, inscrições, recolhas ou comentários.
 *
 * Uso: pnpm run db:reset-test
 */
import dotenv from "dotenv"
import path from "path"
import { fileURLToPath } from "url"
import { IDS } from "./seed/ids.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(__dirname, "..", ".env") })

const ACCOUNTS = [
  { id: IDS.users.admin, name: "Admin Teste", email: "admin@demo.pt", birthDate: "1988-03-12", phone: "912000001", isAdmin: true, isOrganizer: true },
  { id: IDS.users.organizer, name: "Organizador Teste", email: "organizador@demo.pt", birthDate: "1992-07-20", phone: "912000002", isAdmin: false, isOrganizer: true },
  { id: IDS.users.volunteer1, name: "Voluntário Teste", email: "voluntario@demo.pt", birthDate: "2000-01-15", phone: "912000003", isAdmin: false, isOrganizer: false }
]

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.SEED_ALLOW !== "1") {
    throw new Error("Recusado em NODE_ENV=production. Define SEED_ALLOW=1 se tiveres a certeza.")
  }
  const password = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"

  const { sequelize, User } = await import("../models/db.config.js")
  const { clearDatabase } = await import("./seed/clear-database.mjs")
  const { seedCatalog } = await import("./seed/catalog.mjs")
  const { hashPassword } = await import("./seed/users.mjs")
  try {
    await clearDatabase()
    const passwordHash = await hashPassword(password)
    await User.bulkCreate(ACCOUNTS.map((account) => ({ ...account, passwordHash })))
    await seedCatalog({ organizer2Id: IDS.users.organizer })
    console.log(`\n✓ Dados apagados. Password de todas as contas: ${password}`)
    for (const a of ACCOUNTS) console.log(`  • ${a.email}`)
  } finally {
    await sequelize.close()
  }
}

main().catch((err) => {
  console.error("Erro:", err.message)
  process.exit(1)
})
