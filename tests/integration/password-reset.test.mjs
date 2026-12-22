// Recuperar a palavra-passe: código por email, tentativas, validade e fim das outras sessões.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import request from "supertest"
import { app } from "../../app.js"
import { PasswordReset, User } from "../../models/db.config.js"

const EMAIL = "voluntario5@demo.pt"
const NEW_PASSWORD = "Outra-palavra-1"
const ask = (email) => request(app).post("/password-resets").send({ email })
const confirm = (code, newPassword = NEW_PASSWORD) => request(app).patch("/password-resets").send({ email: EMAIL, code, newPassword })
const login = (password) => request(app).post("/sessions").send({ email: EMAIL, password })

describe("Recuperar a palavra-passe", () => {
  const log = console.log
  let user, original, code
  // Com o envio desligado, o email sai na consola.
  const newCode = async () => {
    await PasswordReset.destroy({ where: { userId: user.id } })
    assert.equal((await ask(EMAIL)).status, 202)
    return code
  }

  before(async () => {
    user = await User.findOne({ where: { email: EMAIL } })
    original = user.passwordHash
    console.log = (...args) => {
      if (args[0] === "[email:dev]" && args[1].to === EMAIL) code = /\b\d{6}\b/.exec(args[1].text)?.[0] ?? code
      else log(...args)
    }
  })
  after(async () => {
    console.log = log
    await PasswordReset.destroy({ where: { userId: user.id } })
    await User.update({ passwordHash: original }, { where: { id: user.id } })
  })

  it("responde o mesmo com e sem conta, e não guarda o código em claro", async () => {
    const unknown = await ask("ninguem@demo.pt")
    const value = await newCode()
    const known = await ask(EMAIL)
    assert.equal(unknown.status, 202)
    assert.deepEqual(unknown.body, known.body)
    assert.equal(code, value, "um segundo pedido seguido não envia outro código")
    assert.notEqual((await PasswordReset.findByPk(user.id)).codeHash, value)
    assert.equal((await ask("sem-arroba")).status, 400)
  })

  it("recusa ao fim de 5 códigos errados, mesmo com o certo", async () => {
    const value = await newCode()
    const wrong = value === "000000" ? "111111" : "000000"
    for (let i = 0; i < 5; i++) assert.equal((await confirm(wrong)).status, 400)
    assert.equal((await confirm(value)).status, 400)
  })

  it("recusa um código fora de prazo", async () => {
    const value = await newCode()
    await PasswordReset.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { userId: user.id } })
    assert.equal((await confirm(value)).status, 400)
  })

  it("muda a palavra-passe, termina as sessões abertas e só serve uma vez", async () => {
    const session = await login(process.env.SEED_DEFAULT_PASSWORD ?? "Demo2026!")
    assert.equal(session.status, 201)
    const value = await newCode()
    assert.equal((await confirm(value, "curta")).status, 400)
    assert.equal((await confirm(value)).status, 204)
    assert.equal((await confirm(value)).status, 400)
    assert.equal((await login(NEW_PASSWORD)).status, 201)
    assert.equal((await request(app).get("/users/me").set("Authorization", `Bearer ${session.body.token}`)).status, 401)
  })
})
