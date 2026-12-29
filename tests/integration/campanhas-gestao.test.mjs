// Campanhas: validação, mudanças de estado, eliminar, filtros, ordem, páginas e o que é público.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { Campaign } from "../../models/db.config.js"
import { chamar, criarCenario, dia, ID_INEXISTENTE } from "../helpers/cenario.mjs"

describe("gestão de campanhas", () => {
  let c, dono, praia, praiaDeFaro
  before(async () => {
    c = await criarCenario()
    dono = await c.organizador()
    praia = await c.praia(dono)
    const res = await chamar(dono, "post", "/beaches", { name: c.nome("Praia"), municipality: `${c.concelho} Sul`, district: "faro", latitude: 37, longitude: -8 })
    praiaDeFaro = res.body
  })
  after(() => c.limpar())

  const corpo = (extra = {}) => ({
    title: c.nome("Limpeza"), startDate: dia(5), endDate: dia(6), meetingTime: "09:00", status: "aberta_inscricoes", information: "Junto ao bar",
    district: "porto", beachIds: [praia.id], ...extra
  })
  const criar = (extra) => chamar(dono, "post", "/campaigns", corpo(extra))
  const ver = async (id, conta = dono) => (await chamar(conta, "get", `/campaigns/${id}`)).body

  describe("validação", () => {
    it("cria e devolve o que foi enviado, com quem criou como organizador", async () => {
      const enviado = corpo({ vacancies: 100_000, endTime: "12:00", whatToBring: ["Luvas"], title: "x".repeat(200) })
      const res = await chamar(dono, "post", "/campaigns", enviado)
      assert.equal(res.status, 201)
      assert.equal(res.headers.location, `/campaigns/${res.body.id}`)
      const v = await ver(res.body.id)
      assert.deepEqual(
        [v.title, v.startDate, v.endDate, v.meetingTime, v.endTime, v.vacancies, v.whatToBring, v.editStatus, v.organizer.id, v.beaches.map((b) => b.id)],
        [enviado.title, dia(5), dia(6), "09:00", "12:00", 100_000, ["Luvas"], "aberta_inscricoes", dono.id, [praia.id]]
      )
    })
    it("recusa campos em falta, fora do limite ou que não combinam", async () => {
      const maus = [
        { title: "" }, { title: "x".repeat(256) }, { information: "x".repeat(8001) }, { startDate: "" }, { startDate: "amanhã" }, { startDate: "31/02/2030" },
        { endDate: dia(4) }, { meetingTime: "" }, { status: "outro" }, { district: "atlantida" }, { district: "" }, { beachIds: [] }, { beachIds: undefined },
        { beachIds: [ID_INEXISTENTE] }, { beachIds: [praiaDeFaro.id] }, { beachIds: [praia.id, praiaDeFaro.id] },
        { vacancies: 0 }, { vacancies: 100_001 }, { vacancies: 2.5 }, { endDate: dia(5), endTime: "09:00" }, { endTime: "24:00" },
        { meetingLocation: "x".repeat(256) }, { whatToBring: "Luvas" }, { whatToBring: ["x".repeat(256)] }
      ]
      const antes = await Campaign.count({ where: { organizerId: dono.id } })
      for (const extra of maus) assert.equal((await criar(extra)).status, 400, JSON.stringify(extra).slice(0, 80))
      assert.equal(await Campaign.count({ where: { organizerId: dono.id } }), antes)
    })
    it("o título aceita 255 caracteres e a data também no formato português", async () => {
      const res = await criar({ title: "x".repeat(255), startDate: dia(5).split("-").reverse().join("/"), endDate: "" })
      assert.equal(res.status, 201)
      const { startDate, endDate } = await ver(res.body.id)
      assert.deepEqual([startDate, endDate], [dia(5), dia(5)])
    })
    for (const [nome, extra] of Object.entries({
      "hora impossível": { meetingTime: "99:99" }, "hora em texto": { meetingTime: "nove" }, "dia que não existe": { startDate: "2030-02-30", endDate: "2030-02-30" },
      "título que não é texto": { title: 123 }, "estado com nome interno do JavaScript": { status: "toString" }
    })) {
      it(`${nome}: 400`, async () => {
        assert.equal((await criar(extra)).status, 400)
      })
    }
    it("editar exige os campos principais e uma campanha que exista", async () => {
      const { id } = (await criar()).body
      const res = await chamar(dono, "patch", `/campaigns/${id}`, {})
      assert.equal(res.status, 400)
      assert.deepEqual(Object.keys(res.body.errors).sort(), ["meetingtime", "startdate", "status", "title"])
      assert.equal((await chamar(dono, "patch", `/campaigns/${ID_INEXISTENTE}`, corpo())).status, 404)
      assert.equal((await chamar(dono, "delete", `/campaigns/${ID_INEXISTENTE}`)).status, 404)
      assert.equal((await chamar(dono, "get", `/campaigns/${ID_INEXISTENTE}`)).status, 404)
    })
  })

  describe("mudanças de estado", () => {
    it("percorre o ciclo normal e cada estado abre e fecha o que deve", async () => {
      const campanha = await c.campanha(dono, praia, { status: 0 })
      const pessoa = await c.conta()
      const esperado = {
        planeada: { inscrever: true, publica: 404 }, aberta_inscricoes: { inscrever: true, publica: 200 },
        encerrada_inscricoes: { inscrever: false, publica: 200 }, em_progresso: { inscrever: false, publica: 200 }, concluida: { inscrever: false, publica: 200 }
      }
      for (const [status, regra] of Object.entries(esperado)) {
        assert.equal((await chamar(dono, "patch", `/campaigns/${campanha.id}`, corpo({ status }))).status, 200, status)
        const v = await ver(campanha.id, pessoa)
        assert.deepEqual([v.editStatus, v.viewerCanEnroll], [status, regra.inscrever], status)
        assert.equal((await chamar(null, "get", `/campaigns/public/${campanha.id}`)).status, regra.publica, status)
      }
    })
    it("concluída não volta atrás, mas o resto ainda se pode acertar", async () => {
      const campanha = await c.campanha(dono, praia, { status: 4 })
      for (const status of ["planeada", "aberta_inscricoes", "encerrada_inscricoes", "em_progresso", "cancelada"]) {
        const res = await chamar(dono, "patch", `/campaigns/${campanha.id}`, corpo({ status }))
        assert.deepEqual([res.status, res.body.errors?.code], [409, ["campaign_completed"]], status)
      }
      const res = await chamar(dono, "patch", `/campaigns/${campanha.id}`, corpo({ status: "concluida", title: "Título acertado" }))
      assert.deepEqual([res.status, res.body.title], [200, "Título acertado"])
    })
    it("cancelar tira do mapa, mas quem estava inscrito continua a vê-la como cancelada", async () => {
      const so = await c.praia(dono)
      const campanha = await c.campanha(dono, so)
      const pessoa = await c.conta()
      await c.inscricao(campanha, pessoa)
      const noMapa = async () => (await chamar(null, "get", "/campaigns/public-map")).body.items.some((pin) => pin.beachId === so.id)
      assert.equal(await noMapa(), true)
      assert.equal((await chamar(dono, "patch", `/campaigns/${campanha.id}`, corpo({ status: "cancelada" }))).status, 200)
      assert.equal(await noMapa(), false)
      const { data } = (await chamar(pessoa, "get", "/users/me/registrations")).body
      assert.equal(data.find((r) => r.campaign.id === campanha.id).campaign.statusKey, "cancelada")
    })
    it("eliminada deixa de aparecer em todo o lado", async () => {
      const campanha = await c.campanha(dono, praia)
      const pessoa = await c.conta()
      await c.inscricao(campanha, pessoa)
      assert.equal((await chamar(dono, "delete", `/campaigns/${campanha.id}`)).status, 204)
      for (const caminho of [`/campaigns/${campanha.id}`, `/campaigns/public/${campanha.id}`, `/campaigns/${campanha.id}/registrations`]) {
        assert.equal((await chamar(dono, "get", caminho)).status, 404, caminho)
      }
      assert.equal((await chamar(pessoa, "get", "/users/me/registrations")).body.total, 0)
      assert.equal((await chamar(dono, "delete", `/campaigns/${campanha.id}`)).status, 404)
    })
  })

  it("uma praia só se elimina depois de sair de todas as campanhas, mesmo terminadas ou canceladas", async () => {
    const usada = await c.praia(dono)
    const eliminar = () => chamar(dono, "delete", `/beaches/${usada.id}`)
    for (const status of [1, 4, 5]) {
      const campanha = await c.campanha(dono, usada, { status })
      const res = await eliminar()
      assert.equal(res.status, 409, `estado ${status}`)
      assert.ok(res.body.errors.beach)
      await campanha.destroy()
    }
    assert.equal((await eliminar()).status, 204)
    assert.equal((await chamar(dono, "get", `/beaches/${usada.id}`)).status, 404)
  })

  describe("listagem", () => {
    let gestor, areal, ids
    before(async () => {
      gestor = await c.organizador()
      areal = await c.praia(gestor)
      ids = {}
      const nova = async (nome, inicio, extra = {}) => {
        ids[nome] = (await c.campanha(gestor, areal, { startDate: dia(inicio), endDate: dia(inicio), title: `${nome} 100%_${c.marca}`, ...extra })).id
      }
      await nova("cedo", 20)
      await nova("meio", 30, { status: 2 })
      await nova("tarde", 40, { districtCode: "faro" })
    })
    const listar = async (query, conta = gestor) => (await chamar(conta, "get", `/campaigns?${new URLSearchParams(query)}`))
    const nomes = async (query, conta) => {
      const res = await listar(query, conta)
      assert.equal(res.status, 200)
      return res.body.data.map((x) => Object.keys(ids).find((nome) => ids[nome] === x.id) ?? "outra")
    }

    it("da data mais distante para a mais próxima", async () => {
      assert.deepEqual(await nomes({ scope: "organizing" }), ["tarde", "meio", "cedo"])
    })
    it("com order=soonest, da mais próxima para a mais distante, também entre páginas", async () => {
      const pedido = { beach: areal.id, order: "soonest", pageSize: "2" }
      assert.deepEqual(await nomes(pedido), ["cedo", "meio"])
      assert.deepEqual(await nomes({ ...pedido, page: "2" }), ["tarde"])
      assert.ok((await listar(pedido)).body.links.next.href.includes("order=soonest"))
    })
    it("por praia, distrito, estado, datas e texto, também em conjunto", async () => {
      const beach = areal.id
      assert.deepEqual(await nomes({ beach }), ["tarde", "meio", "cedo"])
      assert.deepEqual(await nomes({ beach: ID_INEXISTENTE }), [])
      assert.deepEqual(await nomes({ beach, district: "faro" }), ["tarde"])
      assert.deepEqual(await nomes({ beach, status: "encerrada_inscricoes" }), ["meio"])
      assert.deepEqual(await nomes({ beach, status: "encerrada_inscricoes,aberta_inscricoes", district: "porto" }), ["meio", "cedo"])
      assert.deepEqual(await nomes({ beach, from: dia(30) }), ["tarde", "meio"], "o dia inicial conta")
      assert.deepEqual(await nomes({ beach, to: dia(30) }), ["meio", "cedo"], "o dia final conta")
      assert.deepEqual(await nomes({ beach, from: dia(21), to: dia(39) }), ["meio"])
      assert.deepEqual(await nomes({ q: `CEDO 100%_${c.marca}` }), ["cedo"])
      assert.deepEqual(await nomes({ beach, q: "cedo_100" }), [], "% e _ são texto, não atalhos de pesquisa")
    })
    it("as minhas: organizo ou estou inscrito, sem as que cancelei", async () => {
      const pessoa = await c.conta()
      await c.inscricao({ id: ids.cedo }, pessoa)
      await c.inscricao({ id: ids.meio }, pessoa, { status: 2 })
      assert.deepEqual(await nomes({ scope: "mine" }, pessoa), ["cedo"])
      assert.deepEqual(await nomes({ scope: "participating" }, pessoa), ["cedo"])
      assert.deepEqual(await nomes({ scope: "participating", beach: ID_INEXISTENTE }, pessoa), [])
      assert.deepEqual(await nomes({ scope: "organizing" }, pessoa), [])
      assert.deepEqual(await nomes({ scope: "participating" }), [])
      assert.deepEqual(await nomes({ scope: "mine" }), ["tarde", "meio", "cedo"])
    })
    it("em páginas, sem repetir nem saltar, e com os filtros nas ligações", async () => {
      const primeira = (await listar({ beach: areal.id, pageSize: "2" })).body
      const segunda = (await listar({ beach: areal.id, pageSize: "2", page: "2" })).body
      assert.deepEqual([primeira.total, primeira.page, primeira.pageSize, primeira.data.length, segunda.data.length], [3, 1, 2, 2, 1])
      assert.equal(new Set([...primeira.data, ...segunda.data].map((x) => x.id)).size, 3)
      assert.ok(primeira.links.next.href.includes(`beach=${areal.id}`))
      assert.ok(!primeira.links.prev && segunda.links.prev && !segunda.links.next)
      assert.deepEqual((await listar({ beach: areal.id, page: "99" })).body.data, [])
    })
    it("tamanho de página: 10 por omissão, 100 no máximo, valores sem sentido são ignorados", async () => {
      const tamanho = async (query) => (await listar(query)).body.pageSize
      assert.equal(await tamanho({}), 10)
      assert.equal(await tamanho({ pageSize: "1000" }), 100)
      for (const pageSize of ["0", "-5", "abc"]) assert.equal(await tamanho({ pageSize }), 10, pageSize)
    })
    it("recusa filtros inválidos", async () => {
      for (const query of [{ scope: "x" }, { status: "x" }, { district: "x" }, { beach: "x" }, { from: "01/01/2027" }, { from: dia(2), to: dia(1) }, { q: "x".repeat(101) }, { order: "x" }]) {
        assert.equal((await listar(query)).status, 400, JSON.stringify(query))
      }
    })
    it("um dia que não existe no filtro: 400", async () => {
      assert.equal((await listar({ from: "2027-02-31" })).status, 400)
    })
    it("tamanho de página com casas decimais não rebenta", async () => {
      assert.ok([200, 400].includes((await listar({ pageSize: "2.5" })).status))
    })
    it("estado ou distrito com nomes internos do JavaScript: 400", async () => {
      for (const query of [{ status: "toString" }, { district: "constructor" }]) assert.equal((await listar(query)).status, 400, JSON.stringify(query))
    })
  })

  describe("dados que não podem sair", () => {
    const PROIBIDO = /passwordHash|tokenVersion|codeHash|tokenHash|palavra_passe|\$2[aby]\$/
    it("sem sessão: nem contactos, nem inscritos, nem dados internos", async () => {
      const organizador = await c.organizador({ phone: "911222333", entityEmail: `entidade-${c.marca}@teste.pt` })
      const campanha = await c.campanha(organizador, await c.praia(organizador))
      const pessoa = await c.conta({ phone: "944555666" })
      await c.inscricao(campanha, pessoa)
      for (const caminho of ["/campaigns/public-map", `/campaigns/public/${campanha.id}`, `/campaigns/public/${campanha.id}/calendar.ics`]) {
        const { status, text } = await chamar(null, "get", caminho)
        assert.equal(status, 200)
        assert.doesNotMatch(text, PROIBIDO, caminho)
        for (const segredo of ["911222333", "944555666", "@teste.pt", pessoa.name, pessoa.id, organizador.id]) assert.ok(!text.includes(segredo), `${caminho}: ${segredo}`)
      }
    })
    it("um voluntário não vê o email de quem organiza, e nenhuma resposta traz a palavra-passe", async () => {
      const campanha = await c.campanha(dono, praia)
      const pessoa = await c.conta()
      const admin = await c.admin()
      assert.equal((await ver(campanha.id, pessoa)).organizer.email, undefined)
      assert.equal((await ver(campanha.id, admin)).organizer.email, dono.email)
      for (const [conta, caminho] of [
        [pessoa, `/campaigns/${campanha.id}`], [pessoa, "/users/me"], [pessoa, "/sessions/current"], [admin, "/users?pageSize=100"], [admin, `/users/${pessoa.id}`],
        [dono, `/campaigns/${campanha.id}/registrations`]
      ]) assert.doesNotMatch((await chamar(conta, "get", caminho)).text, PROIBIDO, caminho)
    })
  })
})
