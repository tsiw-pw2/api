#!/usr/bin/env node
/**
 * Dados para os testes manuais da app (ver README_TESTES.md na pasta principal).
 * Só acrescenta: contas, praias e campanhas com ids próprios. O que já existe não é alterado.
 *
 * Uso:
 *   pnpm run db:seed-test-data              cria os dados; correr outra vez repõe-nos com datas de hoje
 *   pnpm run db:seed-test-data -- --remove  retira-os
 *
 * Repor ou retirar apaga também o que tiver sido feito dentro das campanhas de teste
 * (inscrições, recolhas e comentários). As campanhas criadas na app ficam.
 */
import dotenv from "dotenv"
import path from "path"
import { Op } from "sequelize"
import { fileURLToPath } from "url"
import { addDays, addDaysAsDate } from "./seed/dates.mjs"
import { IDS } from "./seed/ids.mjs"
import { TEST_BEACHES, TEST_CAMPAIGNS, TEST_COMMENTS, TEST_REQUESTS, TEST_USERS, VOLUNTEER_COUNT } from "./seed/test-data.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(__dirname, "..", ".env"), quiet: true })

const PROTECTED_DATABASE = "limpeza_praias"
const CREATED_DAYS_BEFORE = 30
// Posição do comentário que só o organizador e o administrador veem.
const HIDDEN_COMMENT = 2

async function main() {
  if ((process.env.DB_NAME ?? "").trim().toLowerCase() === PROTECTED_DATABASE) {
    throw new Error(`Recusado: a base ${PROTECTED_DATABASE} é a original e não deve ser alterada.`)
  }
  if (process.env.NODE_ENV === "production" && process.env.SEED_ALLOW !== "1") {
    throw new Error("Recusado em NODE_ENV=production. Define SEED_ALLOW=1 se tiveres a certeza.")
  }

  const db = await import("../models/db.config.js")
  const { hashPassword } = await import("./seed/users.mjs")
  const remove = process.argv.includes("--remove")
  try {
    await db.sequelize.transaction(async (transaction) => {
      await removeCampaigns(db, transaction)
      if (remove) return removeUsersAndBeaches(db, transaction)
      const passwordHash = await hashPassword(process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!")
      const users = await addUsers(db, passwordHash, transaction)
      await addBeaches(db, users.organizador, transaction)
      await addRequests(db, users, transaction)
      await addCampaigns(db, users, transaction)
    })
    if (remove) console.log(`✓ Dados de teste retirados de ${process.env.DB_NAME}.`)
    else printSummary()
  } finally {
    await db.sequelize.close()
  }
}

async function removeCampaigns({ Campaign, CampaignBeach, Comment, Registration, WasteCollection, WasteSubmission }, transaction) {
  // Pelo prefixo, para apanhar também as de versões anteriores deste script.
  const campaignId = { [Op.like]: "f1000000-0004-%" }
  const options = { where: { campaignId }, force: true, transaction }
  const collections = await WasteCollection.findAll({ where: { campaignId }, attributes: ["id"], paranoid: false, transaction })
  await WasteSubmission.destroy({ where: { collectionId: collections.map((c) => c.id) }, transaction })
  for (const model of [WasteCollection, Comment, Registration, CampaignBeach]) await model.destroy(options)
  await Campaign.destroy({ where: { id: campaignId }, force: true, transaction })
}

// Contas e praias que já estejam a ser usadas fora dos dados de teste ficam, para não estragar o resto.
async function removeUsersAndBeaches(db, transaction) {
  const { Beach, BeachLocation, Campaign, CampaignBeach, Comment, OrganizerRequest, RefreshToken, Registration, User, WasteCollection, WasteSubmission } = db
  const usedBeaches = await CampaignBeach.findAll({ attributes: ["beachId"], paranoid: false, raw: true, transaction })
  const beachIds = TEST_BEACHES.map((b) => b.id).filter((id) => !usedBeaches.some((row) => row.beachId === id))
  await Beach.destroy({ where: { id: beachIds }, force: true, transaction })
  const usedLocations = await Beach.findAll({ attributes: ["beachLocationId"], paranoid: false, raw: true, transaction })
  const locationIds = TEST_BEACHES.map((b) => b.locationId).filter((id) => !usedLocations.some((row) => row.beachLocationId === id))
  await BeachLocation.destroy({ where: { id: locationIds }, force: true, transaction })

  await OrganizerRequest.destroy({ where: { id: TEST_REQUESTS.map((r) => r.id) }, transaction })
  for (const { id, email } of TEST_USERS) {
    const uses = await Promise.all([
      Campaign.count({ where: { organizerId: id }, paranoid: false, transaction }),
      Beach.count({ where: { createdByUserId: id }, paranoid: false, transaction }),
      Registration.count({ where: { userId: id }, paranoid: false, transaction }),
      Comment.count({ where: { userId: id }, paranoid: false, transaction }),
      WasteCollection.count({ where: { recordedByUserId: id }, paranoid: false, transaction })
    ])
    if (uses.some((n) => n > 0)) {
      console.log(`  • ${email} fica: está a ser usada fora dos dados de teste`)
      continue
    }
    await WasteSubmission.destroy({ where: { userId: id }, transaction })
    await RefreshToken.destroy({ where: { userId: id }, transaction })
    await User.destroy({ where: { id }, force: true, transaction })
  }
}

const MAIN_ROLES = {
  "admin@demo.pt": { isAdmin: true, isOrganizer: true },
  "organizador@demo.pt": { isAdmin: false, isOrganizer: true },
  "voluntario@demo.pt": { isAdmin: false, isOrganizer: false }
}

// Devolve o id de cada conta pelo nome curto. As contas de teste voltam ao estado inicial (nome, cargo, bloqueio e
// palavra-passe); uma conta com o mesmo email que não seja deste script é usada como está.
async function addUsers({ User }, passwordHash, transaction) {
  const now = new Date()
  const existing = await User.findAll({ attributes: ["id", "email"], paranoid: false, raw: true, transaction })
  const byEmail = new Map(existing.map((u) => [u.email, u.id]))
  const known = new Set(existing.map((u) => u.id))
  for (const { id, key: _key, ...values } of TEST_USERS.filter((u) => known.has(u.id))) {
    const blocked = values.isBlocked === true
    await User.update(
      { blockedReason: null, avatarUrl: null, ...values, isBlocked: blocked, blockedAt: blocked ? now : null, deletedAt: null, passwordHash },
      { where: { id }, transaction }
    )
    byEmail.set(values.email, id)
  }
  const missing = TEST_USERS.filter((u) => !byEmail.has(u.email))
  await User.bulkCreate(
    missing.map(({ key: _key, ...user }) => ({ ...user, passwordHash, blockedAt: user.isBlocked ? now : null, createdAt: now, updatedAt: now })),
    { transaction }
  )
  // As contas principais mantêm nome e fotografia, mas voltam ao seu cargo, desbloqueadas e com a palavra-passe conhecida.
  for (const [email, role] of Object.entries(MAIN_ROLES)) {
    await User.update({ ...role, isBlocked: false, blockedAt: null, blockedReason: null, passwordHash }, { where: { email }, transaction })
  }
  const ids = Object.fromEntries(TEST_USERS.map((u) => [u.key, byEmail.get(u.email) ?? u.id]))

  // Conta principal do voluntário: `voluntario@demo.pt`, ou a do seed de demonstração.
  ids.voluntario = byEmail.get("voluntario@demo.pt") ?? byEmail.get("voluntario1@demo.pt")
  ids.organizador = byEmail.get("organizador@demo.pt")
  if (!ids.voluntario || !ids.organizador) {
    throw new Error("Faltam as contas organizador@demo.pt e voluntario@demo.pt. Numa base vazia, corre primeiro pnpm run db:reset-test.")
  }
  return ids
}

async function addRequests({ OrganizerRequest }, users, transaction) {
  const userId = TEST_USERS.map((u) => users[u.key])
  await OrganizerRequest.destroy({ where: { userId }, transaction })
  const now = Date.now()
  await OrganizerRequest.bulkCreate(
    TEST_REQUESTS.map(({ user, ...request }, i) => {
      const createdAt = new Date(now - (i + 1) * 26 * 60 * 60 * 1000)
      return { ...request, userId: users[user], decidedByUserId: null, decidedAt: request.status ? new Date(now) : null, createdAt, created_at: createdAt }
    }),
    { transaction }
  )
}

async function addBeaches({ Beach, BeachLocation }, organizerId, transaction) {
  const now = new Date()
  for (const { id, locationId, name, latitude, longitude, district, municipality, nutsCode } of TEST_BEACHES) {
    await BeachLocation.findOrCreate({
      where: { id: locationId },
      defaults: { district, municipality, parish: municipality, nutsCode, createdAt: now, updatedAt: now },
      paranoid: false,
      transaction
    })
    const [beach] = await Beach.findOrCreate({
      where: { id },
      defaults: { beachLocationId: locationId, createdByUserId: organizerId, name, latitude, longitude, createdAt: now, updatedAt: now },
      paranoid: false,
      transaction
    })
    // Eliminada num teste: volta a aparecer.
    if (beach.deletedAt) await beach.restore({ transaction })
  }
}

async function addCampaigns({ Beach, Campaign, CampaignBeach, Comment, Registration, Waste, WasteCollection }, users, transaction) {
  const today = new Date()
  const volunteer = (n) => users[`teste${n}`]
  const beaches = new Set((await Beach.findAll({ attributes: ["id"], raw: true, transaction })).map((b) => b.id))
  const wastes = new Set((await Waste.findAll({ attributes: ["id"], raw: true, transaction })).map((w) => w.id))
  const rows = { campaigns: [], beaches: [], registrations: [], collections: [], comments: [] }

  for (const c of TEST_CAMPAIGNS) {
    const createdAt = addDaysAsDate(today, Math.min(c.start, 0) - CREATED_DAYS_BEFORE)
    const base = { campaignId: c.id, createdAt, updatedAt: createdAt }
    rows.campaigns.push({
      id: c.id,
      title: c.title,
      description: c.description,
      meetingLocation: c.meeting,
      meetingTime: `${c.time}:00`,
      endTime: `${c.endTime}:00`,
      whatToBring: c.bring ?? null,
      startDate: addDays(today, c.start),
      endDate: addDays(today, c.end ?? c.start),
      status: c.status,
      vacancies: c.vacancies ?? null,
      organizerId: users[c.organizer ?? "organizador"],
      districtCode: c.district,
      createdAt,
      updatedAt: createdAt
    })
    // Uma praia eliminada entretanto na app não entra.
    const own = c.beaches.filter((id) => beaches.has(id))
    for (const beachId of own) rows.beaches.push({ campaignId: c.id, beachId, createdAt })

    // Inscrição: 0 pendente, 1 confirmada, 2 cancelada.
    for (const [key, registration] of Object.entries(c.people ?? {})) {
      rows.registrations.push({ ...base, userId: users[key], role: 0, attendance: null, ...registration })
    }
    for (let n = 1; n <= (c.others ?? 0); n++) {
      const attendance = c.attended === undefined ? null : n <= c.attended ? true : c.status === 4 ? false : null
      rows.registrations.push({ ...base, userId: volunteer(n), role: 0, status: 1, attendance })
    }
    for (const [i, [beachIndex, wasteId, unitQuantity, actualWeightKg]] of (c.collections ?? []).entries()) {
      const beachId = c.beaches[beachIndex]
      if (!own.includes(beachId) || !wastes.has(wasteId)) continue
      const recordedAt = new Date(addDaysAsDate(today, c.start).getTime() + i * 20 * 60 * 1000)
      rows.collections.push({
        campaignId: c.id, beachId, wasteId, unitQuantity, actualWeightKg,
        recordedByUserId: users[c.organizer ?? "organizador"], createdAt: recordedAt, updatedAt: recordedAt
      })
    }
    for (let i = 0; i < (c.comments ?? 0); i++) {
      const postedAt = new Date(addDaysAsDate(today, (c.end ?? c.start) + 1).getTime() + i * 45 * 60 * 1000)
      rows.comments.push({
        campaignId: c.id, userId: volunteer(i + 1), isVisible: i !== HIDDEN_COMMENT,
        body: i === HIDDEN_COMMENT ? "Comentário oculto pelo organizador." : TEST_COMMENTS[i % TEST_COMMENTS.length], createdAt: postedAt, updatedAt: postedAt
      })
    }
  }

  // Nos modelos, o Sequelize preenche a data pelo atributo `created_at`; sem ele, ficava a de hoje.
  const dated = (items) => items.map((item) => ({ ...item, created_at: item.createdAt }))
  await Campaign.bulkCreate(dated(rows.campaigns), { transaction })
  await CampaignBeach.bulkCreate(dated(rows.beaches), { transaction })
  await Registration.bulkCreate(dated(rows.registrations), { transaction })
  await WasteCollection.bulkCreate(dated(rows.collections), { transaction })
  await Comment.bulkCreate(dated(rows.comments), { transaction })
}

function printSummary() {
  console.log(`✓ Dados de teste prontos em ${process.env.DB_NAME}.`)
  console.log(`  • ${TEST_CAMPAIGNS.length} campanhas, ${TEST_BEACHES.length} praias e ${TEST_USERS.length} contas de teste`)
  console.log(`  • teste1@demo.pt … teste${VOLUNTEER_COUNT}@demo.pt, e as de cada situação (ver credenciais.txt)`)
  console.log("  • A palavra-passe é a de SEED_DEFAULT_PASSWORD, no .env")
}

main().catch((err) => {
  console.error("Erro:", err.message)
  process.exit(1)
})
