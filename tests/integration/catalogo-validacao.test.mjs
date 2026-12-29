// Praias, resíduos e categorias: validação, repetidos, filtros, ordem e o que acontece ao eliminar.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { chamar, criarCenario, ID_INEXISTENTE } from "../helpers/cenario.mjs"

describe("catálogo", () => {
  let c, admin, dono
  before(async () => {
    c = await criarCenario()
    admin = await c.admin()
    dono = await c.organizador()
  })
  after(() => c.limpar())

  const semId = async (base, corpo) => {
    for (const metodo of ["get", "patch", "delete"]) {
      const enviar = metodo === "patch" ? corpo : undefined
      assert.equal((await chamar(admin, metodo, `${base}/abc`, enviar)).status, 400, metodo)
      assert.equal((await chamar(admin, metodo, `${base}/${ID_INEXISTENTE}`, enviar)).status, 404, metodo)
    }
  }

  describe("praias", () => {
    const corpo = (extra = {}) => ({ name: c.nome("Praia"), municipality: c.concelho, district: "porto", latitude: 41.1, longitude: -8.6, ...extra })
    const criar = (extra) => chamar(dono, "post", "/beaches", corpo(extra))

    it("cria, corrige e devolve os dados, com as coordenadas nos limites", async () => {
      const { status, body, headers } = await criar({ latitude: 90, longitude: "-180" })
      assert.deepEqual([status, headers.location, Number(body.latitude), Number(body.longitude), body.district], [201, `/beaches/${body.id}`, 90, -180, "porto"])
      const novo = corpo({ district: "aveiro", municipality: `${c.concelho} B`, latitude: 40.5 })
      assert.equal((await chamar(dono, "patch", `/beaches/${body.id}`, novo)).status, 200)
      const lida = (await chamar(dono, "get", `/beaches/${body.id}`)).body
      assert.deepEqual([lida.name, lida.municipality, lida.district, Number(lida.latitude)], [novo.name, novo.municipality, "aveiro", 40.5])
    })
    it("recusa o que falta ou não faz sentido, e diz em que campo", async () => {
      const maus = {
        name: ["", "x".repeat(256), 5], municipality: ["", null], district: ["", "atlantida"], latitude: [90.1, -90.1, "abc", null, ""], longitude: [180.1, -180.1, undefined]
      }
      for (const [campo, valores] of Object.entries(maus)) {
        for (const valor of valores) {
          const res = await criar({ [campo]: valor })
          assert.equal(res.status, 400, `${campo}=${valor}`)
          assert.ok(res.body.errors[campo], `${campo}=${valor}`)
        }
      }
    })
    it("distrito com nome interno do JavaScript: 400", async () => {
      assert.equal((await criar({ district: "toString" })).status, 400)
    })
    it("ids inválidos dão 400 e inexistentes 404", () => semId("/beaches", corpo()))
    it("procura por nome ou concelho, por ordem alfabética e em páginas", async () => {
      const zona = `Zona ${c.marca}`
      for (const nome of ["C", "A", "B"]) await criar({ name: `${nome} ${zona}` })
      await criar({ name: `D ${c.marca}`, municipality: `${zona} Norte` })
      const listar = async (query) => (await chamar(dono, "get", `/beaches?${new URLSearchParams(query)}`)).body
      const tudo = await listar({ q: zona })
      assert.deepEqual(tudo.data.map((p) => p.name[0]), ["A", "B", "C", "D"])
      const pagina = await listar({ q: zona, page: "2", pageSize: "3" })
      assert.deepEqual([pagina.data.map((p) => p.name[0]), pagina.total], [["D"], 4])
    })
  })

  describe("resíduos", () => {
    let categoria
    before(async () => { categoria = await c.categoria() })
    const corpo = (extra = {}) => ({ name: c.nome("Resíduo"), categoryId: categoria.id, unit: "unit", averageWeightGrams: 25, ...extra })
    const criar = (extra) => chamar(dono, "post", "/waste-items", corpo(extra))

    it("cria e altera; «kg» fica guardado como peso", async () => {
      const { status, body } = await criar({ unit: "kg", averageWeightGrams: 1_000_000 })
      assert.deepEqual([status, body.unit, body.averageWeightGrams, body.categoryName], [201, "peso", 1_000_000, categoria.name])
      const res = await chamar(dono, "patch", `/waste-items/${body.id}`, corpo({ averageWeightGrams: null }))
      assert.deepEqual([res.status, res.body.unit, res.body.averageWeightGrams], [200, "unit", null])
    })
    it("recusa valores inválidos", async () => {
      const eliminada = await c.categoria()
      await eliminada.destroy()
      for (const extra of [
        { name: "" }, { name: "x".repeat(256) }, { unit: "litro" }, { unit: "" }, { categoryId: "abc" }, { categoryId: ID_INEXISTENTE }, { categoryId: eliminada.id },
        { averageWeightGrams: 0 }, { averageWeightGrams: 1_000_001 }, { averageWeightGrams: "abc" }
      ]) assert.equal((await criar(extra)).status, 400, JSON.stringify(extra).slice(0, 60))
    })
    it("não aceita nomes repetidos, ao criar nem ao mudar o nome", async () => {
      const um = (await criar()).body
      const dois = (await criar()).body
      assert.equal((await criar({ name: um.name })).status, 409)
      assert.equal((await chamar(dono, "patch", `/waste-items/${dois.id}`, corpo({ name: um.name }))).status, 409)
      assert.equal((await chamar(dono, "patch", `/waste-items/${um.id}`, corpo({ name: um.name }))).status, 200, "manter o próprio nome")
    })
    it("ids inválidos dão 400 e inexistentes 404", () => semId("/waste-items", corpo()))
    it("filtra por categoria, unidade e texto", async () => {
      const outra = await c.categoria()
      await c.residuo(outra, { name: `B ${c.marca} filtro`, unit: "peso" })
      await c.residuo(outra, { name: `A ${c.marca} filtro` })
      const listar = async (query) => {
        const res = await chamar(dono, "get", `/waste-items?${new URLSearchParams(query)}`)
        return res.status === 200 ? res.body.data.map((r) => r.name[0]) : res.status
      }
      assert.deepEqual(await listar({ category: outra.id }), ["A", "B"])
      assert.deepEqual(await listar({ category: outra.id, unit: "kg" }), ["B"])
      assert.deepEqual(await listar({ q: `A ${c.marca} filtro` }), ["A"])
      for (const query of [{ category: "abc" }, { unit: "litro" }, { q: "x".repeat(101) }]) assert.equal(await listar(query), 400, JSON.stringify(query))
    })
    it("um resíduo com recolhas não se elimina, para os pesos não se perderem", async () => {
      const usado = await c.residuo(categoria)
      const praia = await c.praia(dono)
      const campanha = await c.aDecorrer(dono, praia)
      await c.recolha(campanha, praia, usado, dono)
      const peso = async () => (await chamar(dono, "get", `/campaigns/${campanha.id}`)).body.metrics.totalImpactWeightKg
      assert.equal(await peso(), 1)
      const { status } = await chamar(dono, "delete", `/waste-items/${usado.id}`)
      assert.deepEqual([status, await peso()], [409, 1])
    })
    it("o nome de um resíduo eliminado pode voltar a ser usado", async () => {
      const { body } = await criar()
      await chamar(dono, "delete", `/waste-items/${body.id}`)
      assert.equal((await criar({ name: body.name })).status, 201)
    })
  })

  describe("categorias", () => {
    const criar = (name) => chamar(admin, "post", "/waste-categories", { name })
    it("nome obrigatório, até 255 caracteres e sem repetir", async () => {
      for (const nome of ["", " ", "x".repeat(256), 5, undefined]) assert.equal((await criar(nome)).status, 400, String(nome).slice(0, 10))
      const longo = c.marca.padEnd(255, "x")
      const { status, body } = await criar(longo)
      assert.deepEqual([status, body.name], [201, longo])
      assert.equal((await criar(longo)).status, 409)
      const outra = (await criar(c.nome("Categoria"))).body
      assert.equal((await chamar(admin, "patch", `/waste-categories/${outra.id}`, { name: longo })).status, 409)
      assert.equal((await chamar(admin, "delete", `/waste-categories/${body.id}`)).status, 204)
      assert.equal((await criar(longo)).status, 201, "o nome fica livre depois de eliminar")
    })
    it("com resíduos não se elimina; vazia sim", async () => {
      const categoria = await c.categoria()
      const residuo = await c.residuo(categoria)
      const eliminar = () => chamar(admin, "delete", `/waste-categories/${categoria.id}`)
      assert.equal((await eliminar()).status, 409)
      await residuo.destroy()
      assert.equal((await eliminar()).status, 204)
      assert.equal((await chamar(admin, "get", `/waste-categories/${categoria.id}`)).status, 404)
    })
    it("ids inválidos dão 400 e inexistentes 404", () => semId("/waste-categories", { name: "Nome" }))
  })
})
