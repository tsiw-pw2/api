// Reenvio de recolhas guardadas sem rede: o mesmo envio só conta uma vez.
import { describe, it, before, beforeEach, after } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import request from "supertest"
import { app } from "../../app.js"
import { WasteCollection, WasteSubmission } from "../../models/db.config.js"
import { IDS } from "../../scripts/seed/ids.mjs"
import { WASTE_ADDITIONS } from "../../scripts/seed/waste-additions.mjs"
import { resetSeedUser } from "../helpers/reset-seed-user.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"
const CAMPAIGN = IDS.campaigns.inProgress
const BEACH = IDS.beaches.praiaAzurara
const WASTE = WASTE_ADDITIONS[0].waste.id
const PATH = `/campaigns/${CAMPAIGN}/waste-collections`

describe("reenvio de recolhas", () => {
  const tokens = {}
  const row = () => WasteCollection.findOne({ where: { campaignId: CAMPAIGN, beachId: BEACH, wasteId: WASTE } })
  const send = (clientId, extra = {}, who = "organizador") =>
    request(app).post(PATH).set("Authorization", `Bearer ${tokens[who]}`)
      .send({ beachId: BEACH, wasteId: WASTE, unitQuantity: 1, actualWeightKg: 2, clientId, ...extra })
  const clear = async () => {
    await WasteSubmission.destroy({ where: {} })
    await WasteCollection.destroy({ where: { campaignId: CAMPAIGN, beachId: BEACH, wasteId: WASTE }, force: true })
  }

  before(async () => {
    for (const [who, id] of [["organizador", IDS.users.organizer], ["admin", IDS.users.admin]]) {
      await resetSeedUser(id, { isAdmin: who === "admin", isOrganizer: true })
      tokens[who] = (await request(app).post("/sessions").send({ email: `${who}@demo.pt`, password: PASSWORD })).body.token
    }
  })
  beforeEach(clear)
  after(clear)

  it("repetir o mesmo envio devolve o mesmo registo sem somar", async () => {
    const id = randomUUID()
    const first = await send(id)
    const again = await send(id)
    assert.equal(first.status, 201)
    assert.equal(again.status, 201)
    assert.equal(again.body.id, first.body.id)
    assert.equal(Number((await row()).actualWeightKg), 2)
    await send(randomUUID())
    assert.equal(Number((await row()).actualWeightKg), 4)
  })

  it("o mesmo envio em simultâneo conta uma vez; envios diferentes somam todos", async () => {
    const id = randomUUID()
    const same = await Promise.all([send(id), send(id), send(id)])
    assert.deepEqual(same.map((r) => r.status), [201, 201, 201])
    assert.equal(Number((await row()).actualWeightKg), 2)
    const many = await Promise.all(Array.from({ length: 5 }, () => send(randomUUID())))
    assert.ok(many.every((r) => r.status === 201))
    assert.equal(Number((await row()).actualWeightKg), 12)
    assert.equal((await row()).unitQuantity, 6)
  })

  it("um envio recusado não fica marcado: corrigido, entra", async () => {
    const id = randomUUID()
    assert.equal((await send(id, { actualWeightKg: -1 })).status, 400)
    assert.equal((await send(id)).status, 201)
    assert.equal(Number((await row()).actualWeightKg), 2)
  })

  it("reenviar depois de a recolha ser eliminada não a traz de volta", async () => {
    const id = randomUUID()
    const { body } = await send(id)
    await request(app).delete(`${PATH}/${body.id}`).set("Authorization", `Bearer ${tokens.organizador}`)
    assert.equal((await send(id)).status, 201)
    assert.equal(await row(), null)
  })

  it("recusa ids inválidos ou de outra conta; sem id continua a somar (web)", async () => {
    assert.equal((await send("abc")).status, 400)
    const id = randomUUID()
    await send(id)
    assert.equal((await send(id, {}, "admin")).status, 400)
    await send(undefined)
    await send(undefined)
    assert.equal(Number((await row()).actualWeightKg), 6)
  })
})
