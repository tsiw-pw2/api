// Contas: registo, perfil, gestão pelo administrador, pedidos para organizar e histórico.
import { describe, it, before, after } from "node:test"
import assert from "node:assert/strict"
import { OrganizerRequest, User } from "../../models/db.config.js"
import { chamar, criarCenario, dia, ID_INEXISTENTE, PALAVRA_PASSE } from "../helpers/cenario.mjs"

describe("contas", () => {
  let c, admin
  before(async () => {
    c = await criarCenario()
    admin = await c.admin()
  })
  after(() => c.limpar())

  describe("registo (limite de 10 por 15 minutos)", () => {
    const registar = (extra = {}) => chamar(null, "post", "/users", { name: "Nova", email: c.email(), password: PALAVRA_PASSE, birthDate: "1990-01-01", ...extra })

    it("cria sempre um voluntário, mesmo que o pedido peça outro cargo, e já com sessão", async () => {
      const email = c.email()
      const res = await registar({ email: ` ${email.toUpperCase()} `, isAdmin: true, isOrganizer: true, role: "admin" })
      assert.equal(res.status, 201)
      assert.deepEqual([res.body.email, res.body.role, res.body.isAdmin, res.body.isOrganizer], [email, "volunteer", false, false])
      assert.match(res.headers["set-cookie"][0], /^refresh_token=.+HttpOnly/)
      assert.equal((await chamar({ token: res.body.session.token }, "get", "/users/me")).body.email, email)
      assert.deepEqual((await registar({ email })).body.errors.code, ["email_in_use"])
    })
    it("recusa palavra-passe de 7 caracteres, email inválido, data em falta e menores de 16", async () => {
      for (const extra of [{ password: "1234567" }, { email: "sem-arroba" }, { birthDate: undefined }, { birthDate: dia(-365 * 15) }]) {
        assert.equal((await registar(extra)).status, 400, JSON.stringify(extra))
      }
    })
    it("nome com mais de 150 caracteres: 400", async () => {
      assert.equal((await registar({ name: "x".repeat(151) })).status, 400)
    })
    it("tocar duas vezes em «Criar conta»: a segunda diz que o email já existe", async () => {
      const email = c.email()
      const respostas = await Promise.all([registar({ email }), registar({ email })])
      assert.deepEqual(respostas.map((r) => r.status).sort(), [201, 400])
    })
  })

  describe("perfil", () => {
    it("guarda nos limites e recusa fora deles", async () => {
      const conta = await c.conta()
      const mudar = (corpo) => chamar(conta, "patch", "/users/me", corpo)
      for (const corpo of [{ name: "x".repeat(150) }, { phone: "912345678" }, { phone: "123456789012345" }, { phone: "" }]) {
        assert.equal((await mudar(corpo)).status, 200, JSON.stringify(corpo).slice(0, 40))
      }
      const emUso = (await c.conta()).email
      for (const corpo of [
        { name: "" }, { name: "x".repeat(151) }, { phone: "12345678" }, { phone: "1234567890123456" }, { phone: "abc" }, { email: "x" }, { email: emUso.toUpperCase() },
        { newPassword: "Outra-palavra-1" }, { avatarUrl: "https://exemplo.pt/foto.png" }
      ]) assert.equal((await mudar(corpo)).status, 400, JSON.stringify(corpo).slice(0, 40))
    })
    it("ninguém muda o próprio cargo nem se desbloqueia por aqui", async () => {
      const conta = await c.conta()
      await chamar(conta, "patch", "/users/me", { isAdmin: true, isOrganizer: true, role: "admin", tokenVersion: 9 })
      const linha = await User.findByPk(conta.id)
      assert.deepEqual([linha.isAdmin, linha.isOrganizer, linha.tokenVersion], [false, false, 0])
    })
  })

  describe("gestão pelo administrador", () => {
    const mudar = (id, corpo) => chamar(admin, "patch", `/users/${id}`, corpo)
    it("bloquear exige motivo, corta logo a sessão e desbloquear repõe a conta", async () => {
      const conta = await c.conta()
      for (const blockedReason of [undefined, " ", "x".repeat(2001)]) assert.equal((await mudar(conta.id, { isBlocked: true, blockedReason })).status, 400)
      assert.equal((await chamar(conta, "get", "/users/me")).status, 200)
      const res = await mudar(conta.id, { isBlocked: true, blockedReason: "Faltou ao respeito" })
      assert.deepEqual([res.status, res.body.isBlocked, res.body.blockedReason], [200, true, "Faltou ao respeito"])
      assert.equal((await chamar(conta, "get", "/users/me")).status, 403)
      const entrar = () => chamar(null, "post", "/sessions", { email: conta.email, password: PALAVRA_PASSE })
      assert.deepEqual([(await entrar()).status, (await entrar()).body.message], [403, "A tua conta está bloqueada. Motivo: Faltou ao respeito"])
      const livre = await mudar(conta.id, { isBlocked: false })
      assert.deepEqual([livre.body.isBlocked, livre.body.blockedReason, livre.body.blockedAt], [false, null, null])
      assert.equal((await chamar(conta, "get", "/users/me")).status, 401, "a sessão antiga não volta")
      assert.equal((await entrar()).status, 201)
    })
    it("muda o cargo, mas não se bloqueia nem se despromove a si", async () => {
      const conta = await c.conta()
      for (const role of ["organizer", "admin", "volunteer"]) assert.equal((await mudar(conta.id, { role })).body.role, role)
      assert.equal((await mudar(conta.id, { role: "chefe" })).status, 400)
      assert.equal((await mudar(admin.id, { role: "volunteer" })).status, 403)
      assert.equal((await mudar(admin.id, { isBlocked: true, blockedReason: "x" })).status, 403)
    })
    it("ids inválidos dão 400 e inexistentes 404", async () => {
      for (const fim of ["", "/registrations", "/organized-campaigns"]) {
        assert.equal((await chamar(admin, "get", `/users/abc${fim}`)).status, 400)
        assert.equal((await chamar(admin, "get", `/users/${ID_INEXISTENTE}${fim}`)).status, 404)
      }
      assert.equal((await mudar("abc", { role: "admin" })).status, 400)
      assert.equal((await mudar(ID_INEXISTENTE, { role: "admin" })).status, 404)
    })
    it("filtra por grupo e procura por nome ou email", async () => {
      const grupo = `Grupo ${c.marca}`
      const pessoas = {
        volunteer: await c.conta({ name: `V ${grupo}` }), organizer: await c.organizador({ name: `O ${grupo}` }),
        admin: await c.admin({ name: `A ${grupo}`, isOrganizer: true }), blocked: await c.bloqueado({ name: `B ${grupo}` })
      }
      const procurar = async (query) => (await chamar(admin, "get", `/users?${new URLSearchParams({ q: grupo, ...query })}`)).body.data.map((u) => u.name[0]).sort()
      assert.deepEqual(await procurar({}), ["A", "B", "O", "V"])
      assert.deepEqual(await procurar({ group: "organizer" }), ["O"], "um administrador que organiza conta só como administrador")
      assert.deepEqual(await procurar({ group: "admin" }), ["A"])
      assert.deepEqual(await procurar({ group: "blocked" }), ["B"])
      assert.deepEqual(await procurar({ q: pessoas.volunteer.email }), ["V"])
    })
    it("percorrer as páginas mostra cada conta uma vez", async () => {
      const lote = `Lote ${c.marca}`
      for (let i = 0; i < 30; i++) {
        const createdAt = new Date(Date.UTC(2026, 0, 1, 10, 0, i % 2))
        await c.conta({ name: `${lote} ${i}`, createdAt, created_at: createdAt })
      }
      const vistas = []
      for (let page = 1; page <= 6; page++) {
        vistas.push(...(await chamar(admin, "get", `/users?${new URLSearchParams({ q: lote, page, pageSize: 5 })}`)).body.data.map((u) => u.id))
      }
      assert.deepEqual([vistas.length, new Set(vistas).size], [30, 30])
    })
  })

  describe("pedidos para organizar", () => {
    const corpo = (extra = {}) => ({ groupName: "Mar Limpo", municipality: "Matosinhos", reason: "Quero ajudar", ...extra })
    const pedir = (conta, extra) => chamar(conta, "post", "/organizer-requests", corpo(extra))
    const decidir = (id, status) => chamar(admin, "patch", `/organizer-requests/${id}`, { status })

    it("respeita os limites de cada campo e diz qual está errado", async () => {
      const conta = await c.conta()
      for (const [campo, max] of [["groupName", 150], ["municipality", 128], ["reason", 1000]]) {
        for (const valor of ["", " ", "x".repeat(max + 1), 5]) assert.deepEqual(Object.keys((await pedir(conta, { [campo]: valor })).body.errors), [campo])
      }
      assert.equal((await pedir(conta, { groupName: "x".repeat(150), municipality: "x".repeat(128), reason: "x".repeat(1000) })).status, 201)
    })
    it("dois pedidos ao mesmo tempo: fica um", async () => {
      const conta = await c.conta()
      assert.deepEqual((await Promise.all([pedir(conta), pedir(conta)])).map((r) => r.status).sort(), [201, 409])
      assert.equal(await OrganizerRequest.count({ where: { userId: conta.id } }), 1)
    })
    it("aprovar passa o grupo para o perfil e não apaga o que a pessoa já lá tinha", async () => {
      const nova = await c.conta()
      const comGrupo = await c.conta({ entityName: "Já existia" })
      for (const conta of [nova, comGrupo]) assert.equal((await decidir((await pedir(conta)).body.id, "approved")).body.status, "approved")
      const linhas = await Promise.all([nova, comGrupo].map(({ id }) => User.findByPk(id)))
      assert.deepEqual(linhas.map((u) => [u.isOrganizer, u.entityName, u.entityMunicipality]), [[true, "Mar Limpo", "Matosinhos"], [true, "Já existia", "Matosinhos"]])
    })
    it("lista os pendentes do mais antigo para o mais recente e recusa decisões inválidas", async () => {
      const antigo = await c.pedido(await c.conta(), { createdAt: new Date("2020-01-02") })
      const maisAntigo = await c.pedido(await c.conta(), { createdAt: new Date("2020-01-01") })
      const listar = async (query = "") => (await chamar(admin, "get", `/organizer-requests?pageSize=100${query}`))
      const ids = (await listar()).body.data.map((r) => r.id)
      assert.ok(ids.indexOf(maisAntigo.id) >= 0 && ids.indexOf(maisAntigo.id) < ids.indexOf(antigo.id))
      for (const estado of ["pending", "talvez", undefined]) assert.equal((await decidir(antigo.id, estado)).status, 400)
      assert.equal((await decidir(antigo.id, "refused")).status, 200)
      assert.ok((await listar("&status=refused")).body.data.some((r) => r.id === antigo.id))
      assert.ok(!(await listar()).body.data.some((r) => r.id === antigo.id))
      assert.equal((await listar("&status=x")).status, 400)
      assert.equal((await decidir("abc", "approved")).status, 400)
      assert.equal((await decidir(ID_INEXISTENTE, "approved")).status, 404)
    })
  })

  it("o meu histórico vem da limpeza mais recente para a mais antiga, em páginas; o do administrador é igual", async () => {
    const dono = await c.organizador()
    const praia = await c.praia(dono)
    const conta = await c.conta()
    const ids = []
    for (const inicio of [-20, 5, -3]) {
      const campanha = await c.campanha(dono, praia, { startDate: dia(inicio), endDate: dia(inicio) })
      await c.inscricao(campanha, conta)
      ids.push(campanha.id)
    }
    const ver = async (query) => (await chamar(conta, "get", `/users/me/registrations?${query}`)).body
    assert.deepEqual((await ver("")).data.map((r) => r.campaign.id), [ids[1], ids[2], ids[0]])
    const pagina = await ver("page=2&pageSize=2")
    assert.deepEqual([pagina.data.map((r) => r.campaign.id), pagina.total], [[ids[0]], 3])
    const doAdmin = (await chamar(admin, "get", `/users/${conta.id}/registrations`)).body
    assert.deepEqual(doAdmin.data.map((r) => r.campaign.id).sort(), ids.toSorted())
    const organizadas = (await chamar(admin, "get", `/users/${dono.id}/organized-campaigns`)).body
    assert.deepEqual(organizadas.data.map((r) => r.id), [ids[1], ids[2], ids[0]])
  })

  it("o impacto só conta presenças confirmadas, em limpezas já começadas e não canceladas", async () => {
    const dono = await c.organizador()
    const praia = await c.praia(dono)
    const conta = await c.conta()
    const residuo = await c.residuo(await c.categoria())
    const casos = [
      [{ status: 4 }, { attendance: true }], [{ status: 4 }, { attendance: false }], [{ status: 4 }, { attendance: null }],
      [{ status: 4 }, { attendance: true, status: 2 }], [{ status: 5 }, { attendance: true }], [{ status: 1, startDate: dia(3), endDate: dia(3) }, { attendance: true }]
    ]
    for (const [campanhaExtra, inscricaoExtra] of casos) {
      const campanha = await c.terminada(dono, praia, campanhaExtra)
      await c.inscricao(campanha, conta, inscricaoExtra)
      await c.recolha(campanha, praia, residuo, dono)
    }
    const { body } = await chamar(conta, "get", "/users/me/impact")
    assert.deepEqual([body.campaignsCount, body.beachesCount, body.totalImpactWeightKg], [1, 1, 1])
    assert.equal((await chamar(conta, "get", "/users/me/impact?year=1999")).body.campaignsCount, 0)
    assert.equal((await chamar(conta, "get", "/users/me/impact?year=99")).status, 400)
  })
})
