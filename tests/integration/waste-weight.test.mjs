// Tipos de resíduo do catálogo e soma de recolhas com e sem peso.
import { describe, it, before, beforeEach, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { WasteCollection } from "../../models/db.config.js"
import { IDS } from "../../scripts/seed/ids.mjs"
import { WASTE_ADDITIONS } from "../../scripts/seed/waste-additions.mjs"
import { resetSeedUser } from "../helpers/reset-seed-user.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"
const CAMPAIGN = IDS.campaigns.inProgress
const BEACH = IDS.beaches.praiaAzurara
const NET = WASTE_ADDITIONS.find((t) => t.name === "Redes de pesca").waste.id
// Garrafa de vidro: 350 g por unidade no catálogo; ainda sem recolha nesta praia.
const GLASS = IDS.wastes.glassBottle

describe("peso das recolhas", () => {
  let token
  const clear = () =>
    WasteCollection.destroy({ where: { campaignId: CAMPAIGN, beachId: BEACH, wasteId: [GLASS, NET] }, force: true })
  const record = (wasteId, unitQuantity, actualWeightKg) =>
    request(app)
      .post(`/campaigns/${CAMPAIGN}/waste-collections`)
      .set("Authorization", `Bearer ${token}`)
      .send({ beachId: BEACH, wasteId, unitQuantity, actualWeightKg })
  const stored = async (wasteId) => {
    const row = await WasteCollection.findOne({ where: { campaignId: CAMPAIGN, beachId: BEACH, wasteId } })
    return [row.unitQuantity, row.actualWeightKg == null ? null : Number(row.actualWeightKg)]
  }

  before(async () => {
    await resetSeedUser(IDS.users.organizer)
    const login = await request(app).post("/sessions").send({ email: "organizador@demo.pt", password: PASSWORD })
    token = login.body.token
  })
  beforeEach(clear)
  after(clear)

  it("o catálogo tem papel, beatas, redes de pesca e outros", async () => {
    const res = await request(app).get("/waste-items?pageSize=100").set("Authorization", `Bearer ${token}`)
    const names = new Set(res.body.data.map((w) => w.categoryName))
    for (const name of ["Plástico", "Vidro", "Metal", "Papel", "Beatas", "Redes de pesca", "Outros"]) {
      assert.ok(names.has(name), name)
    }
  })

  it("com peso nos dois registos, soma os pesos", async () => {
    assert.equal((await record(GLASS, 2, 1.5)).status, 201)
    await record(GLASS, 1, 0.25)
    assert.deepEqual(await stored(GLASS), [3, 1.75])
  })

  it("sem peso e depois com peso, mantém a estimativa do primeiro", async () => {
    await record(GLASS, 10)
    assert.deepEqual(await stored(GLASS), [10, null])
    await record(GLASS, 1, 1)
    assert.deepEqual(await stored(GLASS), [11, 4.5])
  })

  it("com peso e depois sem peso, junta a estimativa do segundo", async () => {
    await record(GLASS, 1, 1)
    await record(GLASS, 10)
    assert.deepEqual(await stored(GLASS), [11, 4.5])
  })

  it("sem peso médio no catálogo, conta só o que foi pesado", async () => {
    await record(NET, 2)
    await record(NET, 1, 3)
    assert.deepEqual(await stored(NET), [3, 3])
  })

  it("recusa um peso que não cabe na base de dados", async () => {
    assert.equal((await record(GLASS, 1, 100000)).status, 400)
    assert.equal((await record(GLASS, 1, 99999)).status, 201)
    assert.equal((await record(GLASS, 1, 1)).status, 400)
    assert.deepEqual(await stored(GLASS), [1, 99999])
  })
})
