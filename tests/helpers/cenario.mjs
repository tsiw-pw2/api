// Dados próprios de cada ficheiro de testes: contas, praias e campanhas criadas na hora e apagadas no fim.
// As sessões são assinadas aqui, sem passar por POST /sessions, para não gastar o limite de 20 entradas por 15 minutos.
import { randomUUID } from "node:crypto"
import { Op } from "sequelize"
import request from "supertest"
import { app } from "../../app.js"
import { Beach, BeachLocation, Campaign, CampaignBeach, CampaignPhoto, Comment, OrganizerRequest, PasswordReset, RefreshToken, Registration, User, Waste, WasteCollection, WasteSubmission, WasteType } from "../../models/db.config.js"
import { hashPassword } from "../../scripts/seed/users.mjs"
import { addDays } from "../../scripts/seed/dates.mjs"
import { deleteCampaignPhotoFile } from "../../services/localAvatar.service.js"
import { signAccessToken } from "../../utils/auth.js"

export const PALAVRA_PASSE = "Teste-2026!"
export const ID_INEXISTENTE = "00000000-0000-4000-8000-000000000000"
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")
export const dia = (n) => addDays(new Date(), n)

/** Pedido já com sessão; sem conta (ou null) segue sem cabeçalho. */
export function chamar(conta, metodo, url, corpo) {
  const pedido = request(app)[metodo](url)
  if (conta) pedido.set("Authorization", `Bearer ${conta.token}`)
  return corpo === undefined ? pedido : pedido.send(corpo)
}

export async function criarCenario() {
  const marca = randomUUID().slice(0, 8)
  const concelho = `Concelho ${marca}`
  const passwordHash = await hashPassword(PALAVRA_PASSE)
  const agora = new Date()
  let n = 0

  const c = {
    marca,
    concelho,
    nome: (texto) => `${texto} ${marca}-${++n}`,
    email: () => `teste-${marca}-${++n}@teste.pt`,

    /** Conta com sessão. Por omissão é um voluntário adulto. */
    async conta(extra = {}) {
      const user = await User.create({
        name: c.nome("Pessoa"), email: c.email(), birthDate: "1995-01-01", passwordHash, createdAt: agora, ...extra
      })
      return { id: user.id, email: user.email, name: user.name, token: signAccessToken(user) }
    },
    organizador: (extra) => c.conta({ isOrganizer: true, ...extra }),
    admin: (extra) => c.conta({ isAdmin: true, ...extra }),
    bloqueado: (extra) => c.conta({ isBlocked: true, blockedReason: "Motivo do bloqueio", blockedAt: agora, ...extra }),

    async praia(criador, extra = {}) {
      const [local] = await BeachLocation.findOrCreate({
        where: { district: "Porto", municipality: concelho, parish: concelho },
        defaults: { nutsCode: "PT999", createdAt: agora }
      })
      return Beach.create({
        name: c.nome("Praia"), beachLocationId: local.id, createdByUserId: criador.id, latitude: 41.18, longitude: -8.69, createdAt: agora, ...extra
      })
    },

    /** Campanha aberta a inscrições daqui a 10 dias; `extra` muda o que for preciso. */
    async campanha(organizador, praias, extra = {}) {
      const campanha = await Campaign.create({
        title: c.nome("Limpeza"), description: "Descrição", meetingLocation: "Bar da praia", meetingTime: "09:00:00",
        startDate: dia(10), endDate: dia(10), status: 1, organizerId: organizador.id, districtCode: "porto", createdAt: agora, ...extra
      })
      await CampaignBeach.bulkCreate([praias].flat().map((praia) => ({ campaignId: campanha.id, beachId: praia.id, createdAt: agora })))
      return campanha
    },
    /** A decorrer desde ontem até amanhã, a qualquer hora do dia. */
    aDecorrer: (organizador, praias, extra = {}) =>
      c.campanha(organizador, praias, { status: 3, startDate: dia(-1), endDate: dia(1), meetingTime: "00:00:00", ...extra }),
    terminada: (organizador, praias, extra = {}) =>
      c.campanha(organizador, praias, { status: 4, startDate: dia(-10), endDate: dia(-10), ...extra }),

    inscricao: (campanha, conta, extra = {}) =>
      Registration.create({ campaignId: campanha.id, userId: conta.id, role: 0, status: 1, createdAt: agora, ...extra }),
    comentario: (campanha, conta, extra = {}) =>
      Comment.create({ campaignId: campanha.id, userId: conta.id, body: "Correu bem", isVisible: true, createdAt: agora, ...extra }),
    categoria: () => WasteType.create({ name: c.nome("Categoria"), createdAt: agora }),
    residuo: (categoria, extra = {}) =>
      Waste.create({ name: c.nome("Resíduo"), wasteTypeId: categoria.id, unit: "unit", averageWeightGrams: 500, createdAt: agora, ...extra }),
    recolha: (campanha, praia, residuo, conta, extra = {}) =>
      WasteCollection.create({
        campaignId: campanha.id, beachId: praia.id, wasteId: residuo.id, recordedByUserId: conta.id, unitQuantity: 2, createdAt: agora, ...extra
      }),
    pedido: (conta, extra = {}) =>
      OrganizerRequest.create({ userId: conta.id, groupName: c.nome("Grupo"), municipality: "Porto", reason: "Quero ajudar", createdAt: new Date(), ...extra }),

    /** Apaga tudo o que nasceu neste cenário, tanto pelos modelos como pela API. */
    async limpar() {
      const comMarca = { [Op.like]: `%${marca}%` }
      const ids = async (modelo, where) => (await modelo.findAll({ where, attributes: ["id"], paranoid: false, raw: true })).map((r) => r.id)
      const apagar = (modelo, where) => modelo.destroy({ where, force: true })
      // Uma conta eliminada pela própria pessoa perde o nome e o email: o id continua a contar.
      const userId = [...new Set([...contas, ...(await ids(User, { email: comMarca }))])]
      const campaignId = await ids(Campaign, { organizerId: userId })
      const collectionId = await ids(WasteCollection, { campaignId })
      for (const foto of await CampaignPhoto.findAll({ where: { campaignId } })) await deleteCampaignPhotoFile(foto.url)
      await apagar(CampaignPhoto, { campaignId })
      await apagar(WasteSubmission, { [Op.or]: [{ userId }, { collectionId }] })
      await apagar(WasteCollection, { campaignId })
      for (const modelo of [Comment, Registration]) await apagar(modelo, { [Op.or]: [{ userId }, { campaignId }] })
      await apagar(CampaignBeach, { campaignId })
      await apagar(Campaign, { id: campaignId })
      await apagar(Beach, { createdByUserId: userId })
      await apagar(BeachLocation, { municipality: comMarca })
      await apagar(Waste, { name: comMarca })
      await apagar(WasteType, { name: comMarca })
      for (const modelo of [OrganizerRequest, PasswordReset, RefreshToken]) await apagar(modelo, { userId })
      await apagar(User, { id: userId })
    }
  }

  const contas = new Set()
  const { conta } = c
  c.conta = async (extra) => {
    const nova = await conta(extra)
    contas.add(nova.id)
    return nova
  }
  return c
}
