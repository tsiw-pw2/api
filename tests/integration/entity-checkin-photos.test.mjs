// Dados da entidade, presença pela localização e fotografias da limpeza.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { Beach, Campaign, CampaignBeach, CampaignPhoto, Registration, User } from "../../models/db.config.js"
import { isWithinCheckInHours } from "../../utils/domain.utils.js"
import { addDays } from "../../scripts/seed/dates.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD
const iso = (days) => new Date(addDays(new Date(), days)).toISOString().slice(0, 10)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")

describe("Entidade, chegada e fotografias", () => {
  let organizer, volunteer, outsider, beach, campaign, registration
  const as = async (email) => {
    const res = await request(app).post("/sessions").send({ email, password: PASSWORD })
    assert.equal(res.status, 201, email)
    const auth = (r) => r.set("Authorization", `Bearer ${res.body.token}`)
    return { get: (p) => auth(request(app).get(p)), post: (p) => auth(request(app).post(p)), patch: (p) => auth(request(app).patch(p)), del: (p) => auth(request(app).delete(p)) }
  }
  const here = (extra = {}) => ({ latitude: Number(beach.latitude), longitude: Number(beach.longitude), accuracy: 15, ...extra })
  const checkIn = (body) => volunteer.post(`/campaigns/${campaign.id}/check-ins`).send(body)

  before(async () => {
    const owner = await User.findOne({ where: { isOrganizer: true, isAdmin: false, isBlocked: false } })
    organizer = await as(owner.email)
    volunteer = await as("voluntario1@demo.pt")
    outsider = await as("voluntario2@demo.pt")
    beach = await Beach.findOne()
    const now = new Date()
    campaign = await Campaign.create({
      title: "Chegada e fotografias", organizerId: owner.id, status: 3, startDate: iso(-1), endDate: iso(1),
      meetingTime: "00:00", endTime: null, meetingLocation: "Bar da praia", districtCode: "porto", createdAt: now, updatedAt: now
    })
    await CampaignBeach.create({ campaignId: campaign.id, beachId: beach.id, createdAt: now })
    const user = await User.findOne({ where: { email: "voluntario1@demo.pt" } })
    registration = await Registration.create({ campaignId: campaign.id, userId: user.id, role: 0, status: 1, createdAt: now, updatedAt: now })
  })
  after(async () => {
    await CampaignPhoto.destroy({ where: { campaignId: campaign.id } })
    await Registration.destroy({ where: { campaignId: campaign.id }, force: true })
    await CampaignBeach.destroy({ where: { campaignId: campaign.id }, force: true })
    await campaign.destroy({ force: true })
    await User.update({ entityName: null, entityMunicipality: null, entityEmail: null }, { where: { id: campaign.organizerId } })
  })

  it("quem organiza guarda a entidade e ela aparece na campanha", async () => {
    const saved = await organizer.patch("/users/me").send({ entityName: " Grupo Onda Nova ", entityMunicipality: "Matosinhos", entityEmail: "ola@ondanova.pt" })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.entityName, "Grupo Onda Nova")
    assert.equal((await request(app).get(`/campaigns/public/${campaign.id}`)).body.organizerName, "Grupo Onda Nova")
    assert.equal((await volunteer.get(`/campaigns/${campaign.id}`)).body.organizer.entityName, "Grupo Onda Nova")
    assert.equal((await organizer.patch("/users/me").send({ entityEmail: "sem-arroba" })).status, 400)
    assert.equal((await organizer.patch("/users/me").send({ entityEmail: "" })).body.entityEmail, null)
    assert.equal((await volunteer.patch("/users/me").send({ entityName: "Outro" })).status, 403)
  })

  it("confirma a presença só na praia, com bom sinal e com inscrição", async () => {
    const code = async (res) => (await res).body.errors?.code?.[0]
    assert.equal(await code(outsider.post(`/campaigns/${campaign.id}/check-ins`).send(here())), "not_enrolled")
    assert.equal(await code(checkIn(here({ latitude: Number(beach.latitude) + 0.02 }))), "too_far")
    assert.equal(await code(checkIn(here({ accuracy: 900 }))), "low_accuracy")
    assert.equal((await checkIn({ latitude: "41", longitude: null })).status, 400)
    await registration.update({ attendance: false })
    assert.equal(await code(checkIn(here())), "marked_absent")
    await registration.update({ attendance: null })
    await campaign.update({ status: 5 })
    assert.equal(await code(checkIn(here())), "outside_hours")
    await campaign.update({ status: 3 })
    assert.equal((await checkIn(here({ latitude: Number(beach.latitude) + 0.003 }))).status, 200)
    assert.equal((await registration.reload()).attendance, true)
  })

  it("abre 30 minutos antes e fecha à hora de fim, em hora de Lisboa", () => {
    const c = { startDate: "2026-07-10", endDate: "2026-07-11", meetingTime: "09:00:00", endTime: "12:00:00" }
    const at = (utc) => isWithinCheckInHours(c, new Date(`2026-07-${utc}:00Z`))
    assert.deepEqual([at("10T07:29"), at("10T07:30"), at("11T11:00"), at("11T11:01"), at("12T08:30")], [false, true, true, false, false])
  })

  it("só quem gere junta e apaga fotografias; os inscritos veem", async () => {
    const path = `/campaigns/${campaign.id}/photos`
    const add = (who, file = PNG) => who.post(path).attach("photo", file, { filename: "f.png", contentType: "image/png" })
    assert.equal((await add(volunteer)).status, 403)
    assert.equal((await add(organizer, Buffer.from("isto não é uma imagem"))).status, 400)
    assert.equal((await add(organizer, Buffer.alloc(3 * 1024 * 1024))).status, 413)
    const photo = await add(organizer)
    assert.equal(photo.status, 201)
    assert.equal((await request(app).get(photo.body.url)).status, 200)
    assert.deepEqual((await volunteer.get(path)).body.items.map((p) => p.id), [photo.body.id])
    assert.equal((await outsider.get(path)).status, 403)
    assert.equal((await volunteer.del(`${path}/${photo.body.id}`)).status, 403)
    assert.equal((await organizer.del(`${path}/${photo.body.id}`)).status, 204)
    assert.equal((await request(app).get(photo.body.url)).status, 404)
  })
})
