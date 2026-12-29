// Presença pelo QR (lido por quem organiza) e pela localização (confirmada pela própria pessoa).
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { chamar, criarCenario, dia, ID_INEXISTENTE } from "../helpers/cenario.mjs"

// Um grau de latitude são cerca de 111 195 m.
const METROS = 1 / 111_195

describe("presenças", () => {
  let c, dono, outro, praia, campanha
  before(async () => {
    c = await criarCenario()
    dono = await c.organizador()
    outro = await c.organizador()
    praia = await c.praia(dono)
    campanha = await c.aDecorrer(dono, praia)
  })
  after(() => c.limpar())

  const inscrita = async (extra, naCampanha = campanha) => {
    const conta = await c.conta()
    return { conta, inscricao: await c.inscricao(naCampanha, conta, extra) }
  }

  describe("pelo QR", () => {
    // O QR traz a campanha e a inscrição; quem o lê envia este pedido.
    const ler = (quem, inscricao, attendance = true, id = campanha.id) => chamar(quem, "patch", `/campaigns/${id}/registrations/${inscricao.id}`, { attendance })

    it("quem organiza marca, ler outra vez não estraga, e dá para anular", async () => {
      const { conta, inscricao } = await inscrita()
      for (const valor of [true, true, false, null]) {
        const res = await ler(dono, inscricao, valor)
        assert.deepEqual([res.status, res.body.attendance, res.body.status], [200, valor, 1])
      }
      await ler(dono, inscricao)
      assert.equal((await chamar(conta, "get", "/users/me/impact")).body.campaignsCount, 1)
    })
    it("outro organizador e a própria pessoa não conseguem", async () => {
      const { conta, inscricao } = await inscrita()
      for (const quem of [outro, conta]) assert.equal((await ler(quem, inscricao)).status, 403)
      assert.equal((await inscricao.reload()).attendance, null)
    })
    it("um QR de outra limpeza não conta para esta", async () => {
      const { inscricao } = await inscrita({}, await c.aDecorrer(dono, praia))
      assert.equal((await ler(dono, inscricao)).status, 404)
    })
    it("o QR de uma inscrição cancelada é recusado", async () => {
      const { inscricao } = await inscrita({ status: 2 })
      assert.ok([400, 404, 409].includes((await ler(dono, inscricao)).status))
      assert.notEqual((await inscricao.reload()).attendance, true)
    })
  })

  describe("pela localização", () => {
    const aqui = (extra = {}) => ({ latitude: Number(praia.latitude), longitude: Number(praia.longitude), accuracy: 10, ...extra })
    const chegar = (conta, corpo = aqui(), id = campanha.id) => chamar(conta, "post", `/campaigns/${id}/check-ins`, corpo)
    const recusada = async (res, codigo) => {
      assert.equal(res.status, 409)
      assert.deepEqual(res.body.errors.code, [codigo])
    }

    it("até 500 m conta; um pouco mais longe não", async () => {
      const { conta, inscricao } = await inscrita()
      await recusada(await chegar(conta, aqui({ latitude: Number(praia.latitude) + 505 * METROS })), "too_far")
      assert.equal((await inscricao.reload()).attendance, null)
      assert.equal((await chegar(conta, aqui({ latitude: Number(praia.latitude) + 495 * METROS }))).status, 200)
      assert.equal((await inscricao.reload()).attendance, true)
    })
    it("com sinal até 200 m conta; mais fraco não", async () => {
      const { conta } = await inscrita()
      await recusada(await chegar(conta, aqui({ accuracy: 201 })), "low_accuracy")
      assert.equal((await chegar(conta, aqui({ accuracy: 200 }))).status, 200)
    })
    it("confirmar duas vezes não dá erro", async () => {
      const { conta } = await inscrita()
      for (let vez = 0; vez < 2; vez++) assert.deepEqual((await chegar(conta)).body, { attendance: true })
    })
    it("com várias praias, basta estar numa delas", async () => {
      const longe = await c.praia(dono, { latitude: 37.1, longitude: -8.5 })
      const varias = await c.aDecorrer(dono, [praia, longe])
      const { conta } = await inscrita({}, varias)
      assert.equal((await chegar(conta, { latitude: 37.1, longitude: -8.5, accuracy: 10 }, varias.id)).status, 200)
    })
    it("inscrição pendente ou cancelada não serve", async () => {
      for (const status of [0, 2]) await recusada(await chegar((await inscrita({ status })).conta), "not_enrolled")
    })
    it("antes do dia, depois do dia e com a limpeza terminada, não", async () => {
      const casos = [
        { status: 1, startDate: dia(2), endDate: dia(2) }, { status: 3, startDate: dia(-5), endDate: dia(-4) },
        { status: 4 }
      ]
      for (const extra of casos) {
        const fora = await c.aDecorrer(dono, praia, extra)
        await recusada(await chegar((await inscrita({}, fora)).conta, aqui(), fora.id), "outside_hours")
      }
    })
    it("recusa coordenadas impossíveis, em falta ou em texto", async () => {
      const { conta } = await inscrita()
      for (const extra of [{ latitude: 91 }, { longitude: -181 }, { latitude: null }, { accuracy: undefined }, { latitude: "41.18" }]) {
        assert.equal((await chegar(conta, aqui(extra))).status, 400, JSON.stringify(extra))
      }
      assert.equal((await chegar(conta, aqui(), "abc")).status, 400)
      assert.equal((await chegar(conta, aqui(), ID_INEXISTENTE)).status, 404)
    })
  })
})
