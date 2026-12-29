import { Op } from "sequelize"
import { sequelize, Beach, BeachLocation, Campaign, CampaignBeach, Comment, Registration, User, Waste, WasteCollection, WasteType } from "../models/db.config.js"
import { createError, passControllerError, missingFieldsValidationError, notFoundError, validationError, isUuidParam } from "../utils/error.utils.js"
import { assertCampaignEndOnOrAfterStart, buildCampaignListWhere, countOccupiedVacancies, computeWasteImpactTotals, districtCodeFromLabel, hasCampaignStarted, isRealIsoDate, isValidDistrictCode, parseCampaignListFilters } from "../utils/domain.utils.js"
import { CAMPAIGNS_BASE, paginatedList, parsePaginationQuery, withCampaignResourceLinksForActor, withRegistrationResourceLinks, withResourceLinks } from "../utils/response.utils.js"
import { campaignCollectionCreateAllowed, campaignItemActions, loadActorContext, evaluateRegistrationCollectionCreate, viewerRegistrationActions } from "../utils/hypermedia.permissions.js"

// --- Helpers de datas (API aceita ISO ou DD/MM/AAAA; BD guarda DATE como AAAA-MM-DD) ---

// Aceitar ISO (YYYY-MM-DD) ou formato PT (DD/MM/YYYY) vindos do cliente.
function parseFlexibleDate(raw) {
  const s = raw.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return isRealIsoDate(s) ? s : null
  }
  const m = /^(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})$/.exec(s)
  if (!m) return null
  const dd = Number(m[1])
  const mm = Number(m[2])
  const yyyy = Number(m[3])
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null
  const d = new Date(Date.UTC(yyyy, mm - 1, dd))
  if (
    d.getUTCFullYear() !== yyyy ||
    d.getUTCMonth() !== mm - 1 ||
    d.getUTCDate() !== dd
  ) {
    return null
  }
  const mmStr = String(mm).padStart(2, "0")
  const ddStr = String(dd).padStart(2, "0")
  return `${yyyy}-${mmStr}-${ddStr}`
}

// Formatar uma data em texto DD/MM/AAAA (UTC) para a listagem.
function formatDatePt(value) {
  const d = typeof value === "string" ? new Date(`${value}T12:00:00Z`) : value
  if (Number.isNaN(d.getTime())) return ""
  const dd = String(d.getUTCDate()).padStart(2, "0")
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0")
  const yyyy = d.getUTCFullYear()
  return `${dd}/${mm}/${yyyy}`
}

// Converter um valor de data para cadeia ISO AAAA-MM-DD (detalhe da campanha).
function toIsoDateString(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value
  }
  const d = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(d.getTime())) return ""
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, "0")
  const day = String(d.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${day}`
}

// --- Mapeamento de estado campanha (chaves UI → inteiro na BD) ---

// Mapear chaves UI (web) e legado inglês para o estado numérico em campanha.
const STATUS_UI_TO_DB = {
  planeada: 0,
  aberta_inscricoes: 1,
  encerrada_inscricoes: 2,
  em_progresso: 3,
  concluida: 4,
  cancelada: 5,
  draft: 0,
  scheduled: 1,
  ongoing: 3,
  completed: 4
}

const MAX_CAMPAIGN_TITLE_LENGTH = 255
const MAX_CAMPAIGN_INFORMATION_LENGTH = 8000
const MAX_CAMPAIGN_VACANCIES = 100_000

// Incluir praias e município na listagem (N:N via campanha_praia).
const CAMPAIGN_LIST_BEACHES_INCLUDE = {
  model: Beach,
  as: "beaches",
  through: { attributes: [] },
  attributes: ["name"],
  required: false,
  include: [
    {
      model: BeachLocation,
      as: "beachLocation",
      attributes: ["municipality"]
    }
  ]
}

// Derivar o local de encontro a partir do rascunho de informação (coluna local_encontro na BD).
function meetingLocationFromDraft(information) {
  const t = information?.trim() ?? ""
  if (t.length === 0) return "Local a definir"
  return t.length > 255 ? t.slice(0, 255) : t
}

// Campos opcionais: só entram no resultado os que vierem no pedido (a web não os envia).
function parseOptionalCampaignFields(body, meetingTime, sameDay) {
  const values = {}
  if (body.meetingLocation !== undefined) {
    const place = typeof body.meetingLocation === "string" ? body.meetingLocation.trim() : ""
    if (!place || place.length > 255) throw validationError({ meetingLocation: ["Invalid meeting location"] })
    values.meetingLocation = place
  }
  if (body.endTime !== undefined) {
    const time = body.endTime === null || body.endTime === "" ? null : formatMeetingTimeForDb(String(body.endTime))
    if (time !== null && !DAY_TIME.test(time)) throw validationError({ endTime: ["Invalid end time"] })
    if (time !== null && sameDay && time <= meetingTime) throw validationError({ endTime: ["End time must be after the start"] })
    values.endTime = time
  }
  if (body.whatToBring !== undefined) {
    const items = body.whatToBring ?? []
    if (!Array.isArray(items) || items.some((item) => typeof item !== "string" || !item.trim() || item.includes(","))) {
      throw validationError({ whatToBring: ["Invalid list"] })
    }
    const text = items.map((item) => item.trim()).join(",")
    if (text.length > 255) throw validationError({ whatToBring: ["List too long"] })
    values.whatToBring = text || null
  }
  return values
}

function toShortTime(value) {
  return value ? String(value).slice(0, 5) : null
}

function whatToBringList(campaign) {
  return campaign.whatToBring ? campaign.whatToBring.split(",") : []
}

// Vagas do pedido: undefined = campo não enviado; null ou vazio = sem limite.
function parseVacancies(raw) {
  if (raw === undefined) return undefined
  if (raw === null || raw === "") return null
  const value = typeof raw === "string" ? Number(raw.trim()) : raw
  if (!Number.isInteger(value) || value < 1 || value > MAX_CAMPAIGN_VACANCIES) {
    throw validationError({ vacancies: ["Invalid vacancies"] })
  }
  return value
}

const DAY_TIME = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/

// Texto do pedido sem espaços à volta; o que não for texto é recusado em vez de rebentar.
function trimmed(value) {
  if (value == null) return undefined
  if (typeof value !== "string") throw validationError(["Invalid request"])
  return value.trim()
}

// Normalizar a hora de encontro para guardar na base de dados (HH:MM → HH:MM:SS).
function formatMeetingTimeForDb(t) {
  const s = (t ?? "").trim()
  if (/^\d{2}:\d{2}$/.test(s)) return `${s}:00`
  return s.length > 0 ? s : null
}

// Agrupar estados da BD em 3 fases no detalhe (0=planeada, 1=ativa, 2=concluída).
function mapStatusForDetailsUi(db) {
  if (db === 4) return 2
  if (db === 1 || db === 2 || db === 3) return 1
  return 0
}

// Mapear o estado numérico da BD para a chave de edição na interface (statusKey / editStatus).
function editStatusKeyFromDbStatus(db) {
  const n = Number(db)
  if (n === 1) return "aberta_inscricoes"
  if (n === 2) return "encerrada_inscricoes"
  if (n === 3) return "em_progresso"
  if (n === 4) return "concluida"
  if (n === 5) return "cancelada"
  return "planeada"
}

// Obter o primeiro concelho associado às praias da campanha (para coluna municipality na listagem).
function firstMunicipalityFromCampaignBeaches(c) {
  for (const b of c.beaches ?? []) {
    const m = b.beachLocation?.municipality?.trim()
    if (m) return m
  }
  return null
}

// --- formato da API e listagem ---

// Transformar um registo de campanha no formato da API da listagem REST.
function mapCampaignToListItem(c) {
  const beachNames = (c.beaches ?? []).map((b) => b.name).join(", ")
  const start = formatDatePt(c.startDate)
  const end = formatDatePt(c.endDate)
  const muni = firstMunicipalityFromCampaignBeaches(c) ?? "—"
  return {
    id: c.id,
    title: c.title,
    municipality: muni,
    beach: beachNames.length > 0 ? beachNames : "—",
    startDate: start,
    endDate: end,
    statusKey: editStatusKeyFromDbStatus(c.status),
    districtCode: c.districtCode ?? null,
    organizerId: c.organizerId ?? null
  }
}

// Listar campanhas paginadas com filtros e praias associadas (âmbito depende do utilizador).
export async function listCampaigns(pagination, filters, userId) {
  const { offset, limit, page, pageSize } = pagination
  const where = await buildCampaignListWhere(filters, userId)
  const total = await Campaign.count({ where })
  const rows = await Campaign.findAll({
    where,
    include: [CAMPAIGN_LIST_BEACHES_INCLUDE],
    order: [["startDate", filters.soonestFirst ? "ASC" : "DESC"], ["id", "ASC"]],
    limit,
    offset
  })
  return {
    items: rows.map((c) => mapCampaignToListItem(c)),
    total,
    page,
    pageSize
  }
}

// --- Criação e actualização ---

// Validar e deduplicar os identificadores de praias no pedido de criação.
function parseCreateCampaignBeachIds(body) {
  const raw = body.beachIds
  if (!Array.isArray(raw)) {
    return null
  }
  const seen = new Set()
  const ids = []
  for (const item of raw) {
    if (typeof item !== "string") {
      return null
    }
    const id = item.trim()
    if (!isUuidParam(id) || seen.has(id)) {
      continue
    }
    seen.add(id)
    ids.push(id)
  }
  return ids.length > 0 ? ids : null
}

// Criar uma campanha e ligá-la às praias do distrito indicado (transacção campanha + campanha_praia).
export async function createCampaign(actorUserId, body) {
  const title = trimmed(body.title)
  const startRaw = trimmed(body.startDate)
  const endRaw = trimmed(body.endDate)
  const statusUi = trimmed(body.status)
  const information = trimmed(body.information) ?? ""
  const districtRaw = typeof body.district === "string" ? body.district.trim() : ""

  if (!title || !startRaw || !statusUi || !districtRaw) {
    throw validationError(["Invalid request"])
  }

  if (!isValidDistrictCode(districtRaw)) {
    throw validationError(["Invalid request"])
  }

  const beachIds = parseCreateCampaignBeachIds(body)
  if (!beachIds) {
    throw validationError(["Invalid request"])
  }

  if (title.length > MAX_CAMPAIGN_TITLE_LENGTH || information.length > MAX_CAMPAIGN_INFORMATION_LENGTH) {
    throw validationError(["Invalid request"])
  }

  const meetingTime = formatMeetingTimeForDb(trimmed(body.meetingTime))
  if (!DAY_TIME.test(meetingTime ?? "")) {
    throw validationError(["Invalid request"])
  }

  const startDate = parseFlexibleDate(startRaw)
  if (!startDate) {
    throw validationError(["Invalid request"])
  }

  let endDate = endRaw?.trim() ? parseFlexibleDate(endRaw.trim()) : startDate
  if (endRaw?.trim() && !endDate) {
    throw validationError(["Invalid request"])
  }
  if (!endDate) {
    endDate = startDate
  }

  assertCampaignEndOnOrAfterStart(startDate, endDate)

  const statusDb = Object.hasOwn(STATUS_UI_TO_DB, statusUi) ? STATUS_UI_TO_DB[statusUi] : undefined
  if (statusDb === undefined) {
    throw validationError(["Invalid request"])
  }

  const beaches = await Beach.findAll({
    where: { id: beachIds },
    include: [{ model: BeachLocation, as: "beachLocation", attributes: ["district"] }]
  })

  if (beaches.length !== beachIds.length) {
    throw validationError(["Invalid request"])
  }

  // Exigir que todas as praias escolhidas pertençam ao distrito indicado (distrito_codigo na campanha).
  for (const b of beaches) {
    const label = b.beachLocation?.district?.trim() ?? ""
    const code = districtCodeFromLabel(label)
    if (code !== districtRaw) {
      throw validationError(["Invalid request"])
    }
  }

  const vacancies = parseVacancies(body.vacancies) ?? null
  const extras = parseOptionalCampaignFields(body, meetingTime, startDate === endDate)

  // Criar campanha e ligações às praias numa transação atómica.
  const row = await sequelize.transaction(async (t) => {
    const now = new Date()
    const createdRow = await Campaign.create(
      {
        title,
        description: information.length > 0 ? information : null,
        meetingLocation: meetingLocationFromDraft(information),
        meetingTime,
        ...extras,
        startDate,
        endDate,
        status: statusDb,
        vacancies,
        organizerId: actorUserId,
        districtCode: districtRaw,
        createdAt: now,
        updatedAt: now
      },
      { transaction: t }
    )

    await CampaignBeach.bulkCreate(
      beachIds.map((beachId) => ({
        campaignId: createdRow.id,
        beachId,
        createdAt: now
      })),
      { transaction: t }
    )

    return createdRow
  })

  const created = await Campaign.findByPk(row.id, {
    include: [CAMPAIGN_LIST_BEACHES_INCLUDE]
  })

  if (!created) {
    throw notFoundError("Campaign")
  }

  return mapCampaignToListItem(created)
}

// Garantir gestão ao organizador da campanha ou ao admin (defesa em profundidade).
async function assertCanManageCampaign(actorUserId, campaign) {
  if (campaign.organizerId === actorUserId) {
    return
  }
  const user = await User.findByPk(actorUserId, { attributes: ["isAdmin"] })
  if (!user?.isAdmin) {
    throw createError(403, "Forbidden")
  }
}

// Actualizar os dados de uma campanha existente (organizador ou administrador).
export async function updateCampaign(actorUserId, campaignId, body) {
  const campaign = await Campaign.findByPk(campaignId, {
    include: [CAMPAIGN_LIST_BEACHES_INCLUDE]
  })

  if (!campaign) {
    throw notFoundError("Campaign")
  }

  await assertCanManageCampaign(actorUserId, campaign)

  const title = trimmed(body.title)
  const startRaw = trimmed(body.startDate)
  const endRaw = trimmed(body.endDate)
  const statusUi = trimmed(body.status)
  const information = trimmed(body.information) ?? ""

  if (!title || !startRaw || !statusUi) {
    throw validationError(["Invalid request"])
  }

  if (title.length > MAX_CAMPAIGN_TITLE_LENGTH || information.length > MAX_CAMPAIGN_INFORMATION_LENGTH) {
    throw validationError(["Invalid request"])
  }

  const meetingTime = formatMeetingTimeForDb(trimmed(body.meetingTime))
  if (!DAY_TIME.test(meetingTime ?? "")) {
    throw validationError(["Invalid request"])
  }

  const startDate = parseFlexibleDate(startRaw)
  if (!startDate) {
    throw validationError(["Invalid request"])
  }

  let endDate = endRaw?.trim() ? parseFlexibleDate(endRaw.trim()) : startDate
  if (endRaw?.trim() && !endDate) {
    throw validationError(["Invalid request"])
  }
  if (!endDate) {
    endDate = startDate
  }

  assertCampaignEndOnOrAfterStart(startDate, endDate)

  const statusDb = Object.hasOwn(STATUS_UI_TO_DB, statusUi) ? STATUS_UI_TO_DB[statusUi] : undefined
  if (statusDb === undefined) {
    throw validationError(["Invalid request"])
  }

  const vacancies = parseVacancies(body.vacancies)
  const extras = parseOptionalCampaignFields(body, meetingTime, startDate === endDate)

  await sequelize.transaction(async (transaction) => {
    // Mesmo bloqueio das inscrições: ninguém entra enquanto o limite muda.
    await campaign.reload({ transaction, lock: transaction.LOCK.UPDATE, include: [] })

    // Depois de concluída, a limpeza não reabre: as pessoas já viram o resultado. O resto pode ser acertado.
    if (campaign.status === STATUS_UI_TO_DB.concluida && statusDb !== STATUS_UI_TO_DB.concluida) {
      throw createError({
        status: 409,
        description: "Esta limpeza já foi concluída e não pode mudar de estado.",
        errors: { code: ["campaign_completed"] }
      })
    }

    if (vacancies !== undefined && vacancies !== campaign.vacancies) {
      const occupied = await countOccupiedVacancies(campaign.id, transaction)
      if (vacancies !== null && vacancies < occupied) {
        throw createError({
          status: 400,
          description: `Já há ${occupied} inscritos. Indica ${occupied} vagas ou mais.`,
          errors: { code: ["vacancies_below_enrolled"] }
        })
      }
      campaign.vacancies = vacancies
    }

    // O local de encontro vem das informações; se elas não mudaram, manter o que está guardado.
    if (body.information !== undefined && information !== (campaign.description ?? "").trim()) {
      // Um local indicado à parte não se perde quando só muda a descrição.
      if (campaign.meetingLocation === meetingLocationFromDraft(campaign.description)) {
        campaign.meetingLocation = meetingLocationFromDraft(information)
      }
      campaign.description = information.length > 0 ? information : null
    }
    campaign.set(extras)
    campaign.title = title
    campaign.meetingTime = meetingTime
    campaign.startDate = startDate
    campaign.endDate = endDate
    campaign.status = statusDb
    await campaign.save({ transaction })
  })

  const updated = await Campaign.findByPk(campaign.id, {
    include: [CAMPAIGN_LIST_BEACHES_INCLUDE]
  })

  if (!updated) {
    throw notFoundError("Campaign")
  }

  return mapCampaignToListItem(updated)
}

// Eliminar uma campanha (eliminação lógica) após verificar permissões de gestão.
export async function deleteCampaign(actorUserId, campaignId) {
  const campaign = await Campaign.findByPk(campaignId)

  if (!campaign) {
    throw notFoundError("Campaign")
  }

  await assertCanManageCampaign(actorUserId, campaign)
  await campaign.destroy()
}

// --- Detalhe da campanha e contexto do visitante ---

// Carregar a inscrição do utilizador autenticado nesta campanha (para indicadores e ligações hipermedia).
async function resolveViewerRegistration(campaignId, viewerUserId) {
  if (!viewerUserId || !isUuidParam(viewerUserId)) {
    return null
  }
  const row = await Registration.findOne({
    where: { campaignId, userId: viewerUserId },
    attributes: ["id", "userId", "role", "status", "attendance"]
  })
  if (!row) {
    return null
  }
  return {
    id: row.id,
    userId: row.userId,
    role: row.role,
    status: row.status,
    attendance: row.attendance
  }
}

// Indicar se o visitante pode publicar comentários na campanha (só após conclusão).
function resolveViewerCanPostComment(campaign, viewerUserId, isAdminViewer, viewerRegistration) {
  if (Number(campaign.status) !== 4) {
    return false
  }
  if (!viewerUserId || !isUuidParam(viewerUserId)) {
    return false
  }
  if (campaign.organizerId === viewerUserId) {
    return true
  }
  if (isAdminViewer) {
    return true
  }
  // Não permitir comentários de inscritos cancelados (estado 2).
  return viewerRegistration != null && viewerRegistration.status !== 2
}

// Devolver o detalhe da campanha com métricas agregadas e contexto do visitante.
export async function getCampaignDetails(campaignId, viewerUserId) {
  // Em paralelo: com a base de dados na rede, cada ida e volta conta.
  const viewerQuery =
    typeof viewerUserId === "string" && isUuidParam(viewerUserId)
      ? User.findByPk(viewerUserId, { attributes: ["isAdmin"] })
      : null
  const campaignQuery = Campaign.findByPk(campaignId, {
    include: [
      { model: User, as: "organizer", attributes: ["id", "name", "email", "phone", "entityName", "entityEmail"] },
      {
        model: Beach,
        as: "beaches",
        through: { attributes: [] },
        include: [
          {
            model: BeachLocation,
            as: "beachLocation",
            attributes: ["district", "municipality", "parish"]
          }
        ]
      }
    ]
  })
  const [viewer, campaign] = await Promise.all([viewerQuery, campaignQuery])
  const isAdminViewer = Boolean(viewer?.isAdmin)

  if (!campaign) {
    throw notFoundError("Campaign")
  }

  const beaches = (campaign.beaches ?? []).map((b) => ({
    id: b.id,
    name: b.name,
    latitude: b.latitude != null ? String(b.latitude) : "",
    longitude: b.longitude != null ? String(b.longitude) : "",
    district: b.beachLocation?.district ?? null,
    municipality: b.beachLocation?.municipality ?? null,
    parish: b.beachLocation?.parish ?? null
  }))

  const wasteWhere = { campaignId, deletedAt: null }
  // Contar comentários ocultos só para admins na métrica do detalhe.
  const commentsCountWhere = isAdminViewer
    ? { campaignId }
    : { campaignId, isVisible: true }

  const WASTE_METRICS_INCLUDE = [
    {
      model: Waste,
      as: "waste",
      attributes: ["id", "averageWeightGrams"],
      required: false,
      include: [
        {
          model: WasteType,
          as: "wasteType",
          attributes: ["id", "name"],
          required: false
        }
      ]
    }
  ]

  const [
    registrationsCount,
    attendedCount,
    pendingRegistrationsCount,
    commentsCount,
    wasteCollectionsCount,
    totalWasteUnits,
    wasteRowsForMetrics,
    viewerRegistration,
    enrollCheck
  ] = await Promise.all([
    countOccupiedVacancies(campaignId),
    Registration.count({ where: { campaignId, status: 1, attendance: true } }),
    Registration.count({ where: { campaignId, status: 0 } }),
    Comment.count({ where: commentsCountWhere }),
    WasteCollection.count({ where: wasteWhere }),
    WasteCollection.sum("unitQuantity", { where: wasteWhere }),
    WasteCollection.findAll({
      where: wasteWhere,
      attributes: ["unitQuantity", "actualWeightKg"],
      include: WASTE_METRICS_INCLUDE
    }),
    resolveViewerRegistration(campaignId, viewerUserId),
    // Hipermedia: indicador para a interface saber se pode mostrar acção de auto-inscrição.
    viewerQuery
      ? loadActorContext(viewerUserId).then((actor) => evaluateRegistrationCollectionCreate(actor, campaignId))
      : null
  ])

  const wasteImpact = computeWasteImpactTotals(wasteRowsForMetrics)

  const viewerCanPostComment = resolveViewerCanPostComment(
    campaign,
    viewerUserId,
    isAdminViewer,
    viewerRegistration
  )

  const viewerCanEnroll = enrollCheck?.allowed ?? false
  const viewerEnrollBlockReason = enrollCheck?.reason ?? null

  const metrics = {
    beachesCount: beaches.length,
    registrationsCount,
    attendedCount,
    pendingRegistrationsCount,
    commentsCount: campaign.status === 4 ? commentsCount : 0,
    wasteCollectionsCount,
    totalWasteUnits: Number(totalWasteUnits ?? 0),
    totalWasteWeightKg: wasteImpact.totalImpactWeightKg,
    totalActualWeightKg: wasteImpact.totalActualWeightKg,
    totalImpactWeightKg: wasteImpact.totalImpactWeightKg,
    wasteByType: wasteImpact.wasteByType
  }

  const canSeeOrganizerContact =
    Boolean(viewerUserId && campaign.organizerId === viewerUserId) || isAdminViewer

  const organizer = campaign.organizer
    ? {
        id: campaign.organizer.id,
        name: campaign.organizer.name,
        entityName: campaign.organizer.entityName ?? null,
        entityEmail: campaign.organizer.entityEmail ?? null,
        phone: campaign.organizer.phone?.trim() || null,
        ...(canSeeOrganizerContact ? { email: campaign.organizer.email } : {})
      }
    : null

  return {
    id: campaign.id,
    title: campaign.title,
    description: campaign.description,
    meetingLocation: campaign.meetingLocation,
    meetingTime: toShortTime(campaign.meetingTime),
    endTime: toShortTime(campaign.endTime),
    whatToBring: whatToBringList(campaign),
    startDate: toIsoDateString(campaign.startDate),
    endDate: toIsoDateString(campaign.endDate),
    districtCode: campaign.districtCode ?? null,
    status: mapStatusForDetailsUi(campaign.status),
    editStatus: editStatusKeyFromDbStatus(campaign.status),
    vacancies: campaign.vacancies ?? null,
    hasStarted: hasCampaignStarted(campaign),
    organizer,
    beaches,
    metrics,
    viewerCanPostComment,
    viewerCanEnroll,
    viewerEnrollBlockReason,
    viewerRegistration
  }
}

// Listar campos obrigatórios em falta no corpo PATCH da campanha (corpo completo, não parcial campo a campo).
function missingCampaignPatchFields(body) {
  const raw = body && typeof body === "object" ? body : {}
  const missing = []
  if (!raw.title || typeof raw.title !== "string" || !raw.title.trim()) missing.push("Title")
  if (!raw.startDate || typeof raw.startDate !== "string" || !raw.startDate.trim()) {
    missing.push("StartDate")
  }
  if (!raw.status || typeof raw.status !== "string" || !raw.status.trim()) missing.push("Status")
  if (raw.meetingTime === undefined || raw.meetingTime === null || raw.meetingTime === "") {
    missing.push("MeetingTime")
  }
  return missing
}

/**
 * Listar campanhas com filtros e paginação.
 * Método: GET
 * Rota: /campaigns
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Filtros: scope, status (estado), district (código), beach (id), datas, pesquisa q.
 * - Ordem: da data mais distante para a mais próxima; com order=soonest, ao contrário.
 * - Visibilidade e links dependem do papel do utilizador autenticado (hipermedia estrito).
 *
 * Notas técnicas:
 * - Eliminação lógica em campanha; organizador vê as suas campanhas.
 */
export const getAllCampaigns = async (req, res, next) => {
  try {
    // Carregar contexto do utilizador autenticado para filtrar âmbito e ligações hipermedia condicionais.
    const actor = await loadActorContext(req.user.sub)
    const filters = parseCampaignListFilters(req.query ?? {})
    const data = await listCampaigns(
      parsePaginationQuery(req.query ?? {}),
      filters,
      req.user?.sub
    )
    res.json(
      paginatedList(CAMPAIGNS_BASE, data, {
        query: req.query,
        includeCreate: campaignCollectionCreateAllowed(actor),
        mapItem: (item) =>
          withResourceLinks(CAMPAIGNS_BASE, item, {
            actions: campaignItemActions(actor, {
              id: item.id,
              organizerId: item.organizerId
            }),
            collection: "allCampaigns"
          })
      })
    )
  } catch (error) {
    passControllerError(error, next, "Error fetching campaigns")
  }
}

/**
 * Criar campanha de limpeza.
 * Método: POST
 * Rota: /campaigns
 * Autenticação: sim (Bearer JWT, admin ou organizador)
 *
 * Regras de negócio:
 * - Exigir distrito_codigo válido e beachIds do mesmo distrito.
 * - Associar praias via tabela intermédia campanha_praia (N:N).
 * - Actor torna-se organizador_id da campanha criada.
 *
 * Notas técnicas:
 * - Transacção Sequelize para campanha + campanha_praia.
 */
export const createCampaignHandler = async (req, res, next) => {
  try {
    const actor = await loadActorContext(req.user.sub)
    // createCampaign corre em transacção (campanha + campanha_praia).
    const data = await createCampaign(req.user.sub, req.body ?? {})
    const response = await withCampaignResourceLinksForActor(data, actor, {
      organizerId: req.user.sub
    })
    res.status(201).location(`${CAMPAIGNS_BASE}/${data.id}`).json(response)
  } catch (error) {
    passControllerError(error, next, "Error creating campaign")
  }
}

/**
 * Detalhe de campanha com praias, métricas e contexto do visitante.
 * Método: GET
 * Rota: /campaigns/:id
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Incluir inscrição do visitante (viewerRegistration) e indicador viewerCanEnroll quando aplicável.
 * - Comentários ocultos (is_visible=0) só visíveis a organizador/admin.
 *
 * Notas técnicas:
 * - Agregar métricas de inscrições e recolhas; links para sub-recursos condicionais.
 */
export const getCampaignById = async (req, res, next) => {
  try {
    const actor = await loadActorContext(req.user.sub)
    const data = await getCampaignDetails(req.params.id, req.user.sub)
    const campaignRow = { id: data.id, organizerId: data.organizer?.id ?? null }
    // Enriquecer inscrição do visitante com ligações de acção (cancelar, etc.).
    if (data.viewerRegistration) {
      const regActions = viewerRegistrationActions(actor, data.viewerRegistration, campaignRow)
      data.viewerRegistration = withRegistrationResourceLinks(
        data.id,
        data.viewerRegistration,
        regActions
      )
    }
    const body = await withCampaignResourceLinksForActor(data, actor, {
      organizerId: campaignRow.organizerId
    })
    res.json(body)
  } catch (error) {
    passControllerError(error, next, "Error fetching campaign")
  }
}

/**
 * Actualizar campanha existente.
 * Método: PATCH
 * Rota: /campaigns/:id
 * Autenticação: sim (Bearer JWT, organizador dono ou admin)
 *
 * Regras de negócio:
 * - Apenas organizador da campanha ou administrador podem editar.
 * - Validar transição de estado, datas e local de encontro.
 *
 * Notas técnicas:
 * - PATCH parcial com campos obrigatórios validados no controlador.
 */
export const updateCampaignHandler = async (req, res, next) => {
  try {
    const missing = missingCampaignPatchFields(req.body ?? {})
    if (missing.length > 0) {
      return next(missingFieldsValidationError(missing))
    }
    const actor = await loadActorContext(req.user.sub)
    const data = await updateCampaign(req.user.sub, req.params.id, req.body ?? {})
    const body = await withCampaignResourceLinksForActor(data, actor, {
      organizerId: data.organizerId
    })
    res.json(body)
  } catch (error) {
    passControllerError(error, next, "Error updating campaign")
  }
}

/**
 * Eliminar campanha (eliminação lógica).
 * Método: DELETE
 * Rota: /campaigns/:id
 * Autenticação: sim (Bearer JWT, organizador dono ou admin)
 *
 * Regras de negócio:
 * - Apenas organizador da campanha ou administrador podem eliminar.
 *
 * Notas técnicas:
 * - destroy() com eliminação lógica preenche deleted_at; filhos RESTRICT impedem eliminação física.
 * - Resposta 204 sem corpo.
 */
export const deleteCampaignHandler = async (req, res, next) => {
  try {
    await deleteCampaign(req.user.sub, req.params.id)
    res.status(204).send()
  } catch (error) {
    passControllerError(error, next, "Error deleting campaign")
  }
}

const ACTIVE_MAP_STATUSES = [1, 2, 3]

const PUBLIC_MAP_BEACH_INCLUDE = {
  model: Beach,
  as: "beaches",
  through: { attributes: [] },
  attributes: ["id", "name", "latitude", "longitude"],
  required: true,
  include: [
    {
      model: BeachLocation,
      as: "beachLocation",
      attributes: ["municipality", "district"]
    }
  ]
}

function campaignStartTime(value) {
  const s = toIsoDateString(value)
  const t = Date.parse(`${s}T12:00:00Z`)
  return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : t
}

function pickCloserCampaign(existing, candidate) {
  const now = Date.now()
  const existingDiff = Math.abs(campaignStartTime(existing.startDate) - now)
  const candidateDiff = Math.abs(campaignStartTime(candidate.startDate) - now)
  return candidateDiff < existingDiff ? candidate : existing
}

// Listar pinos de campanhas activas para o mapa público da homepage (sem autenticação).
export async function getPublicCampaignMap() {
  const campaigns = await Campaign.findAll({
    where: { status: ACTIVE_MAP_STATUSES },
    attributes: ["id", "title", "startDate", "endDate", "meetingTime", "meetingLocation", "status", "vacancies"],
    include: [PUBLIC_MAP_BEACH_INCLUDE],
    order: [["startDate", "ASC"]]
  })

  const enrolled = await countEnrolledByCampaign(campaigns.map((campaign) => campaign.id))
  const pinByBeachId = new Map()
  const campaignsByBeach = new Map()

  for (const campaign of campaigns) {
    const statusKey = editStatusKeyFromDbStatus(campaign.status)
    for (const beach of campaign.beaches ?? []) {
      const loc = beach.beachLocation
      campaignsByBeach.set(beach.id, [...(campaignsByBeach.get(beach.id) ?? []), campaign])
      const pin = {
        beachId: beach.id,
        beachName: beach.name,
        latitude: String(beach.latitude),
        longitude: String(beach.longitude),
        municipality: loc?.municipality ?? null,
        district: loc?.district ?? null,
        campaignId: campaign.id,
        title: campaign.title,
        startDate: toIsoDateString(campaign.startDate),
        endDate: toIsoDateString(campaign.endDate),
        status: statusKey,
        meetingTime: toShortTime(campaign.meetingTime),
        meetingLocation: campaign.meetingLocation,
        vacancies: campaign.vacancies ?? null,
        registrationsCount: enrolled.get(campaign.id) ?? 0,
        hasStarted: hasCampaignStarted(campaign)
      }
      const existing = pinByBeachId.get(beach.id)
      if (!existing) {
        pinByBeachId.set(beach.id, pin)
        continue
      }
      pinByBeachId.set(beach.id, pickCloserCampaign(existing, pin))
    }
  }

  return Array.from(pinByBeachId.values(), (pin) => {
    const active = campaignsByBeach.get(pin.beachId)
    return {
      ...pin,
      campaignsCount: active.length,
      // As outras campanhas da mesma praia, para o visitante também as poder abrir.
      otherCampaigns: active
        .filter((campaign) => campaign.id !== pin.campaignId)
        .map((campaign) => ({
          campaignId: campaign.id,
          title: campaign.title,
          startDate: toIsoDateString(campaign.startDate),
          meetingTime: toShortTime(campaign.meetingTime)
        }))
    }
  })
}

// Lugares ocupados por campanha, numa só consulta.
async function countEnrolledByCampaign(campaignId) {
  if (campaignId.length === 0) return new Map()
  const rows = await Registration.count({ where: { campaignId, status: [0, 1] }, group: ["campaignId"] })
  return new Map(rows.map((row) => [row.campaignId ?? row.campanha_id, row.count]))
}

/**
 * Detalhe público de uma campanha, para decidir antes de ter conta.
 * Método: GET
 * Rota: /campaigns/public/:id
 * Autenticação: não
 * Não inclui contactos nem quem está inscrito. Campanhas planeadas não são públicas.
 */
export const getPublicCampaignHandler = async (req, res, next) => {
  try {
    if (!isUuidParam(req.params.id)) throw validationError({ id: ["Invalid campaign id"] })
    const data = await getCampaignDetails(req.params.id, null)
    if (data.editStatus === "planeada") throw notFoundError("Campaign", req.params.id)
    res.json({
      id: data.id,
      title: data.title,
      description: data.description,
      meetingLocation: data.meetingLocation,
      meetingTime: data.meetingTime,
      endTime: data.endTime,
      whatToBring: data.whatToBring,
      startDate: data.startDate,
      endDate: data.endDate,
      editStatus: data.editStatus,
      vacancies: data.vacancies,
      registrationsCount: data.metrics.registrationsCount,
      hasStarted: data.hasStarted,
      organizerName: data.organizer?.entityName ?? data.organizer?.name ?? null,
      beaches: data.beaches
    })
  } catch (error) {
    passControllerError(error, next, "Error fetching public campaign")
  }
}

const escapeIcs = (text) => String(text).replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n")
const icsDateTime = (date, time) => `${date.replaceAll("-", "")}T${time.replace(":", "")}00`

/**
 * Evento de calendário (iCalendar) de uma campanha pública: no telemóvel abre "Adicionar ao calendário".
 * Método: GET
 * Rota: /campaigns/public/:id/calendar.ics
 * Autenticação: não
 */
export const getPublicCampaignCalendarHandler = async (req, res, next) => {
  try {
    if (!isUuidParam(req.params.id)) throw validationError({ id: ["Invalid campaign id"] })
    const data = await getCampaignDetails(req.params.id, null)
    if (data.editStatus === "planeada") throw notFoundError("Campaign", req.params.id)
    const startTime = data.meetingTime?.slice(0, 5) ?? "09:00"
    const endTime = data.endTime?.slice(0, 5) ?? `${String(Math.min(Number(startTime.slice(0, 2)) + 3, 23)).padStart(2, "0")}:${startTime.slice(3)}`
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Mariva//Limpezas de praia//PT",
      "BEGIN:VEVENT",
      `UID:${data.id}@mariva`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, "")}`,
      `DTSTART;TZID=Europe/Lisbon:${icsDateTime(data.startDate, startTime)}`,
      `DTEND;TZID=Europe/Lisbon:${icsDateTime(data.endDate, endTime)}`,
      `SUMMARY:${escapeIcs(data.title)}`,
      `LOCATION:${escapeIcs([data.meetingLocation, data.beaches[0]?.name].filter(Boolean).join(", "))}`,
      "END:VEVENT",
      "END:VCALENDAR"
    ]
    res.type("text/calendar; charset=utf-8").set("Content-Disposition", 'inline; filename="mariva.ics"').send(lines.join("\r\n") + "\r\n")
  } catch (error) {
    passControllerError(error, next, "Error building campaign calendar")
  }
}

// Restantes praias do catálogo, sem campanha activa, para o mapa da app.
async function getBeachesWithoutActiveCampaign(pins) {
  const beaches = await Beach.findAll({
    where: { id: { [Op.notIn]: pins.map((pin) => pin.beachId) } },
    attributes: ["id", "name", "latitude", "longitude"],
    include: [
      { model: BeachLocation, as: "beachLocation", attributes: ["municipality", "district"] }
    ],
    order: [["name", "ASC"]]
  })
  return beaches.map((beach) => ({
    beachId: beach.id,
    beachName: beach.name,
    latitude: String(beach.latitude),
    longitude: String(beach.longitude),
    municipality: beach.beachLocation?.municipality ?? null,
    district: beach.beachLocation?.district ?? null
  }))
}

/**
 * Mapa público de campanhas activas (homepage).
 * Método: GET
 * Rota: /campaigns/public-map
 * Autenticação: não
 * Resposta: items = praias com campanha activa; beaches = praias sem campanha activa.
 */
export const getPublicCampaignMapHandler = async (_req, res, next) => {
  try {
    const items = await getPublicCampaignMap()
    res.json({ items, beaches: await getBeachesWithoutActiveCampaign(items) })
  } catch (error) {
    passControllerError(error, next, "Error fetching public campaign map")
  }
}
