// Sessões: prazo, tokens adulterados, renovar, sair e limite de tentativas.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import jwt from "jsonwebtoken"
import { RefreshToken } from "../../models/db.config.js"
import { hashRefreshToken } from "../../utils/auth.js"
import { chamar, criarCenario, ID_INEXISTENTE, PALAVRA_PASSE } from "../helpers/cenario.mjs"

describe("validade das sessões", () => {
  let c, conta
  before(async () => {
    c = await criarCenario()
    conta = await c.conta()
  })
  after(() => c.limpar())

  const eu = (token) => chamar({ token }, "get", "/users/me")
  const assinar = (dados = {}, opcoes = {}, segredo = process.env.JWT_SECRET) =>
    jwt.sign({ sub: conta.id, role: "volunteer", tokenVersion: 0, ...dados }, segredo, { algorithm: "HS256", expiresIn: "1m", ...opcoes })
  const entrar = (corpo) => chamar(null, "post", "/sessions", { email: conta.email, password: PALAVRA_PASSE, ...corpo })
  const cookieDe = (res) => res.headers["set-cookie"][0].split(";")[0]
  const renovar = (cookie) => chamar(null, "patch", "/sessions/current").set("Cookie", cookie)
  const linhaDe = (cookie) => RefreshToken.findOne({ where: { tokenHash: hashRefreshToken(cookie.split("=")[1]) } })

  it("um token válido entra; fora de prazo, com outro segredo, sem assinatura ou de uma versão antiga não", async () => {
    assert.equal((await eu(assinar())).status, 200)
    const semAssinatura = jwt.sign({ sub: conta.id, role: "admin", tokenVersion: 0 }, "", { algorithm: "none" })
    const maus = {
      expirado: assinar({}, { expiresIn: -1 }), segredo: assinar({}, {}, "x".repeat(40)), semAssinatura, versao: assinar({ tokenVersion: 1 }),
      inexistente: assinar({ sub: ID_INEXISTENTE }), algoritmo: assinar({}, { algorithm: "HS512" }), lixo: "abc"
    }
    for (const [nome, token] of Object.entries(maus)) assert.equal((await eu(token)).status, 401, nome)
  })
  it("escrever «admin» no token não dá cargo de administrador", async () => {
    assert.equal((await chamar({ token: assinar({ role: "admin" }) }, "get", "/users")).status, 403)
  })
  it("entrar: email sem diferença de maiúsculas, mesma resposta para email e palavra-passe errados", async () => {
    const certo = await entrar({ email: ` ${conta.email.toUpperCase()} ` })
    assert.equal(certo.status, 201)
    assert.match(certo.headers["set-cookie"][0], /HttpOnly; SameSite=Strict/)
    const palavra = await entrar({ password: "errada-123" })
    const email = await entrar({ email: "ninguem@teste.pt" })
    assert.deepEqual([palavra.status, email.status, palavra.body], [401, 401, email.body])
    assert.equal((await entrar({ password: "" })).status, 400)
  })
  it("renovar fora do prazo de 7 dias não funciona", async () => {
    const cookie = cookieDe(await entrar())
    const linha = await linhaDe(cookie)
    const dias = (linha.expiresAt - Date.now()) / 86_400_000
    assert.ok(dias > 6.9 && dias <= 7.01, `${dias} dias`)
    await linha.update({ expiresAt: new Date(Date.now() - 1000) })
    assert.equal((await renovar(cookie)).status, 401)
  })
  it("sair termina a renovação, limpa o cookie e pode repetir-se", async () => {
    const cookie = cookieDe(await entrar())
    const sair = () => chamar(null, "delete", "/sessions/current").set("Cookie", cookie)
    const res = await sair()
    assert.equal(res.status, 204)
    assert.match(res.headers["set-cookie"][0], /^refresh_token=;.*Expires=Thu, 01 Jan 1970/)
    assert.equal((await renovar(cookie)).status, 401)
    assert.equal((await sair()).status, 204)
  })
  it("um cookie só renova uma vez, mesmo com pedidos ao mesmo tempo", async () => {
    const cookie = cookieDe(await entrar())
    const respostas = await Promise.all([renovar(cookie), renovar(cookie), renovar(cookie)])
    assert.deepEqual(respostas.map((r) => r.status).sort(), [200, 401, 401])
  })
  // Fica no fim: gasta o limite deste processo.
  it("ao fim de 20 tentativas pede para esperar", async () => {
    let res
    for (let i = 0; i < 21; i++) {
      res = await entrar({ password: "" })
      if (res.status === 429) break
    }
    assert.equal(res.status, 429)
    assert.match(res.body.message, /Demasiadas tentativas/)
    assert.equal(Number(res.headers["ratelimit-limit"]), 20)
    assert.equal((await eu(conta.token)).status, 200, "quem já entrou continua a usar a app")
  })
})
