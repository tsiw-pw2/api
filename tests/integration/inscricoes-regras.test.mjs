// Regras de inscrição: vagas, idade, estado da campanha, cancelar e voltar, e o que cada pessoa pode mudar.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { Registration, User } from "../../models/db.config.js"
import { toIsoDateOnly } from "../../scripts/seed/dates.mjs"
import { chamar, criarCenario, dia, ID_INEXISTENTE } from "../helpers/cenario.mjs"

// Data de nascimento de quem faz `anos` daqui a `dias` dias.
const nascido = (anos, dias = 0) => {
  const hoje = new Date()
  return toIsoDateOnly(new Date(hoje.getFullYear() - anos, hoje.getMonth(), hoje.getDate() + dias))
}
const inscrever = (campanha, conta) => chamar(conta, "post", `/campaigns/${campanha.id}/registrations`)
const mudar = (campanha, inscricao, conta, corpo) => chamar(conta, "patch", `/campaigns/${campanha.id}/registrations/${inscricao.id}`, corpo)
const ocupadas = (campanha) => Registration.count({ where: { campaignId: campanha.id, status: [0, 1] } })
const recusada = (res, codigo) => {
  assert.equal(res.status, 403)
  assert.deepEqual(res.body.errors.code, [codigo])
}

describe("regras de inscrição", () => {
  let c, dono, praia, ana, rui
  before(async () => {
    c = await criarCenario()
    dono = await c.organizador()
    praia = await c.praia(dono)
    ana = await c.conta()
    rui = await c.conta()
  })
  after(() => c.limpar())

  describe("vagas", () => {
    it("a última vaga entra e a seguinte é recusada", async () => {
      const campanha = await c.campanha(dono, praia, { vacancies: 2 })
      await c.inscricao(campanha, dono)
      assert.equal((await inscrever(campanha, ana)).status, 201)
      recusada(await inscrever(campanha, rui), "campaign_full")
      assert.equal(await ocupadas(campanha), 2)
    })
    it("duas pessoas ao mesmo tempo para a última vaga: entra uma só", async () => {
      for (let vez = 0; vez < 3; vez++) {
        const campanha = await c.campanha(dono, praia, { vacancies: 1 })
        const respostas = await Promise.all([inscrever(campanha, ana), inscrever(campanha, rui)])
        assert.deepEqual(respostas.map((r) => r.status).sort(), [201, 403])
        recusada(respostas.find((r) => r.status === 403), "campaign_full")
        assert.equal(await ocupadas(campanha), 1)
      }
    })
    it("a mesma pessoa a tocar duas vezes fica com uma inscrição", async () => {
      const campanha = await c.campanha(dono, praia)
      const respostas = await Promise.all([inscrever(campanha, ana), inscrever(campanha, ana)])
      assert.deepEqual(respostas.map((r) => r.status).sort(), [201, 403])
      assert.equal(await Registration.count({ where: { campaignId: campanha.id } }), 1)
    })
    it("uma inscrição pendente ocupa lugar e uma cancelada não", async () => {
      const campanha = await c.campanha(dono, praia, { vacancies: 1 })
      const pendente = await c.inscricao(campanha, rui, { status: 0 })
      recusada(await inscrever(campanha, ana), "campaign_full")
      await pendente.update({ status: 2 })
      assert.equal((await inscrever(campanha, ana)).status, 201)
    })
  })

  describe("idade", () => {
    const tentar = async (birthDate) => inscrever(await c.campanha(dono, praia), await c.conta({ birthDate }))
    it("com 16 anos feitos hoje pode", async () => {
      assert.equal((await tentar(nascido(16))).status, 201)
    })
    it("quem faz 16 amanhã ainda não pode", async () => {
      recusada(await tentar(nascido(16, 1)), "under_age")
    })
    it("sem data de nascimento não pode, e a app sabe porquê antes de tentar", async () => {
      const campanha = await c.campanha(dono, praia)
      const semData = await c.conta({ birthDate: null })
      const { body } = await chamar(semData, "get", `/campaigns/${campanha.id}`)
      assert.deepEqual([body.viewerCanEnroll, body.viewerEnrollBlockReason], [false, "profile_incomplete"])
      recusada(await inscrever(campanha, semData), "profile_incomplete")
      await User.update({ birthDate: "1990-01-01" }, { where: { id: semData.id } })
      assert.equal((await inscrever(campanha, semData)).status, 201)
    })
  })

  // Cada pessoa tem 10 tentativas por 15 minutos: daqui em diante entra outra.
  describe("estado da campanha", () => {
    let eva
    before(async () => { eva = await c.conta() })
    for (const [nome, status] of [["encerrada", 2], ["em curso", 3], ["concluída", 4], ["cancelada", 5]]) {
      it(`${nome}: não aceita inscrições`, async () => {
        const campanha = await c.campanha(dono, praia, { status })
        recusada(await inscrever(campanha, eva), "campaign_closed")
        assert.equal(await ocupadas(campanha), 0)
      })
    }
    it("planeada: já aceita inscrições", async () => {
      const campanha = await c.campanha(dono, praia, { status: 0 })
      assert.equal((await inscrever(campanha, eva)).status, 201)
      assert.equal(await ocupadas(campanha), 1)
    })
    it("aberta mas já começada: não aceita", async () => {
      recusada(await inscrever(await c.campanha(dono, praia, { startDate: dia(-1), endDate: dia(1) }), eva), "campaign_started")
    })
    it("que não existe ou foi eliminada: 404", async () => {
      const eliminada = await c.campanha(dono, praia)
      await eliminada.destroy()
      for (const id of [ID_INEXISTENTE, eliminada.id]) assert.equal((await inscrever({ id }, eva)).status, 404)
    })
  })

  describe("cancelar e voltar", () => {
    let eva
    before(async () => { eva = await c.conta() })
    it("reaproveita a mesma inscrição, confirmada e sem a presença antiga", async () => {
      const campanha = await c.campanha(dono, praia, { vacancies: 1 })
      const { body: primeira } = await inscrever(campanha, eva)
      assert.equal((await mudar(campanha, primeira, eva, { status: 2 })).body.status, 2)
      await Registration.update({ attendance: false }, { where: { id: primeira.id } })
      const outraVez = await inscrever(campanha, eva)
      assert.equal(outraVez.status, 201)
      assert.deepEqual([outraVez.body.id, outraVez.body.status, outraVez.body.attendance], [primeira.id, 1, null])
      assert.equal(await Registration.count({ where: { campaignId: campanha.id }, paranoid: false }), 1)
    })
    it("quem cancelou não volta se a vaga entretanto foi ocupada", async () => {
      const campanha = await c.campanha(dono, praia, { vacancies: 1 })
      await c.inscricao(campanha, eva, { status: 2 })
      await c.inscricao(campanha, rui)
      recusada(await inscrever(campanha, eva), "campaign_full")
    })
  })

  describe("mudar uma inscrição", () => {
    let campanha, inscricao
    before(async () => {
      campanha = await c.campanha(dono, praia)
      inscricao = await c.inscricao(campanha, ana, { status: 0 })
    })
    it("a própria pessoa só cancela: não se confirma, não marca presença, não muda de função", async () => {
      for (const corpo of [{ status: 1 }, { attendance: true }, { role: 1 }, {}]) {
        assert.equal((await mudar(campanha, inscricao, ana, corpo)).status, 403, JSON.stringify(corpo))
      }
      // Ao cancelar, o resto do pedido é ignorado.
      const res = await mudar(campanha, inscricao, ana, { status: 2, attendance: true, role: 1 })
      assert.deepEqual([res.status, res.body.status, res.body.attendance, res.body.role], [200, 2, null, 0])
      await inscricao.update({ status: 0 })
    })
    it("numa limpeza concluída, a própria pessoa já não cancela", async () => {
      const concluida = await c.campanha(dono, praia, { status: 4 })
      const antiga = await c.inscricao(concluida, ana, { status: 1, attendance: true })
      const res = await mudar(concluida, antiga, ana, { status: 2 })
      assert.deepEqual([res.status, res.body.errors.code], [409, ["campaign_completed"]])
      assert.equal((await antiga.reload()).status, 1)
    })
    it("quem organiza confirma e muda a função; valores fora da lista são recusados", async () => {
      const res = await mudar(campanha, inscricao, dono, { status: 1, role: 1 })
      assert.deepEqual([res.status, res.body.status, res.body.role], [200, 1, 1])
      for (const corpo of [{ status: 3 }, { status: -1 }, { status: "x" }, { role: 2 }, { attendance: "sim" }, { attendance: 1 }]) {
        assert.equal((await mudar(campanha, inscricao, dono, corpo)).status, 400, JSON.stringify(corpo))
      }
      await inscricao.reload()
      assert.deepEqual([inscricao.status, inscricao.role, inscricao.attendance], [1, 1, null])
    })
    it("estado ou função a null são recusados", async () => {
      await inscricao.update({ status: 1 })
      assert.equal((await mudar(campanha, inscricao, dono, { status: null })).status, 400)
    })
    it("pela campanha errada ou com ids inválidos não a encontra", async () => {
      const outra = await c.campanha(dono, praia)
      assert.equal((await mudar(outra, inscricao, dono, { status: 2 })).status, 404)
      assert.equal((await mudar(campanha, { id: ID_INEXISTENTE }, dono, { status: 2 })).status, 404)
      assert.equal((await mudar(campanha, { id: "abc" }, dono, { status: 2 })).status, 400)
    })
  })

  it("lista de inscritos: por nome, filtrada por estado e em páginas", async () => {
    const campanha = await c.campanha(dono, praia)
    for (const [name, status] of [["Zé", 1], ["Berta", 1], ["Alda", 0], ["Carlos", 2]]) await c.inscricao(campanha, await c.conta({ name }), { status })
    const listar = async (query) => (await chamar(dono, "get", `/campaigns/${campanha.id}/registrations?${query}`)).body
    const nomes = (lista) => lista.data.map((linha) => linha.user.name)
    assert.deepEqual(nomes(await listar("")), ["Alda", "Berta", "Carlos", "Zé"])
    assert.deepEqual(nomes(await listar("status=1")), ["Berta", "Zé"])
    const segunda = await listar("page=2&pageSize=3")
    assert.deepEqual([nomes(segunda), segunda.total, segunda.page], [["Zé"], 4, 2])
    assert.ok(segunda.links.prev && !segunda.links.next)
    assert.equal((await chamar(dono, "get", `/campaigns/${campanha.id}/registrations?status=7`)).status, 400)
  })
})
