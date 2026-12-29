// Casos que faltavam em recuperar a palavra-passe e em eliminar a conta.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { Comment, PasswordReset, RefreshToken, Registration, User } from "../../models/db.config.js"
import { hashRefreshToken } from "../../utils/auth.js"
import { chamar, criarCenario, PALAVRA_PASSE } from "../helpers/cenario.mjs"

const NOVA = "Outra-palavra-1"
let c, dono, praia
before(async () => {
  c = await criarCenario()
  dono = await c.organizador()
  praia = await c.praia(dono)
})
after(() => c.limpar())
const entrar = (conta, password) => chamar(null, "post", "/sessions", { email: conta.email, password })

describe("recuperar a palavra-passe", () => {
  const CODIGO = "042137"
  // O código só existe no email: aqui grava-se um conhecido, com o mesmo resumo que a API usa.
  const comCodigo = async (conta, extra = {}) => {
    await PasswordReset.upsert({
      userId: conta.id, codeHash: hashRefreshToken(`password-reset:${conta.id}:${CODIGO}`), attempts: 0,
      expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), ...extra
    })
    return conta
  }
  const trocar = (conta, extra = {}) => chamar(null, "patch", "/password-resets", { email: conta.email, code: CODIGO, newPassword: NOVA, ...extra })
  const linha = (conta) => PasswordReset.findByPk(conta.id)

  it("o código serve uma vez, mesmo usado duas vezes ao mesmo tempo", async () => {
    const conta = await comCodigo(await c.conta())
    assert.deepEqual((await Promise.all([trocar(conta), trocar(conta)])).map((r) => r.status).sort(), [204, 400])
    assert.equal(await linha(conta), null)
    assert.equal((await entrar(conta, NOVA)).status, 201)
    assert.equal((await entrar(conta, PALAVRA_PASSE)).status, 401)
  })
  it("dura uma hora e deixa de servir logo que expira", async () => {
    const conta = await c.conta()
    assert.equal((await chamar(null, "post", "/password-resets", { email: conta.email.toUpperCase() })).status, 202)
    const minutos = ((await linha(conta)).expiresAt - Date.now()) / 60_000
    assert.ok(minutos > 58 && minutos <= 60.1, `${minutos} minutos`)
    await comCodigo(conta, { expiresAt: new Date(Date.now() - 1000) })
    assert.deepEqual((await trocar(conta)).body.errors.code, ["invalid_code"])
  })
  it("o código de uma pessoa não serve para outra", async () => {
    const ana = await comCodigo(await c.conta())
    const rui = await comCodigo(await c.conta(), { codeHash: "0".repeat(64) })
    assert.equal((await trocar(rui)).status, 400)
    assert.equal((await linha(rui)).attempts, 1)
    assert.equal((await linha(ana)).attempts, 0)
  })
  it("uma palavra-passe curta não gasta tentativas; à quarta errada ainda há mais uma", async () => {
    const conta = await comCodigo(await c.conta(), { attempts: 4 })
    assert.equal((await trocar(conta, { newPassword: "1234567" })).status, 400)
    assert.equal((await linha(conta)).attempts, 4)
    assert.equal((await trocar(conta)).status, 204)
  })
  it("termina as outras sessões; uma conta bloqueada não recebe código nem o usa", async () => {
    const conta = await comCodigo(await c.conta())
    assert.equal((await trocar(conta)).status, 204)
    assert.equal((await chamar(conta, "get", "/users/me")).status, 401)
    const bloqueada = await c.bloqueado()
    assert.equal((await chamar(null, "post", "/password-resets", { email: bloqueada.email })).status, 202)
    assert.equal(await linha(bloqueada), null)
    assert.equal((await trocar(await comCodigo(bloqueada))).status, 400)
  })
})

describe("eliminar a conta (limite de 10 por 15 minutos)", () => {
  const eliminar = (conta, password = PALAVRA_PASSE) => chamar(conta, "delete", "/users/me", { password })

  it("cancela só o que está para vir; presenças e comentários ficam sem nome", async () => {
    const conta = await c.conta({ phone: "912345678" })
    const futura = await c.inscricao(await c.campanha(dono, praia, { vacancies: 1 }), conta)
    const passada = await c.terminada(dono, praia)
    const presenca = await c.inscricao(passada, conta, { attendance: true })
    const comentario = await c.comentario(passada, conta)
    await c.pedido(conta)
    const cookie = (await entrar(conta, PALAVRA_PASSE)).headers["set-cookie"][0].split(";")[0]

    assert.equal((await eliminar(conta)).status, 204)
    assert.equal((await futura.reload()).status, 2)
    await presenca.reload()
    assert.deepEqual([presenca.status, presenca.attendance], [1, true])
    const { body } = await chamar(dono, "get", `/campaigns/${passada.id}/comments`)
    assert.deepEqual(body.data.map((x) => [x.id, x.user.name]), [[comentario.id, "Conta eliminada"]])
    assert.equal((await chamar(dono, "get", `/campaigns/${passada.id}`)).body.metrics.attendedCount, 1)

    assert.equal((await chamar(null, "patch", "/sessions/current").set("Cookie", cookie)).status, 401)
    assert.equal(await RefreshToken.count({ where: { userId: conta.id } }), 0)
    const linha = JSON.stringify(await User.findByPk(conta.id))
    for (const dado of [conta.email, conta.name, "912345678", "1995-01-01"]) assert.ok(!linha.includes(dado), dado)
    assert.equal((await chamar(null, "post", "/users", { name: "Outra", email: conta.email, password: PALAVRA_PASSE, birthDate: "1990-01-01" })).status, 201, "o email fica livre")
  })
  it("quem organiza sai quando já não tem limpezas por terminar", async () => {
    const organizador = await c.organizador()
    const campanha = await c.campanha(organizador, praia, { status: 0 })
    assert.deepEqual((await eliminar(organizador)).body.errors.code, ["has_open_campaigns"])
    await campanha.update({ status: 4 })
    assert.equal((await eliminar(organizador)).status, 204)
    const publica = await chamar(null, "get", `/campaigns/public/${campanha.id}`)
    assert.deepEqual([publica.status, publica.body.organizerName], [200, "Conta eliminada"])
  })
  it("sem palavra-passe ou com outra, nada muda", async () => {
    const conta = await c.conta()
    for (const password of ["", "errada-123", 5]) assert.equal((await eliminar(conta, password)).status, 400)
    assert.equal((await chamar(conta, "get", "/users/me")).body.name, conta.name)
  })
  it("um administrador pode sair se houver outro", async () => {
    const [um] = [await c.admin(), await c.admin()]
    assert.equal((await eliminar(um)).status, 204)
    assert.equal((await User.findByPk(um.id)).isAdmin, false)
    assert.equal(await Registration.count({ where: { userId: um.id } }) + (await Comment.count({ where: { userId: um.id } })), 0)
  })
})
