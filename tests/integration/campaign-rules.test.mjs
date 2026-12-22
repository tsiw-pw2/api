// Vagas, início da campanha, praias em uso e sessões em vários dispositivos.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { Beach, Campaign, Waste } from "../../models/db.config.js"
import { addDays } from "../../scripts/seed/dates.mjs"
import { IDS } from "../../scripts/seed/ids.mjs"
import { resetSeedUser } from "../helpers/reset-seed-user.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"
const iso = (days) => new Date(addDays(new Date(), days)).toISOString().slice(0, 10)
const createdCampaigns = []
const createdBeaches = []
const tokens = {}

async function login(email) {
  const res = await request(app).post("/sessions").send({ email, password: PASSWORD })
  assert.equal(res.status, 201)
  return { token: res.body.token, cookie: res.headers["set-cookie"][0].split(";")[0] }
}

function call(method, path, who, body) {
  const req = request(app)[method](path).set("Authorization", `Bearer ${tokens[who]}`)
  return body === undefined ? req : req.send(body)
}

async function createBeach(name) {
  const res = await call("post", "/beaches", "org", {
    name, municipality: "Matosinhos", district: "porto", latitude: 41.18, longitude: -8.69
  })
  assert.equal(res.status, 201)
  createdBeaches.push(res.body.id)
  return res.body.id
}

const BASE = {
  title: "Teste de regras", meetingTime: "09:00", startDate: iso(10), endDate: iso(10),
  status: "aberta_inscricoes", information: "Junto ao posto de praia"
}

async function createCampaign(beachId, extra = {}) {
  const res = await call("post", "/campaigns", "org", { ...BASE, district: "porto", beachIds: [beachId], ...extra })
  assert.equal(res.status, 201)
  createdCampaigns.push(res.body.id)
  return res.body.id
}

const enroll = (id, who) => call("post", `/campaigns/${id}/registrations`, who)
const details = async (id, who = "org") => (await call("get", `/campaigns/${id}`, who)).body
const edit = (id, changes) => call("patch", `/campaigns/${id}`, "org", { ...BASE, ...changes })

describe("regras das campanhas", () => {
  let beachId
  const volunteers = ["v1", "v2", "v3"]

  before(async () => {
    await Promise.all([1, 2, 3].map((n) => resetSeedUser(IDS.users[`volunteer${n}`])))
    tokens.org = (await login("organizador@demo.pt")).token
    for (const n of [1, 2, 3]) tokens[`v${n}`] = (await login(`voluntario${n}@demo.pt`)).token
    beachId = await createBeach("Praia de teste das regras")
  })

  after(async () => {
    await Campaign.destroy({ where: { id: createdCampaigns } })
    await Beach.destroy({ where: { id: createdBeaches } })
  })

  it("inscrições simultâneas para a última vaga: só entra uma", async () => {
    const id = await createCampaign(beachId, { vacancies: 1 })
    const results = await Promise.all(volunteers.map((who) => enroll(id, who)))
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 403, 403])
    for (const r of results.filter((x) => x.status === 403)) {
      assert.deepEqual(r.body.errors.code, ["campaign_full"])
    }
    const data = await details(id)
    assert.equal(data.vacancies, 1)
    assert.equal(data.metrics.registrationsCount, 1)
  })

  it("cancelar liberta a vaga; voltar a confirmar alguém respeita o limite", async () => {
    const id = await createCampaign(beachId, { vacancies: 1 })
    const first = await enroll(id, "v1")
    assert.equal(first.status, 201)
    const seenByV2 = await details(id, "v2")
    assert.equal(seenByV2.viewerCanEnroll, false)
    assert.equal(seenByV2.viewerEnrollBlockReason, "campaign_full")

    const path = `/campaigns/${id}/registrations/${first.body.id}`
    assert.equal((await call("patch", path, "v1", { status: 2 })).status, 200)
    assert.equal((await details(id)).metrics.registrationsCount, 0)
    assert.equal((await enroll(id, "v2")).status, 201)

    const again = await call("patch", path, "org", { status: 1 })
    assert.equal(again.status, 403)
    assert.deepEqual(again.body.errors.code, ["campaign_full"])
    assert.equal((await details(id)).metrics.registrationsCount, 1)
  })

  it("editar as vagas: campo omitido mantém, abaixo dos inscritos recusa, vazio tira o limite", async () => {
    const id = await createCampaign(beachId, { vacancies: 2 })
    await enroll(id, "v1")
    await enroll(id, "v2")
    assert.equal((await edit(id, {})).status, 200)
    assert.equal((await details(id)).vacancies, 2)

    const tooLow = await edit(id, { vacancies: 1 })
    assert.equal(tooLow.status, 400)
    assert.match(tooLow.body.message, /Já há 2 inscritos/)
    for (const vacancies of [0, -1, 1.5, "abc", true]) {
      assert.equal((await edit(id, { vacancies })).status, 400, String(vacancies))
    }

    assert.equal((await edit(id, { vacancies: null })).status, 200)
    assert.equal((await details(id)).vacancies, null)
    assert.equal((await enroll(id, "v3")).status, 201)
  })

  it("depois de começar não há inscrições; antes de começar não há recolhas", async () => {
    const id = await createCampaign(beachId)
    const waste = await Waste.findOne()
    const collection = { beachId, wasteId: waste.id, unitQuantity: 3 }
    const early = await call("post", `/campaigns/${id}/waste-collections`, "org", collection)
    assert.equal(early.status, 400)
    assert.deepEqual(early.body.errors.code, ["campaign_not_started"])

    assert.equal((await edit(id, { startDate: iso(-1), endDate: iso(1) })).status, 200)
    const late = await enroll(id, "v1")
    assert.equal(late.status, 403)
    assert.deepEqual(late.body.errors.code, ["campaign_started"])
    assert.equal((await call("post", `/campaigns/${id}/waste-collections`, "org", collection)).status, 201)
  })

  it("o local de encontro segue as informações, a não ser que tenha sido indicado à parte", async () => {
    const id = await createCampaign(beachId)
    await edit(id, { information: "Entrada sul" })
    assert.equal((await details(id)).meetingLocation, "Entrada sul")
    await edit(id, { meetingLocation: "Entrada norte" })
    await edit(id, { title: "Outro título" })
    await edit(id, { information: "Traz luvas" })
    assert.equal((await details(id)).meetingLocation, "Entrada norte")
  })

  it("praia usada numa campanha não se elimina; nomes repetidos são aceites", async () => {
    const own = await createBeach("Praia repetida")
    assert.notEqual(await createBeach("Praia repetida"), own)
    const id = await createCampaign(own)
    const refused = await call("delete", `/beaches/${own}`, "org")
    assert.equal(refused.status, 409)
    assert.equal((await details(id)).beaches.length, 1)
    assert.equal((await call("delete", `/campaigns/${id}`, "org")).status, 204)
    assert.equal((await call("delete", `/beaches/${own}`, "org")).status, 204)
  })
})

describe("sessões em vários dispositivos", () => {
  const renew = (cookie) => request(app).patch("/sessions/current").set("Cookie", cookie)
  const cookieOf = (res) => res.headers["set-cookie"][0].split(";")[0]

  it("entrar, renovar e sair num dispositivo não afecta o outro", async () => {
    const web = await login("voluntario3@demo.pt")
    const phone = await login("voluntario3@demo.pt")
    const renewed = await renew(web.cookie)
    assert.equal(renewed.status, 200)
    assert.equal((await renew(web.cookie)).status, 401, "um token usado não volta a servir")
    await request(app).delete("/sessions/current").set("Cookie", cookieOf(renewed))
    assert.equal((await renew(cookieOf(renewed))).status, 401)
    assert.equal((await renew(phone.cookie)).status, 200)
  })

  it("mudar a palavra-passe termina as outras sessões", async () => {
    const web = await login("voluntario3@demo.pt")
    const phone = await login("voluntario3@demo.pt")
    try {
      const res = await request(app).patch("/users/me/password")
        .set("Authorization", `Bearer ${web.token}`)
        .send({ currentPassword: PASSWORD, newPassword: `${PASSWORD}x` })
      assert.equal(res.status, 200)
      assert.equal((await renew(phone.cookie)).status, 401)
      assert.equal((await renew(cookieOf(res))).status, 200)
    } finally {
      await resetSeedUser(IDS.users.volunteer3)
    }
  })
})
