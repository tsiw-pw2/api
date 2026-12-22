// Data de nascimento no perfil e comentários ocultos na moderação.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { Comment, User } from "../../models/db.config.js"
import { IDS } from "../../scripts/seed/ids.mjs"
import { resetSeedUser } from "../helpers/reset-seed-user.mjs"

const PASSWORD = process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!"
const COMMENTS = `/campaigns/${IDS.campaigns.completed}/comments`
const tokens = {}
const as = (who, req) => req.set("Authorization", `Bearer ${tokens[who]}`)

before(async () => {
  for (const [who, id] of [
    ["organizador", IDS.users.organizer],
    ["admin", IDS.users.admin],
    ["voluntario1", IDS.users.volunteer1]
  ]) {
    await resetSeedUser(id, { isAdmin: who === "admin", isOrganizer: who !== "voluntario1" })
    tokens[who] = (await request(app).post("/sessions").send({ email: `${who}@demo.pt`, password: PASSWORD })).body.token
    assert.ok(tokens[who], who)
  }
})

describe("data de nascimento no perfil", () => {
  let original
  before(async () => { original = (await User.findByPk(IDS.users.volunteer1)).birthDate })
  after(() => User.update({ birthDate: original }, { where: { id: IDS.users.volunteer1 } }))
  const patch = (body) => as("voluntario1", request(app).patch("/users/me")).send(body)
  const stored = async () => (await User.findByPk(IDS.users.volunteer1)).birthDate

  it("fica gravada", async () => {
    const res = await patch({ birthDate: "1999-05-20" })
    assert.equal(res.status, 200)
    assert.equal(await stored(), "1999-05-20")
  })
  it("sem o campo, não muda", async () => {
    assert.equal((await patch({ phone: "912345678" })).status, 200)
    assert.equal(await stored(), "1999-05-20")
  })
  it("recusa datas inválidas, futuras e menores de 16 anos", async () => {
    for (const birthDate of ["20-05-1999", "2999-01-01", `${new Date().getFullYear() - 10}-01-01`]) {
      const res = await patch({ birthDate })
      assert.equal(res.status, 400, birthDate)
      assert.ok(res.body.errors?.birthDate, birthDate)
    }
    assert.equal(await stored(), "1999-05-20")
  })
})

describe("comentários ocultos", () => {
  let id
  before(async () => {
    id = (await Comment.create({
      campaignId: IDS.campaigns.completed, userId: IDS.users.organizer, body: "teste ocultar", isVisible: true, createdAt: new Date()
    })).id
  })
  after(() => Comment.destroy({ where: { id }, force: true }))
  const sees = async (who) => {
    const res = await as(who, request(app).get(`${COMMENTS}?pageSize=50`))
    assert.equal(res.status, 200, who)
    return res.body.data.some((c) => c.id === id)
  }
  const setVisible = (isVisible) => as("organizador", request(app).patch(`${COMMENTS}/${id}`)).send({ isVisible }).expect(200)

  it("quem modera continua a vê-lo e pode voltar a mostrá-lo; participantes não o vêem", async () => {
    await setVisible(false)
    assert.deepEqual([await sees("organizador"), await sees("admin"), await sees("voluntario1")], [true, true, false])
    await setVisible(true)
    assert.equal(await sees("voluntario1"), true)
  })
})
