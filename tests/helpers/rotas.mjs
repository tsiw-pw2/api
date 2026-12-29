// Quem pode fazer o quê: uma linha por rota da API, com a resposta esperada para cada tipo de pessoa.
// `permissoes-completas.test.mjs` confirma que nenhuma rota fica de fora desta tabela.
import { randomBytes, randomUUID } from "node:crypto"
import assert from "node:assert/strict"
import { CampaignPhoto, RefreshToken } from "../../models/db.config.js"
import { hashRefreshToken } from "../../utils/auth.js"
import { chamar, criarCenario, dia, PALAVRA_PASSE, PNG } from "./cenario.mjs"

const PAPEIS = ["semSessao", "voluntario", "inscrito", "dono", "outro", "admin", "bloqueado"]
// Rota com sessão: sem ela 401, e com a conta bloqueada 403, seja qual for o resto.
const comSessao = (voluntario, inscrito, dono, outro, admin) => ({ semSessao: 401, voluntario, inscrito, dono, outro, admin, bloqueado: 403 })
const qualquerConta = (estado = 200) => comSessao(estado, estado, estado, estado, estado)
const quemOrganiza = (estado) => comSessao(403, 403, estado, estado, estado)
const soAdmin = (estado) => comSessao(403, 403, 403, 403, estado)
const donoOuAdmin = (estado) => comSessao(403, 403, estado, 403, estado)
const donoInscritoOuAdmin = (estado) => comSessao(403, estado, estado, 403, estado)
const publica = (estado = 200) => Object.fromEntries(PAPEIS.map((papel) => [papel, estado]))

const corpoPraia = (c) => ({ name: c.nome("Praia"), municipality: c.concelho, district: "porto", latitude: 41.1, longitude: -8.6 })
const corpoCampanha = (c) => ({
  title: c.nome("Limpeza"), startDate: dia(9), endDate: dia(9), meetingTime: "10:00", status: "aberta_inscricoes", information: "Junto ao bar"
})
const corpoResiduo = (c, categoria) => ({ name: c.nome("Resíduo"), categoryId: categoria.id, unit: "unit", averageWeightGrams: 10 })
const lugar = (praia) => ({ latitude: Number(praia.latitude), longitude: Number(praia.longitude), accuracy: 10 })

// Cada `pedido` recebe o cenário e devolve [url, corpo, opções]. O que a rota altera ou apaga é criado de novo para cada pessoa.
const rota = (grupo, metodo, caminho, esperado, pedido = () => [caminho]) => ({ grupo, metodo, caminho, esperado, pedido })
const campanhas = (metodo, caminho, esperado, pedido) => rota("campanhas", metodo, `/campaigns${caminho}`, esperado, pedido)
const catalogo = (metodo, caminho, esperado, pedido) => rota("catalogo", metodo, caminho, esperado, pedido)
const contas = (metodo, caminho, esperado, pedido) => rota("contas", metodo, caminho, esperado, pedido)

async function inscritaEm(c, campanha) {
  await c.inscricao(campanha, c.inscrito)
  return campanha
}
const aberta = async (c) => inscritaEm(c, await c.campanha(c.dono, c.areal))
const aDecorrer = async (c) => inscritaEm(c, await c.aDecorrer(c.dono, c.areal))
const terminada = async (c) => inscritaEm(c, await c.terminada(c.dono, c.areal))
const fotografia = (c, campanha) =>
  CampaignPhoto.create({ campaignId: campanha.id, userId: c.dono.id, url: `/uploads/campaigns/${randomUUID()}.png`, createdAt: new Date() })

async function cookieDe(conta) {
  if (!conta) return "outro=1"
  const valor = randomBytes(32).toString("base64url")
  await RefreshToken.create({ userId: conta.id, tokenHash: hashRefreshToken(valor), expiresAt: new Date(Date.now() + 60_000), createdAt: new Date() })
  return `refresh_token=${valor}`
}

export const ROTAS = [
  campanhas("get", "/public-map", publica()),
  campanhas("get", "/public/:id", publica(), async (c) => [`/campaigns/public/${c.aberta.id}`]),
  campanhas("get", "/public/:id/calendar.ics", publica(), async (c) => [`/campaigns/public/${c.aberta.id}/calendar.ics`]),
  campanhas("get", "/", qualquerConta()),
  campanhas("post", "/", quemOrganiza(201), (c) => ["/campaigns", { ...corpoCampanha(c), district: "porto", beachIds: [c.areal.id] }]),
  campanhas("get", "/:id", qualquerConta(), (c) => [`/campaigns/${c.aberta.id}`]),
  campanhas("patch", "/:id", donoOuAdmin(200), (c) => [`/campaigns/${c.aberta.id}`, corpoCampanha(c)]),
  campanhas("delete", "/:id", donoOuAdmin(204), async (c) => [`/campaigns/${(await aberta(c)).id}`]),
  campanhas("get", "/:id/registrations", donoOuAdmin(200), (c) => [`/campaigns/${c.aberta.id}/registrations`]),
  campanhas("post", "/:id/registrations", comSessao(201, 403, 201, 201, 201), async (c) => [`/campaigns/${(await aberta(c)).id}/registrations`]),
  campanhas("patch", "/:id/registrations/:registrationId", donoInscritoOuAdmin(200), async (c) => {
    const campanha = await c.campanha(c.dono, c.areal)
    return [`/campaigns/${campanha.id}/registrations/${(await c.inscricao(campanha, c.inscrito)).id}`, { status: 2 }]
  }),
  campanhas("get", "/:id/comments", donoInscritoOuAdmin(200), async (c) => [`/campaigns/${(await terminada(c)).id}/comments`]),
  campanhas("post", "/:id/comments", donoInscritoOuAdmin(201), async (c) => [`/campaigns/${(await terminada(c)).id}/comments`, { body: "Boa limpeza" }]),
  campanhas("patch", "/:id/comments/:commentId", donoOuAdmin(200), async (c) => {
    const campanha = await terminada(c)
    return [`/campaigns/${campanha.id}/comments/${(await c.comentario(campanha, c.inscrito)).id}`, { isVisible: false }]
  }),
  campanhas("delete", "/:id/comments/:commentId", donoInscritoOuAdmin(204), async (c) => {
    const campanha = await terminada(c)
    return [`/campaigns/${campanha.id}/comments/${(await c.comentario(campanha, c.inscrito)).id}`]
  }),
  campanhas("get", "/:id/waste-collections", donoInscritoOuAdmin(200), async (c) => [`/campaigns/${(await aDecorrer(c)).id}/waste-collections`]),
  campanhas("post", "/:id/waste-collections", donoInscritoOuAdmin(201), async (c) => [
    `/campaigns/${(await aDecorrer(c)).id}/waste-collections`, { beachId: c.areal.id, wasteId: c.garrafa.id, unitQuantity: 1, actualWeightKg: 1 }
  ]),
  campanhas("patch", "/:id/waste-collections/:collectionId", donoOuAdmin(200), async (c) => {
    const campanha = await aDecorrer(c)
    return [`/campaigns/${campanha.id}/waste-collections/${(await c.recolha(campanha, c.areal, c.garrafa, c.dono)).id}`, { unitQuantity: 3 }]
  }),
  campanhas("delete", "/:id/waste-collections/:collectionId", donoOuAdmin(204), async (c) => {
    const campanha = await aDecorrer(c)
    return [`/campaigns/${campanha.id}/waste-collections/${(await c.recolha(campanha, c.areal, c.garrafa, c.dono)).id}`]
  }),
  // Só quem tem inscrição confirmada marca a própria presença: organizar ou administrar não chega.
  campanhas("post", "/:id/check-ins", comSessao(409, 200, 409, 409, 409), async (c) => [`/campaigns/${(await aDecorrer(c)).id}/check-ins`, lugar(c.areal)]),
  campanhas("get", "/:id/photos", donoInscritoOuAdmin(200), async (c) => [`/campaigns/${(await aDecorrer(c)).id}/photos`]),
  campanhas("post", "/:id/photos", donoOuAdmin(201), async (c) => [`/campaigns/${(await aDecorrer(c)).id}/photos`, undefined, { ficheiro: "photo" }]),
  campanhas("delete", "/:id/photos/:photoId", donoOuAdmin(204), async (c) => {
    const campanha = await aDecorrer(c)
    return [`/campaigns/${campanha.id}/photos/${(await fotografia(c, campanha)).id}`]
  }),

  catalogo("get", "/beaches", qualquerConta()),
  catalogo("get", "/beaches/:id", qualquerConta(), (c) => [`/beaches/${c.areal.id}`]),
  catalogo("post", "/beaches", quemOrganiza(201), (c) => ["/beaches", corpoPraia(c)]),
  // Qualquer organizador pode corrigir uma praia: o catálogo é de todos.
  catalogo("patch", "/beaches/:id", quemOrganiza(200), async (c) => [`/beaches/${(await c.praia(c.dono)).id}`, corpoPraia(c)]),
  catalogo("delete", "/beaches/:id", quemOrganiza(204), async (c) => [`/beaches/${(await c.praia(c.dono)).id}`]),
  catalogo("get", "/waste-items", qualquerConta()),
  catalogo("get", "/waste-items/:id", qualquerConta(), (c) => [`/waste-items/${c.garrafa.id}`]),
  catalogo("post", "/waste-items", quemOrganiza(201), (c) => ["/waste-items", corpoResiduo(c, c.plastico)]),
  catalogo("patch", "/waste-items/:id", quemOrganiza(200), async (c) => [`/waste-items/${(await c.residuo(c.plastico)).id}`, corpoResiduo(c, c.plastico)]),
  catalogo("delete", "/waste-items/:id", quemOrganiza(204), async (c) => [`/waste-items/${(await c.residuo(c.plastico)).id}`]),
  catalogo("get", "/waste-categories", qualquerConta()),
  catalogo("get", "/waste-categories/:id", qualquerConta(), (c) => [`/waste-categories/${c.plastico.id}`]),
  catalogo("post", "/waste-categories", soAdmin(201), (c) => ["/waste-categories", { name: c.nome("Categoria") }]),
  catalogo("patch", "/waste-categories/:id", soAdmin(200), async (c) => [`/waste-categories/${(await c.categoria()).id}`, { name: c.nome("Categoria") }]),
  catalogo("delete", "/waste-categories/:id", soAdmin(204), async (c) => [`/waste-categories/${(await c.categoria()).id}`]),
  catalogo("get", "/dashboards", quemOrganiza(200)),
  catalogo("get", "/dashboards/overview", quemOrganiza(200)),
  catalogo("get", "/dashboards/attention", soAdmin(200)),
  catalogo("post", "/organizer-requests", comSessao(201, 201, 409, 409, 409), () => ["/organizer-requests", { groupName: "Mar Limpo", municipality: "Porto", reason: "Quero ajudar" }]),
  catalogo("get", "/organizer-requests/me", qualquerConta()),
  catalogo("get", "/organizer-requests", soAdmin(200)),
  catalogo("patch", "/organizer-requests/:id", soAdmin(200), async (c) => [`/organizer-requests/${(await c.pedido(await c.conta())).id}`, { status: "approved" }]),

  contas("get", "/", publica()),
  // Entrar: o resultado depende da conta indicada no corpo, não da sessão.
  contas("post", "/sessions", { semSessao: 401, voluntario: 201, dono: 201, outro: 201, admin: 201, bloqueado: 403 }, (_c, conta) => [
    "/sessions", conta ? { email: conta.email, password: PALAVRA_PASSE } : { email: "ninguem@teste.pt", password: PALAVRA_PASSE }
  ]),
  contas("get", "/sessions/current", qualquerConta()),
  contas("patch", "/sessions/current", { semSessao: 401, voluntario: 200, dono: 200, outro: 200, admin: 200, bloqueado: 403 }, async (_c, conta) => [
    "/sessions/current", undefined, { cookie: await cookieDe(conta) }
  ]),
  contas("delete", "/sessions/current", { semSessao: 204, voluntario: 204, dono: 204, outro: 204, admin: 204, bloqueado: 204 }, async (_c, conta) => [
    "/sessions/current", undefined, { cookie: await cookieDe(conta) }
  ]),
  contas("post", "/users", publica(201), (c) => ["/users", { name: "Pessoa Nova", email: c.email(), password: PALAVRA_PASSE, birthDate: "1990-01-01" }]),
  contas("get", "/users/me", qualquerConta()),
  contas("get", "/users/me/impact", qualquerConta()),
  contas("get", "/users/me/registrations", qualquerConta()),
  contas("patch", "/users/me/password", qualquerConta(), async (c, conta) => [
    "/users/me/password", { currentPassword: PALAVRA_PASSE, newPassword: "Outra-palavra-1" }, { conta: conta && (await c.parecida(conta)) }
  ]),
  contas("patch", "/users/me/avatar", qualquerConta(), () => ["/users/me/avatar", { avatarUrl: "" }]),
  contas("patch", "/users/me", qualquerConta(), () => ["/users/me", { phone: "912345678" }]),
  contas("get", "/users", soAdmin(200)),
  contas("get", "/users/:id/registrations", soAdmin(200), (c) => [`/users/${c.inscrito.id}/registrations`]),
  contas("get", "/users/:id/organized-campaigns", soAdmin(200), (c) => [`/users/${c.dono.id}/organized-campaigns`]),
  contas("get", "/users/:id", soAdmin(200), (c) => [`/users/${c.inscrito.id}`]),
  contas("patch", "/users/:id", soAdmin(200), async (c) => [`/users/${(await c.conta()).id}`, { role: "organizer" }]),
  contas("post", "/password-resets", publica(202), (c) => ["/password-resets", { email: c.email() }]),
  contas("patch", "/password-resets", publica(400), (c) => ["/password-resets", { email: c.email(), code: "123456", newPassword: "Outra-palavra-1" }]),

  // Ficheiro próprio: partilha com a mudança de palavra-passe o limite de 10 pedidos por 15 minutos.
  rota("eliminar", "delete", "/users/me", { ...qualquerConta(204), dono: 409 }, async (c, conta) => [
    "/users/me", { password: PALAVRA_PASSE }, { conta: conta === c.dono ? conta : conta && (await c.parecida(conta)) }
  ])
]

/** Cenário com uma pessoa de cada tipo. `dono` organiza a campanha; `outro` também organiza, mas não esta. */
export async function criarPapeis() {
  const c = await criarCenario()
  // `admin` e `bloqueado` passam a ser pessoas; as fábricas ficam com outro nome.
  Object.assign(c, { novoAdmin: c.admin, novoBloqueado: c.bloqueado })
  Object.assign(c, {
    semSessao: null, voluntario: await c.conta(), inscrito: await c.conta(), dono: await c.organizador(), outro: await c.organizador(),
    admin: await c.admin(), bloqueado: await c.bloqueado()
  })
  // Conta nova do mesmo tipo, para rotas que mudam a palavra-passe ou eliminam a conta.
  c.parecida = (conta) => ({ [c.admin.id]: c.novoAdmin, [c.dono.id]: c.organizador, [c.outro.id]: c.organizador, [c.bloqueado.id]: c.novoBloqueado })[conta.id]?.() ?? c.conta()
  c.areal = await c.praia(c.dono)
  c.plastico = await c.categoria()
  c.garrafa = await c.residuo(c.plastico)
  c.aberta = await aberta(c)
  return c
}

/** Faz o pedido com cada tipo de pessoa e compara todas as respostas de uma vez. */
export async function verificarRota(c, { metodo, esperado, pedido, caminho }) {
  const obtido = {}
  for (const papel of Object.keys(esperado)) {
    const [url, corpo, { conta = c[papel], cookie, ficheiro } = {}] = await pedido(c, c[papel])
    const envio = chamar(conta, metodo, url, corpo)
    if (cookie) envio.set("Cookie", cookie)
    if (ficheiro) envio.attach(ficheiro, PNG, { filename: "foto.png", contentType: "image/png" })
    const res = await envio
    obtido[papel] = res.status
    if (res.status >= 400) assert.equal(res.body.success, false, `${papel}: erro sem o formato comum`)
    if (res.status === 401) assert.equal(res.body.links.login.href, "/sessions", papel)
  }
  assert.deepEqual(obtido, esperado, `${metodo.toUpperCase()} ${caminho}`)
}

export const rotasDe = (grupo) => ROTAS.filter((r) => r.grupo === grupo)
