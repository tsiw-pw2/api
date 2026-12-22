import { Op } from "sequelize"
import { sequelize, Campaign, CampaignBeach, OrganizerRequest, Registration, User } from "../models/db.config.js"
import { bumpUserTokenVersion } from "../utils/auth.js"
import { createError, passControllerError, notFoundError, validationError, isUuidParam } from "../utils/error.utils.js"
import { listResponse, parsePaginationQuery } from "../utils/response.utils.js"

export const ORGANIZER_REQUESTS_BASE = "/organizer-requests"
const STATUS_KEYS = ["pending", "approved", "refused"]
const TEXT_LIMITS = { groupName: 150, municipality: 128, reason: 1000 }

function toRequestDto(row) {
  return {
    id: row.id,
    groupName: row.groupName,
    municipality: row.municipality,
    reason: row.reason,
    status: STATUS_KEYS[row.status],
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null
  }
}

// Presenças confirmadas de quem pede, para o administrador decidir com contexto.
async function attendanceSummary(userId) {
  const rows = await Registration.findAll({
    where: { userId, status: 1, attendance: true },
    attributes: ["campaignId"],
    include: [{ model: Campaign, as: "campaign", required: true, attributes: [], where: { status: { [Op.ne]: 5 } } }]
  })
  const campaignId = rows.map((row) => row.campaignId)
  return {
    campaignsCount: campaignId.length,
    beachesCount: campaignId.length === 0 ? 0 : await CampaignBeach.count({ where: { campaignId }, distinct: true, col: "beachId" })
  }
}

async function toAdminRequestDto(row) {
  const { id, name, email, avatarUrl, createdAt } = row.user
  return {
    ...toRequestDto(row),
    user: { id, name, email, avatarUrl: avatarUrl ?? null, createdAt: createdAt.toISOString(), ...(await attendanceSummary(id)) }
  }
}

/** POST /organizer-requests — voluntário autenticado; só um pedido por decidir de cada vez. */
export const createOrganizerRequest = async (req, res, next) => {
  try {
    const values = {}
    const errors = {}
    for (const [field, max] of Object.entries(TEXT_LIMITS)) {
      const value = typeof req.body?.[field] === "string" ? req.body[field].trim() : ""
      if (!value || value.length > max) errors[field] = ["Invalid value"]
      values[field] = value
    }
    if (Object.keys(errors).length > 0) throw validationError(errors)

    const row = await sequelize.transaction(async (transaction) => {
      // O bloqueio da conta impede dois pedidos iguais em simultâneo.
      const user = await User.findByPk(req.user.sub, { transaction, lock: transaction.LOCK.UPDATE })
      if (user.isAdmin || user.isOrganizer) {
        throw createError({ status: 409, description: "A tua conta já pode organizar limpezas.", errors: { code: ["already_organizer"] } })
      }
      if (await OrganizerRequest.count({ where: { userId: user.id, status: 0 }, transaction })) {
        throw createError({ status: 409, description: "Já tens um pedido à espera de resposta.", errors: { code: ["request_pending"] } })
      }
      return OrganizerRequest.create({ ...values, userId: user.id, createdAt: new Date() }, { transaction })
    })
    res.status(201).location(`${ORGANIZER_REQUESTS_BASE}/${row.id}`).json(toRequestDto(row))
  } catch (error) {
    passControllerError(error, next, "Error creating organizer request")
  }
}

/** GET /organizer-requests/me — último pedido de quem está autenticado, ou null. */
export const getMyOrganizerRequest = async (req, res, next) => {
  try {
    const row = await OrganizerRequest.findOne({ where: { userId: req.user.sub }, order: [["createdAt", "DESC"]] })
    res.json({ request: row ? toRequestDto(row) : null })
  } catch (error) {
    passControllerError(error, next, "Error fetching organizer request")
  }
}

/** GET /organizer-requests — administrador; por omissão só os pendentes, do mais antigo para o mais recente. */
export const getOrganizerRequests = async (req, res, next) => {
  try {
    const { offset, limit, page, pageSize } = parsePaginationQuery(req.query ?? {})
    const status = STATUS_KEYS.indexOf(req.query?.status ?? "pending")
    if (status < 0) throw validationError({ status: ["Invalid status"] })
    const { count: total, rows } = await OrganizerRequest.findAndCountAll({
      where: { status },
      include: [{ model: User, as: "user", required: true, attributes: ["id", "name", "email", "avatarUrl", "createdAt"] }],
      order: [["createdAt", "ASC"], ["id", "ASC"]],
      limit,
      offset
    })
    const items = await Promise.all(rows.map(toAdminRequestDto))
    res.json(listResponse(ORGANIZER_REQUESTS_BASE, items, { page, pageSize, total }, { omitCreate: true, query: req.query, mapItem: (item) => item }))
  } catch (error) {
    passControllerError(error, next, "Error fetching organizer requests")
  }
}

/** PATCH /organizer-requests/:id — administrador aprova ou recusa. Aprovar muda o cargo da conta. */
export const decideOrganizerRequest = async (req, res, next) => {
  try {
    if (!isUuidParam(req.params.id)) throw validationError({ id: ["Invalid request id"] })
    const status = STATUS_KEYS.indexOf(req.body?.status)
    if (status < 1) throw validationError({ status: ["Invalid status"] })
    const { row, user } = await sequelize.transaction(async (transaction) => {
      const row = await OrganizerRequest.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE })
      if (!row) throw notFoundError("Request", req.params.id)
      if (row.status !== 0) {
        throw createError({ status: 409, description: "Este pedido já teve resposta.", errors: { code: ["request_decided"] } })
      }
      const user = await User.findByPk(row.userId, { transaction, lock: transaction.LOCK.UPDATE })
      if (status === 1 && !user.isAdmin && !user.isOrganizer) {
        await user.update({
          isOrganizer: true,
          entityName: user.entityName ?? row.groupName,
          entityMunicipality: user.entityMunicipality ?? row.municipality
        }, { transaction })
      }
      await row.update({ status, decidedByUserId: req.user.sub, decidedAt: new Date() }, { transaction })
      return { row, user }
    })
    // O cargo vai no token: a pessoa volta a entrar para o novo cargo valer.
    if (status === 1) await bumpUserTokenVersion(user)
    res.json(toRequestDto(row))
  } catch (error) {
    passControllerError(error, next, "Error updating organizer request")
  }
}
