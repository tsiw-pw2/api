// Recolhas: limites das quantidades e pesos, reenvios, totais da campanha e listagem.
import { describe, it, before, beforeEach, after } from "node:test"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { WasteCollection } from "../../models/db.config.js"
import { chamar, criarCenario, dia, ID_INEXISTENTE } from "../helpers/cenario.mjs"

describe("recolhas de resíduos", () => {
  let c, dono, praia, outraPraia, categoria, garrafa, campanha, url
  before(async () => {
    c = await criarCenario()
    dono = await c.organizador()
    praia = await c.praia(dono)
    outraPraia = await c.praia(dono)
    categoria = await c.categoria()
    // 500 g por unidade no catálogo.
    garrafa = await c.residuo(categoria)
  })
  beforeEach(async () => {
    campanha = await c.aDecorrer(dono, [praia, outraPraia])
    url = `/campaigns/${campanha.id}/waste-collections`
  })
  after(() => c.limpar())
  const registar = (extra = {}) => chamar(dono, "post", url, { beachId: praia.id, wasteId: garrafa.id, unitQuantity: 1, ...extra })
  const metricas = async () => (await chamar(dono, "get", `/campaigns/${campanha.id}`)).body.metrics

  it("aceita os limites e recusa o que passa deles, sem gravar nada", async () => {
    const maus = [
      { unitQuantity: 0 }, { unitQuantity: -1 }, { unitQuantity: 100_000_001 }, { unitQuantity: "abc" }, { unitQuantity: undefined },
      { actualWeightKg: -0.001 }, { actualWeightKg: 100_000 }, { actualWeightKg: "abc" }
    ]
    for (const extra of maus) assert.equal((await registar(extra)).status, 400, JSON.stringify(extra))
    assert.equal(await WasteCollection.count({ where: { campaignId: campanha.id } }), 0)
    const res = await registar({ unitQuantity: 100_000_000, actualWeightKg: 99_999.999 })
    assert.deepEqual([res.status, res.body.unitQuantity, Number(res.body.actualWeightKg)], [201, 100_000_000, 99_999.999])
    assert.equal((await registar()).status, 400, "a soma também respeita o limite")
  })
  it("numa limpeza cancelada não se regista nada", async () => {
    await campanha.update({ status: 5 })
    const res = await registar()
    assert.deepEqual([res.status, res.body.errors.code], [409, ["campaign_cancelled"]])
    assert.equal(await WasteCollection.count({ where: { campaignId: campanha.id } }), 0)
  })
  describe("quem tem inscrição", () => {
    const link = async (conta) => Boolean((await chamar(conta, "get", `/campaigns/${campanha.id}`)).body.links.recordWaste)
    const pesar = (conta, extra = {}) => chamar(conta, "post", url, { beachId: praia.id, wasteId: garrafa.id, unitQuantity: 1, actualWeightKg: 2, ...extra })
    let voluntario
    before(async () => { voluntario = await c.conta() })

    it("regista com a inscrição confirmada, e os pesos somam-se aos de quem organiza", async () => {
      await c.inscricao(campanha, voluntario)
      assert.equal(await link(voluntario), true)
      assert.equal((await registar({ actualWeightKg: 3 })).status, 201)
      const res = await pesar(voluntario)
      assert.deepEqual([res.status, Number(res.body.actualWeightKg)], [201, 5])
    })
    it("não regista sem inscrição, por confirmar ou cancelada", async () => {
      assert.deepEqual([await link(voluntario), (await pesar(voluntario)).status], [false, 403])
      const inscricao = await c.inscricao(campanha, voluntario, { status: 0 })
      for (const status of [0, 2]) {
        await inscricao.update({ status })
        assert.deepEqual([await link(voluntario), (await pesar(voluntario)).status], [false, 403], `estado ${status}`)
      }
    })
    it("não regista depois de terminada, mas o reenvio do que já chegou é aceite", async () => {
      await c.inscricao(campanha, voluntario)
      const clientId = randomUUID()
      assert.equal((await pesar(voluntario, { clientId })).status, 201)
      await campanha.update({ status: 4 })
      assert.equal(await link(voluntario), false)
      const res = await pesar(voluntario)
      assert.deepEqual([res.status, res.body.errors.code], [409, ["campaign_completed"]])
      assert.equal((await pesar(voluntario, { clientId })).status, 201)
      assert.equal((await registar()).status, 201, "quem organiza ainda acerta os pesos")
    })
    it("não altera nem elimina registos, nem os que criou", async () => {
      await c.inscricao(campanha, voluntario)
      const { body } = await pesar(voluntario)
      assert.equal((await chamar(voluntario, "patch", `${url}/${body.id}`, { unitQuantity: 9 })).status, 403)
      assert.equal((await chamar(voluntario, "delete", `${url}/${body.id}`)).status, 403)
    })
    it("não regista antes de começar nem numa cancelada", async () => {
      await c.inscricao(campanha, voluntario)
      await campanha.update({ status: 5 })
      assert.deepEqual([await link(voluntario), (await pesar(voluntario)).status], [false, 409])
      await campanha.update({ status: 1, startDate: dia(5), endDate: dia(5) })
      assert.deepEqual([await link(voluntario), (await pesar(voluntario)).status], [false, 400])
    })
  })
  it("unidades com casas decimais são recusadas", async () => {
    assert.equal((await registar({ unitQuantity: 1.5 })).status, 400)
  })
  it("só aceita praias da campanha e resíduos que existam no catálogo", async () => {
    const fora = await c.praia(dono)
    const eliminado = await c.residuo(categoria)
    await eliminado.destroy()
    for (const extra of [{ beachId: fora.id }, { beachId: "abc" }, { beachId: undefined }, { wasteId: ID_INEXISTENTE }, { wasteId: eliminado.id }, { wasteId: undefined }]) {
      assert.equal((await registar(extra)).status, 400, JSON.stringify(extra))
    }
    assert.equal((await chamar(dono, "post", `/campaigns/${ID_INEXISTENTE}/waste-collections`, {})).status, 404)
  })
  it("reenviar o mesmo registo não soma, mesmo que o peso venha diferente", async () => {
    const clientId = randomUUID()
    const primeiro = await registar({ clientId, actualWeightKg: 2.5 })
    const segundo = await registar({ clientId, actualWeightKg: 9 })
    assert.deepEqual([segundo.status, segundo.body.id, Number(segundo.body.actualWeightKg), segundo.body.unitQuantity], [201, primeiro.body.id, 2.5, 1])
    const novo = await registar({ clientId: randomUUID(), actualWeightKg: 1.25 })
    assert.deepEqual([Number(novo.body.actualWeightKg), novo.body.unitQuantity], [3.75, 2])
  })
  it("os totais usam o peso real e, sem ele, a estimativa do catálogo", async () => {
    const lata = await c.residuo(categoria, { averageWeightGrams: 20 })
    await registar({ unitQuantity: 4 })
    await registar({ wasteId: lata.id, unitQuantity: 10, actualWeightKg: 1.5 })
    const m = await metricas()
    assert.deepEqual([m.wasteCollectionsCount, m.totalWasteUnits, m.totalActualWeightKg, m.totalImpactWeightKg], [2, 14, 1.5, 3.5])
    assert.deepEqual(m.wasteByType, [{ typeName: categoria.name, units: 14, weightKg: 3.5 }])
  })
  it("corrigir substitui em vez de somar; eliminar tira dos totais e registar de novo começa do zero", async () => {
    const { body } = await registar({ unitQuantity: 5, actualWeightKg: 5 })
    const corrigir = (corpo) => chamar(dono, "patch", `${url}/${body.id}`, corpo)
    assert.equal(Number((await corrigir({ actualWeightKg: 3 })).body.actualWeightKg), 3)
    const semPeso = (await corrigir({ actualWeightKg: null, unitQuantity: 2 })).body
    assert.deepEqual([semPeso.actualWeightKg, semPeso.unitQuantity], [null, 2])
    for (const corpo of [{ unitQuantity: 0 }, { unitQuantity: 100_000_001 }, { actualWeightKg: -1 }, { actualWeightKg: 100_000 }]) {
      assert.equal((await corrigir(corpo)).status, 400, JSON.stringify(corpo))
    }
    assert.equal((await chamar(dono, "delete", `${url}/${body.id}`)).status, 204)
    assert.equal((await metricas()).totalImpactWeightKg, 0)
    assert.equal((await corrigir({ unitQuantity: 1 })).status, 404)
    const denovo = await registar({ actualWeightKg: 1 })
    assert.deepEqual([denovo.body.unitQuantity, Number(denovo.body.actualWeightKg)], [1, 1])
  })
  it("uma recolha não se altera através de outra campanha", async () => {
    const { body } = await registar()
    const outra = await c.aDecorrer(dono, praia)
    for (const metodo of ["patch", "delete"]) {
      assert.equal((await chamar(dono, metodo, `/campaigns/${outra.id}/waste-collections/${body.id}`, { unitQuantity: 9 })).status, 404)
      assert.equal((await chamar(dono, metodo, `${url}/abc`, {})).status, 400)
      assert.equal((await chamar(dono, metodo, `${url}/${ID_INEXISTENTE}`, {})).status, 404)
    }
  })
  it("uma inscrição pendente ou cancelada não dá acesso às recolhas", async () => {
    for (const status of [0, 2]) {
      const pessoa = await c.conta()
      await c.inscricao(campanha, pessoa, { status })
      assert.equal((await chamar(pessoa, "get", url)).status, 403)
    }
  })
  it("lista da mais recente para a mais antiga, por praia e em páginas", async () => {
    const criadas = []
    for (const [i, onde] of [praia, praia, outraPraia].entries()) {
      const createdAt = new Date(Date.now() - (3 - i) * 60_000)
      criadas.push((await c.recolha(campanha, onde, await c.residuo(categoria), dono, { createdAt, created_at: createdAt })).id)
    }
    const listar = async (query) => (await chamar(dono, "get", `${url}?${query}`)).body
    const ids = (lista) => lista.data.map((r) => r.id)
    assert.deepEqual(ids(await listar("")), criadas.toReversed())
    assert.deepEqual(ids(await listar(`beachId=${outraPraia.id}`)), [criadas[2]])
    const pagina = await listar("page=2&pageSize=2")
    assert.deepEqual([ids(pagina), pagina.total], [[criadas[0]], 3])
    const fora = await c.praia(dono)
    for (const id of ["abc", fora.id]) assert.equal((await chamar(dono, "get", `${url}?beachId=${id}`)).status, 400)
  })
})
