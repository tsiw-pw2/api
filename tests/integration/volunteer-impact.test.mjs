// Filtro por praia, praias do mapa, histórico e impacto do voluntário.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { Beach, Campaign, CampaignBeach, Registration, Waste, WasteCollection } from "../../models/db.config.js"
import { addDays } from "../../scripts/seed/dates.mjs"
import { IDS } from "../../scripts/seed/ids.mjs"
import { resetSeedUser } from "../helpers/reset-seed-user.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"
const USER = IDS.users.volunteer3
const campaigns = []
const beaches = []
let token
let waste

const get = (path, auth = true) => {
  const req = request(app).get(path)
  return auth ? req.set("Authorization", `Bearer ${token}`) : req
}

async function campaign({ start, status = 4, registration, weight, beachIds }) {
  const day = addDays(new Date(), start)
  const now = new Date()
  const row = await Campaign.create({
    title: `Impacto ${start}`, meetingLocation: "Teste", meetingTime: "09:00:00", startDate: day, endDate: day,
    status, organizerId: IDS.users.organizer, districtCode: "porto", createdAt: now, updatedAt: now
  })
  campaigns.push(row.id)
  await CampaignBeach.bulkCreate(beachIds.map((beachId) => ({ campaignId: row.id, beachId, createdAt: now })))
  if (registration) {
    await Registration.create({ campaignId: row.id, userId: USER, role: 0, status: 1, createdAt: now, updatedAt: now, ...registration })
  }
  if (weight) {
    await WasteCollection.create({
      campaignId: row.id, beachId: beachIds[0], wasteId: waste.id, unitQuantity: 5, actualWeightKg: weight,
      recordedByUserId: IDS.users.organizer, createdAt: now
    })
  }
  return row.id
}

describe("histórico, impacto e praias", () => {
  let base
  before(async () => {
    await resetSeedUser(USER)
    const login = await request(app).post("/sessions").send({ email: "voluntario3@demo.pt", password: PASSWORD })
    token = login.body.token
    waste = await Waste.findOne()
    const model = await Beach.findOne({ raw: true })
    for (const name of ["Impacto A", "Impacto B"]) {
      const { id: _id, ...copy } = model
      beaches.push((await Beach.create({ ...copy, name })).id)
    }
    base = (await get("/users/me/impact")).body
  })

  after(async () => {
    await WasteCollection.destroy({ where: { campaignId: campaigns }, force: true })
    await Registration.destroy({ where: { campaignId: campaigns }, force: true })
    await CampaignBeach.destroy({ where: { campaignId: campaigns }, force: true })
    await Campaign.destroy({ where: { id: campaigns }, force: true })
    await Beach.destroy({ where: { id: beaches }, force: true })
  })

  it("o impacto só conta presenças confirmadas em campanhas realizadas", async () => {
    const [a, b] = beaches
    await campaign({ start: -20, registration: { attendance: true }, weight: 10, beachIds: [a, b] })
    await campaign({ start: -19, registration: { attendance: true }, weight: 2.5, beachIds: [a] })
    await campaign({ start: -18, registration: { attendance: null }, weight: 100, beachIds: [a] })
    await campaign({ start: -17, registration: { attendance: false }, weight: 100, beachIds: [a] })
    await campaign({ start: -16, registration: { attendance: true, status: 2 }, weight: 100, beachIds: [a] })
    await campaign({ start: -15, status: 5, registration: { attendance: true }, weight: 100, beachIds: [a] })
    await campaign({ start: 15, status: 1, registration: { attendance: true }, weight: 100, beachIds: [a] })
    await campaign({ start: -14, weight: 100, beachIds: [a] })

    const res = await get("/users/me/impact")
    assert.equal(res.status, 200)
    assert.equal(res.body.campaignsCount - base.campaignsCount, 2)
    assert.equal(res.body.beachesCount - base.beachesCount, 2)
    assert.equal(Math.round((res.body.totalImpactWeightKg - base.totalImpactWeightKg) * 1000), 12500)
    assert.ok(res.body.wasteByType.length > 0)
  })

  it("o histórico é só do próprio, por data, paginado, sem campanhas eliminadas", async () => {
    const all = (await get("/users/me/registrations?pageSize=100")).body
    const own = all.data.filter((r) => campaigns.includes(r.campaign.id))
    assert.equal(own.length, 7)
    const dates = all.data.map((r) => r.campaign.startDate)
    assert.deepEqual(dates, [...dates].sort().reverse())
    assert.equal(all.total, await Registration.count({
      where: { userId: USER }, include: [{ model: Campaign, as: "campaign", required: true }]
    }))
    assert.equal(own.find((r) => r.campaign.title === "Impacto -15").campaign.statusKey, "cancelada")

    const second = (await get("/users/me/registrations?page=2&pageSize=2")).body
    assert.deepEqual(second.data.map((r) => r.id), all.data.slice(2, 4).map((r) => r.id))

    await Campaign.destroy({ where: { id: campaigns[0] } })
    assert.equal((await get("/users/me/registrations?pageSize=100")).body.total, all.total - 1)
    assert.equal((await get("/users/me/impact")).body.campaignsCount - base.campaignsCount, 1)
  })

  it("histórico e impacto pedem sessão", async () => {
    assert.equal((await get("/users/me/impact", false)).status, 401)
    assert.equal((await get("/users/me/registrations", false)).status, 401)
  })

  it("filtro por praia, sozinho e com o âmbito «participating»", async () => {
    const [, b] = beaches
    const idA = await campaign({ start: -10, beachIds: [b] })
    const idB = await campaign({ start: -9, registration: {}, beachIds: [b] })
    const ids = (res) => res.body.data.map((c) => c.id).sort()
    assert.deepEqual(ids(await get(`/campaigns?beach=${b}`)), [idA, idB].sort())
    assert.deepEqual(ids(await get(`/campaigns?beach=${b}&scope=participating`)), [idB])
    assert.deepEqual(ids(await get(`/campaigns?beach=${b}&scope=mine`)), [idB])
    assert.equal((await get(`/campaigns?beach=${IDS.users.admin}`)).body.total, 0)
    assert.equal((await get("/campaigns?beach=abc")).status, 400)
  })

  it("o mapa público divide todas as praias entre com e sem campanha activa", async () => {
    const res = await get("/campaigns/public-map", false)
    assert.equal(res.status, 200)
    const active = res.body.items.map((p) => p.beachId)
    const rest = res.body.beaches.map((p) => p.beachId)
    assert.ok(active.includes(beaches[0]))
    assert.ok(rest.includes(beaches[1]))
    assert.equal(new Set([...active, ...rest]).size, active.length + rest.length)
    assert.equal(active.length + rest.length, await Beach.count())
    assert.equal(res.body.beaches[0].createdByUserId, undefined)
  })
})
