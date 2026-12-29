// Comentários e fotografias: quando se pode, limites, ordem e registos de outra campanha.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { CampaignPhoto } from "../../models/db.config.js"
import { chamar, criarCenario, ID_INEXISTENTE, PNG } from "../helpers/cenario.mjs"

describe("comentários e fotografias", () => {
  let c, dono, praia, ana, rui
  before(async () => {
    c = await criarCenario()
    dono = await c.organizador()
    praia = await c.praia(dono)
    ana = await c.conta()
    rui = await c.conta()
  })
  after(() => c.limpar())

  describe("comentários", () => {
    const url = (campanha) => `/campaigns/${campanha.id}/comments`
    const comentar = (campanha, conta, body = "Correu bem") => chamar(conta, "post", url(campanha), { body })

    it("só depois de a limpeza terminar, nem mesmo quem organiza", async () => {
      for (const status of [0, 1, 2, 3, 5]) {
        const campanha = await c.campanha(dono, praia, { status })
        assert.equal((await comentar(campanha, dono)).status, 403, `estado ${status}`)
        assert.equal((await chamar(dono, "get", url(campanha))).status, 403, `estado ${status}`)
      }
    })
    it("texto obrigatório, até 8000 caracteres, sem espaços à volta", async () => {
      const campanha = await c.terminada(dono, praia)
      for (const texto of ["", "  ", "x".repeat(8001), 5, null]) assert.equal((await comentar(campanha, dono, texto)).status, 400, String(texto).slice(0, 5))
      assert.equal((await comentar(campanha, dono, "x".repeat(8000))).status, 201)
      const { body } = await comentar(campanha, dono, "  Obrigado  ")
      assert.deepEqual([body.body, body.isVisible, body.user], ["Obrigado", true, { id: dono.id, name: dono.name }])
      assert.equal((await comentar({ id: ID_INEXISTENTE }, dono)).status, 404)
    })
    it("quem cancelou a inscrição não comenta nem lê", async () => {
      const campanha = await c.terminada(dono, praia)
      await c.inscricao(campanha, ana, { status: 2 })
      assert.equal((await comentar(campanha, ana)).status, 403)
      assert.equal((await chamar(ana, "get", url(campanha))).status, 403)
    })
    it("um participante não elimina nem esconde o comentário de outro", async () => {
      const campanha = await c.terminada(dono, praia)
      for (const conta of [ana, rui]) await c.inscricao(campanha, conta)
      const comentario = await c.comentario(campanha, ana)
      assert.equal((await chamar(rui, "delete", `${url(campanha)}/${comentario.id}`)).status, 403)
      assert.equal((await chamar(ana, "patch", `${url(campanha)}/${comentario.id}`, { isVisible: false })).status, 403)
      assert.equal((await chamar(ana, "delete", `${url(campanha)}/${comentario.id}`)).status, 204)
      assert.equal((await chamar(ana, "delete", `${url(campanha)}/${comentario.id}`)).status, 404)
    })
    it("esconder exige verdadeiro ou falso, e o comentário tem de ser desta campanha", async () => {
      const campanha = await c.terminada(dono, praia)
      const comentario = await c.comentario(campanha, dono)
      for (const isVisible of [undefined, "false", 0]) assert.equal((await chamar(dono, "patch", `${url(campanha)}/${comentario.id}`, { isVisible })).status, 400)
      const outra = await c.terminada(dono, praia)
      for (const metodo of ["patch", "delete"]) {
        assert.equal((await chamar(dono, metodo, `${url(outra)}/${comentario.id}`, { isVisible: false })).status, 404)
        assert.equal((await chamar(dono, metodo, `${url(campanha)}/abc`, { isVisible: false })).status, 400)
      }
    })
    it("lista do mais recente para o mais antigo, em páginas, sem contar os escondidos para quem participa", async () => {
      const campanha = await c.terminada(dono, praia)
      await c.inscricao(campanha, ana)
      for (const [i, body] of ["um", "dois", "escondido", "quatro"].entries()) {
        const createdAt = new Date(Date.now() - (10 - i) * 60_000)
        await c.comentario(campanha, dono, { body, isVisible: body !== "escondido", createdAt, created_at: createdAt })
      }
      const ver = async (conta, query = "") => {
        const { body } = await chamar(conta, "get", `${url(campanha)}?${query}`)
        return [body.data.map((x) => x.body), body.total]
      }
      assert.deepEqual(await ver(ana), [["quatro", "dois", "um"], 3])
      assert.deepEqual(await ver(dono, "page=2&pageSize=3"), [["um"], 4])
    })
  })

  describe("fotografias", () => {
    const url = (campanha) => `/campaigns/${campanha.id}/photos`
    const juntar = (campanha, ficheiro = PNG, contentType = "image/png") => chamar(dono, "post", url(campanha)).attach("photo", ficheiro, { filename: "f.png", contentType })

    it("só depois de começar, e só imagens", async () => {
      const futura = await juntar(await c.campanha(dono, praia))
      assert.deepEqual([futura.status, futura.body.errors.code], [400, ["campaign_not_started"]])
      const campanha = await c.aDecorrer(dono, praia)
      assert.equal((await juntar(campanha, PNG, "application/pdf")).status, 400)
      assert.equal((await chamar(dono, "post", url(campanha))).status, 400, "sem ficheiro")
      assert.equal((await chamar(dono, "post", "/campaigns/abc/photos")).status, 400)
      assert.equal((await chamar(dono, "post", url({ id: ID_INEXISTENTE }))).status, 404)
      assert.equal(await CampaignPhoto.count({ where: { campaignId: campanha.id } }), 0)
    })
    it("até 12 por limpeza, mesmo com envios ao mesmo tempo", async () => {
      const campanha = await c.aDecorrer(dono, praia)
      await CampaignPhoto.bulkCreate(Array.from({ length: 11 }, (_, i) => ({ campaignId: campanha.id, userId: dono.id, url: `/uploads/campaigns/${c.marca}-${i}.png`, createdAt: new Date() })))
      const respostas = await Promise.all([juntar(campanha), juntar(campanha)])
      assert.deepEqual(respostas.map((r) => r.status).sort(), [201, 409])
      assert.deepEqual(respostas.find((r) => r.status === 409).body.errors.code, ["too_many_photos"])
    })
    it("uma fotografia não se apaga através de outra campanha", async () => {
      const campanha = await c.aDecorrer(dono, praia)
      const { body } = await juntar(campanha)
      assert.equal((await chamar(dono, "delete", `${url(await c.aDecorrer(dono, praia))}/${body.id}`)).status, 404)
      assert.equal((await chamar(dono, "delete", `${url(campanha)}/abc`)).status, 400)
      assert.equal((await chamar(null, "get", body.url)).status, 200)
      assert.equal((await chamar(dono, "delete", `${url(campanha)}/${body.id}`)).status, 204)
      assert.equal((await chamar(null, "get", body.url)).status, 404)
    })
  })
})
