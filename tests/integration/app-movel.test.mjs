// Funcionalidades acrescentadas para a app móvel: detalhe público, pedidos para organizar e eliminar conta.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { Campaign, OrganizerRequest, Registration, User } from "../../models/db.config.js"
import { IDS } from "../../scripts/seed/ids.mjs"
import { hashPassword } from "../../scripts/seed/users.mjs"
import { resetSeedUser } from "../helpers/reset-seed-user.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"
const NEW_USER = { id: "f2000000-0001-4000-8000-000000000001", email: "app-movel@demo.pt", name: "Pessoa de Teste" }
const auth = (token, req) => req.set("Authorization", `Bearer ${token}`)
const login = async (email) => (await request(app).post("/sessions").send({ email, password: PASSWORD })).body.token
const cleanUp = async () => {
  await Registration.destroy({ where: { userId: NEW_USER.id }, force: true })
  await OrganizerRequest.destroy({ where: { userId: NEW_USER.id } })
  await User.destroy({ where: { id: NEW_USER.id } })
}
let admin, organizer, volunteer

before(async () => {
  await cleanUp()
  await resetSeedUser(IDS.users.admin, { isAdmin: true, isOrganizer: true })
  await resetSeedUser(IDS.users.organizer, { isAdmin: false, isOrganizer: true })
  await User.create({ ...NEW_USER, birthDate: "1995-01-01", passwordHash: await hashPassword(PASSWORD), createdAt: new Date() })
  admin = await login("admin@demo.pt")
  organizer = await login("organizador@demo.pt")
  volunteer = await login(NEW_USER.email)
  assert.ok(admin && organizer && volunteer)
})
after(cleanUp)

describe("campanhas sem sessão", () => {
  it("mostra o detalhe sem contactos nem inscrições", async () => {
    const res = await request(app).get(`/campaigns/public/${IDS.campaigns.open}`)
    assert.equal(res.status, 200)
    assert.equal(typeof res.body.registrationsCount, "number")
    assert.ok(res.body.organizerName && res.body.beaches.length > 0)
    assert.doesNotMatch(JSON.stringify(res.body), /@|phone|viewer/)
  })
  it("não mostra campanhas planeadas nem ids inválidos", async () => {
    assert.equal((await request(app).get(`/campaigns/public/${IDS.campaigns.planned}`)).status, 404)
    assert.equal((await request(app).get("/campaigns/public/abc")).status, 400)
  })
  it("o mapa traz hora, vagas e número de inscritos", async () => {
    const { items } = (await request(app).get("/campaigns/public-map")).body
    assert.ok(items.length > 0)
    for (const pin of items) {
      const expected = await Registration.count({ where: { campaignId: pin.campaignId, status: [0, 1] } })
      assert.equal(pin.registrationsCount, expected)
      assert.ok(pin.campaignsCount >= 1)
    }
  })
})

describe("hora de fim, ponto de encontro e o que levar", () => {
  const url = `/campaigns/${IDS.campaigns.closed}`
  let original
  before(async () => { original = (await Campaign.findByPk(IDS.campaigns.closed)).get({ plain: true }) })
  after(async () => {
    const { title, description, meetingLocation, meetingTime, endTime, whatToBring } = original
    await Campaign.update({ title, description, meetingLocation, meetingTime, endTime, whatToBring }, { where: { id: original.id } })
  })
  const patch = async (extra) => auth(organizer, request(app).patch(url)).send({
    title: original.title, startDate: original.startDate, endDate: original.startDate, status: "encerrada_inscricoes", meetingTime: "09:30", ...extra
  })
  it("grava e devolve", async () => {
    assert.equal((await patch({ endTime: "12:30", meetingLocation: "Rotunda", whatToBring: ["Luvas", "Água"] })).status, 200)
    const { body } = await auth(organizer, request(app).get(url))
    assert.deepEqual([body.endTime, body.meetingLocation, body.whatToBring], ["12:30", "Rotunda", ["Luvas", "Água"]])
    assert.equal(typeof body.metrics.attendedCount, "number")
  })
  it("a web, que não envia estes campos, não os apaga", async () => {
    assert.equal((await patch({ information: "Outra descrição" })).status, 200)
    const { body } = await auth(organizer, request(app).get(url))
    assert.deepEqual([body.endTime, body.meetingLocation, body.description], ["12:30", "Rotunda", "Outra descrição"])
  })
  it("recusa valores inválidos", async () => {
    for (const extra of [{ endTime: "08:00" }, { endTime: "25:00" }, { meetingLocation: " " }, { whatToBring: ["a,b"] }]) {
      assert.equal((await patch(extra)).status, 400, JSON.stringify(extra))
    }
  })
})

describe("pedidos para organizar", () => {
  const body = { groupName: "Mar Limpo", municipality: "Matosinhos", reason: "Quero limpar a minha praia." }
  const create = (token = volunteer) => auth(token, request(app).post("/organizer-requests")).send(body)
  const decide = (id, status, token = admin) => auth(token, request(app).patch(`/organizer-requests/${id}`)).send({ status })
  let id
  it("cria um pedido de cada vez", async () => {
    assert.equal((await auth(volunteer, request(app).post("/organizer-requests")).send({})).status, 400)
    const res = await create()
    assert.equal(res.status, 201)
    id = res.body.id
    assert.equal((await create()).status, 409)
    assert.equal((await create(organizer)).status, 409)
    assert.equal((await auth(volunteer, request(app).get("/organizer-requests/me"))).body.request.status, "pending")
  })
  it("só o administrador vê e decide", async () => {
    assert.equal((await auth(volunteer, request(app).get("/organizer-requests"))).status, 403)
    assert.equal((await decide(id, "approved", volunteer)).status, 403)
    const { data } = (await auth(admin, request(app).get("/organizer-requests"))).body
    assert.equal(data.find((row) => row.id === id).user.campaignsCount, 0)
  })
  it("recusar não muda o cargo e permite novo pedido; aprovar muda", async () => {
    assert.equal((await decide(id, "refused")).status, 200)
    assert.equal((await decide(id, "approved")).status, 409)
    assert.equal((await User.findByPk(NEW_USER.id)).isOrganizer, false)
    assert.equal((await decide((await create()).body.id, "approved")).status, 200)
    assert.equal((await User.findByPk(NEW_USER.id)).isOrganizer, true)
    assert.equal((await auth(volunteer, request(app).get("/users/me"))).status, 401)
    await User.update({ isOrganizer: false }, { where: { id: NEW_USER.id } })
    volunteer = await login(NEW_USER.email)
  })
})

describe("procurar contas", () => {
  const list = async (query) => auth(admin, request(app).get("/users").query(query))
  it("por nome, email e grupo", async () => {
    assert.deepEqual((await list({ q: "app-movel" })).body.data.map((u) => u.id), [NEW_USER.id])
    assert.equal((await list({ q: "%" })).body.total, 0)
    assert.ok((await list({ group: "organizer" })).body.data.every((u) => u.role === "organizer"))
    assert.equal((await list({ group: "x" })).status, 400)
  })
})

describe("resumo do administrador", () => {
  it("junta pedidos, limpezas sem resíduos e lotadas", async () => {
    assert.equal((await auth(organizer, request(app).get("/dashboards/attention"))).status, 403)
    const pending = await OrganizerRequest.create({ userId: NEW_USER.id, groupName: "Grupo X", municipality: "Porto", reason: "Porque sim", createdAt: new Date() })
    const full = await Campaign.findByPk(IDS.campaigns.open)
    const { vacancies } = full
    await full.update({ vacancies: await Registration.count({ where: { campaignId: full.id, status: [0, 1] } }) || 1 })
    const res = await auth(admin, request(app).get("/dashboards/attention"))
    await full.update({ vacancies })
    await pending.destroy()
    assert.equal(res.status, 200)
    assert.ok(res.body.organizerRequests.groupNames.includes("Grupo X"))
    assert.ok(res.body.full.some((c) => c.id === IDS.campaigns.open))
    assert.ok(res.body.withoutWaste.every((c) => c.id !== IDS.campaigns.completed))
    assert.ok(res.body.totals.totalImpactWeightKg > 0)
  })
  it("a ficha da pessoa traz presenças, faltas e praias", async () => {
    const { metrics } = (await auth(admin, request(app).get(`/users/${IDS.users.volunteer1}`))).body
    for (const key of ["attendedCount", "missedCount", "attendedBeachesCount"]) assert.equal(typeof metrics[key], "number", key)
  })
})

describe("eliminar a conta", () => {
  const remove = (token, password) => auth(token, request(app).delete("/users/me")).send({ password })
  it("exige a palavra-passe e protege campanhas abertas e o último administrador", async () => {
    assert.equal((await remove(volunteer, "errada")).status, 400)
    assert.equal((await remove(organizer, PASSWORD)).body.errors.code[0], "has_open_campaigns")
    const others = await User.findAll({ where: { isAdmin: true, isBlocked: false } })
    assert.equal(others.length, 1, "o seed tem um só administrador")
    assert.equal((await remove(admin, PASSWORD)).status, 409)
  })
  it("apaga os dados pessoais, liberta a vaga e fecha a sessão", async () => {
    const registration = await Registration.create({
      campaignId: IDS.campaigns.open, userId: NEW_USER.id, role: 0, status: 1, createdAt: new Date()
    })
    assert.equal((await remove(volunteer, PASSWORD)).status, 204)
    const row = await User.findByPk(NEW_USER.id)
    assert.equal(row.name, "Conta eliminada")
    assert.deepEqual([row.phone, row.birthDate, row.isOrganizer], [null, null, false])
    assert.equal((await registration.reload()).status, 2)
    assert.equal((await auth(volunteer, request(app).get("/users/me"))).status, 401)
    assert.equal(await login(NEW_USER.email), undefined)
    assert.equal((await auth(admin, request(app).get("/users").query({ q: "Conta eliminada" }))).body.total, 0)
    // O email fica livre para uma conta nova.
    assert.equal(await User.count({ where: { email: NEW_USER.email } }), 0)
  })
})
