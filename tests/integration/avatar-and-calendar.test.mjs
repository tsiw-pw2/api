// Fotografia de perfil em disco, evento de calendário e outras campanhas da mesma praia.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { Beach, Campaign, User } from "../../models/db.config.js"
import { addDays } from "../../scripts/seed/dates.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"
const iso = (days) => new Date(addDays(new Date(), days)).toISOString().slice(0, 10)
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")

async function login(email) {
  const res = await request(app).post("/sessions").send({ email, password: PASSWORD })
  assert.equal(res.status, 201)
  return res.body.token
}

describe("Fotografia de perfil sem Cloudinary", () => {
  const cloudinary = {}
  let token
  const send = (file, name = "foto.png", type = "image/png") =>
    request(app).patch("/users/me/avatar").set("Authorization", `Bearer ${token}`).attach("avatar", file, { filename: name, contentType: type })

  before(async () => {
    for (const key of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
      cloudinary[key] = process.env[key]
      delete process.env[key]
    }
    token = await login("voluntario4@demo.pt")
  })
  after(async () => {
    for (const [key, value] of Object.entries(cloudinary)) if (value !== undefined) process.env[key] = value
    await User.update({ avatarUrl: null }, { where: { email: "voluntario4@demo.pt" } })
  })

  it("guarda, substitui e apaga o ficheiro", async () => {
    const first = await send(PNG)
    assert.equal(first.status, 200)
    assert.match(first.body.avatarUrl, /^\/uploads\/avatars\/.+\.png$/)
    const image = await request(app).get(first.body.avatarUrl)
    assert.equal(image.status, 200)
    assert.equal(image.headers["content-type"], "image/png")

    const second = await send(PNG)
    assert.notEqual(second.body.avatarUrl, first.body.avatarUrl)
    assert.equal((await request(app).get(first.body.avatarUrl)).status, 404)

    // A web reenvia o endereço atual ao guardar o perfil.
    const patch = (avatarUrl) => request(app).patch("/users/me/avatar").set("Authorization", `Bearer ${token}`).send({ avatarUrl })
    assert.equal((await patch(second.body.avatarUrl)).status, 200)
    assert.equal((await patch("/uploads/avatars/../../.env")).status, 400)
    assert.equal((await patch("")).body.avatarUrl, null)
    assert.equal((await request(app).get(second.body.avatarUrl)).status, 404)
  })

  it("recusa um ficheiro que não é imagem", async () => {
    assert.equal((await send(Buffer.from("isto não é uma imagem"))).status, 400)
  })
})

describe("Mapa e calendário públicos", () => {
  let beach
  const campaigns = []
  before(async () => {
    const token = await login("organizador@demo.pt")
    const post = (path, body) => request(app).post(path).set("Authorization", `Bearer ${token}`).send(body)
    beach = (await post("/beaches", { name: "Praia do Calendário", municipality: "Matosinhos", district: "porto", latitude: 41.18, longitude: -8.69 })).body
    for (const [title, day] of [["Primeira, com vírgula", 5], ["Segunda", 12]]) {
      const res = await post("/campaigns", {
        title, meetingTime: "09:30", endTime: "12:30", meetingLocation: "Junto ao posto", startDate: iso(day), endDate: iso(day),
        status: "aberta_inscricoes", information: "", district: "porto", beachIds: [beach.id]
      })
      assert.equal(res.status, 201)
      campaigns.push(res.body.id)
    }
  })
  after(async () => {
    await Campaign.destroy({ where: { id: campaigns } })
    await Beach.destroy({ where: { id: beach.id } })
  })

  it("devolve o evento de calendário", async () => {
    const res = await request(app).get(`/campaigns/public/${campaigns[0]}/calendar.ics`)
    assert.equal(res.status, 200)
    assert.match(res.headers["content-type"], /text\/calendar/)
    assert.ok(res.text.includes(`DTSTART;TZID=Europe/Lisbon:${iso(5).replaceAll("-", "")}T093000`))
    assert.ok(res.text.includes("T123000"))
    assert.ok(res.text.includes("SUMMARY:Primeira\\, com vírgula"))
    assert.equal((await request(app).get("/campaigns/public/00000000-0000-4000-8000-000000000000/calendar.ics")).status, 404)
  })

  it("lista as outras campanhas da praia", async () => {
    const res = await request(app).get("/campaigns/public-map")
    const pin = res.body.items.find((p) => p.beachId === beach.id)
    assert.equal(pin.campaignsCount, 2)
    assert.equal(pin.otherCampaigns.length, 1)
    assert.notEqual(pin.otherCampaigns[0].campaignId, pin.campaignId)
  })
})
