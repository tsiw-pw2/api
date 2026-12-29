import { sequelize, Campaign, Registration, User } from "../models/db.config.js"
import { createError, passControllerError, notFoundError, validationError, isUuidParam } from "../utils/error.utils.js"
import { countOccupiedVacancies, hasCampaignStarted, isCampaignFull, isCampaignOpenForSelfEnrollment, isEligibleForCampaignEnrollment } from "../utils/domain.utils.js"
import { CAMPAIGNS_BASE, paginatedList, parsePaginationQuery, withRegistrationResourceLinks } from "../utils/response.utils.js"
import { evaluateRegistrationCollectionCreate, loadActorContext, REGISTRATION_ENROLL_BLOCK_REASONS, registrationEnrollForbiddenError, registrationItemActions } from "../utils/hypermedia.permissions.js"
import { dispatchRegistrationCancelledEmail, dispatchRegistrationEmails } from "../services/email/transactional.js"

// Mapear registo Sequelize (inscricao + utilizador) para o formato JSON da API.
// papel: 0 voluntário, 1 coordenador; estado: 0 pendente, 1 confirmada, 2 cancelada.
function toRegistrationDto(row) {
  return {
    id: row.id,
    role: row.role,
    status: row.status,
    attendance: row.attendance,
    createdAt: row.createdAt.toISOString(),
    user: row.user
      ? {
          id: row.user.id,
          name: row.user.name,
          email: row.user.email,
          phone: row.user.phone ?? null
        }
      : null
  }
}

// Garantir que o pedido é do organizador da campanha ou de um administrador (defesa em profundidade; a rota já exige JWT).
async function assertOrganizerOrAdminForCampaign(requesterId, campaign) {
  if (campaign.organizerId === requesterId) {
    return
  }
  const user = await User.findByPk(requesterId, { attributes: ["isAdmin"] })
  if (user?.isAdmin) {
    return
  }
  throw createError(403, "Forbidden")
}

// Listar inscrições de uma campanha (organizador ou administrador); filtro opcional por estado na BD.
export async function listRegistrationsForCampaign(
  campaignId,
  requesterId,
  pagination,
  listOptions = {}
) {
  if (!isUuidParam(campaignId)) {
    throw validationError(["Invalid id"])
  }

  const campaign = await Campaign.findByPk(campaignId)
  if (!campaign) {
    throw notFoundError("Campaign")
  }

  await assertOrganizerOrAdminForCampaign(requesterId, campaign)

  const { offset, limit, page, pageSize } = pagination
  const where = { campaignId }

  // Filtro de estado: 0 pendente, 1 confirmada, 2 cancelada (coluna estado em inscricao).
  if (listOptions.status != null) {
    const s = Number(listOptions.status)
    if (s !== 0 && s !== 1 && s !== 2) {
      throw validationError(["Invalid request"])
    }
    where.status = s
  }

  const total = await Registration.count({ where })
  const rows = await Registration.findAll({
    where,
    include: [
      { model: User, as: "user", attributes: ["id", "name", "email", "phone"] }
    ],
    order: [[{ model: User, as: "user" }, "name", "ASC"]],
    limit,
    offset
  })

  return {
    items: rows.map((r) => toRegistrationDto(r)),
    total,
    page,
    pageSize
  }
}

async function loadRegistrationDto(registrationId) {
  const row = await Registration.findByPk(registrationId, {
    include: [
      { model: User, as: "user", attributes: ["id", "name", "email", "phone"] }
    ]
  })
  if (!row) {
    throw notFoundError("Registration")
  }
  return toRegistrationDto(row)
}

// Bloquear a linha da campanha: dois pedidos para a última vaga ficam em fila e o segundo já vê a contagem certa.
async function lockCampaign(campaignId, transaction) {
  const campaign = await Campaign.findByPk(campaignId, {
    transaction,
    lock: transaction.LOCK.UPDATE
  })
  if (!campaign) {
    throw notFoundError("Campaign")
  }
  return campaign
}

async function assertHasVacancy(campaign, transaction) {
  if (isCampaignFull(campaign, await countOccupiedVacancies(campaign.id, transaction))) {
    throw registrationEnrollForbiddenError(REGISTRATION_ENROLL_BLOCK_REASONS.CAMPAIGN_FULL)
  }
}

// Inscrever o utilizador autenticado na campanha (ou reactivar inscrição cancelada/eliminada logicamente).
export async function createSelfRegistration(campaignId, userId) {
  if (!isUuidParam(campaignId)) {
    throw validationError(["Invalid id"])
  }

  const registrationId = await sequelize.transaction(async (transaction) => {
    const campaign = await lockCampaign(campaignId, transaction)

    // Campanha tem de estar planeada ou aberta a inscrições (0 ou 1 na BD) e ainda não ter começado.
    if (!isCampaignOpenForSelfEnrollment(campaign.status)) {
      throw registrationEnrollForbiddenError(REGISTRATION_ENROLL_BLOCK_REASONS.CAMPAIGN_CLOSED)
    }
    if (hasCampaignStarted(campaign)) {
      throw registrationEnrollForbiddenError(REGISTRATION_ENROLL_BLOCK_REASONS.CAMPAIGN_STARTED)
    }

    const user = await User.findByPk(userId, {
      attributes: ["isBlocked", "birthDate"],
      transaction
    })
    if (!user || user.isBlocked) {
      throw validationError(["Invalid request"])
    }

    // Idade mínima 16 anos para auto-inscrição.
    if (!isEligibleForCampaignEnrollment(user.birthDate)) {
      const { UNDER_AGE, PROFILE_INCOMPLETE } = REGISTRATION_ENROLL_BLOCK_REASONS
      throw registrationEnrollForbiddenError(user.birthDate ? UNDER_AGE : PROFILE_INCOMPLETE)
    }

    // Incluir registos eliminados logicamente para permitir reactivar inscrição cancelada.
    const existing = await Registration.findOne({
      where: { campaignId, userId },
      paranoid: false,
      transaction
    })
    // Inscrição activa (não cancelada e não eliminada logicamente) impede novo POST.
    if (existing && !existing.deletedAt && existing.status !== 2) {
      throw registrationEnrollForbiddenError(REGISTRATION_ENROLL_BLOCK_REASONS.ALREADY_ENROLLED)
    }

    await assertHasVacancy(campaign, transaction)

    const now = new Date()
    if (existing) {
      // Reactivar em vez de criar duplicado (único por campanha_id + utilizador_id).
      existing.deletedAt = null
      existing.role = 0
      existing.status = 1
      existing.attendance = null
      existing.updatedAt = now
      await existing.save({ transaction })
      return existing.id
    }

    // Nova inscrição: papel 0 (voluntário), estado 1 (confirmada por auto-inscrição).
    const row = await Registration.create(
      { campaignId, userId, role: 0, status: 1, createdAt: now, updatedAt: now },
      { transaction }
    )
    return row.id
  })

  return loadRegistrationDto(registrationId)
}

// Number(null) e Number("") dão 0, que é um valor válido: só aceitar números ou texto com algarismos.
function parseCode(raw) {
  return typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "") ? Number(raw) : Number.NaN
}

// Aplicar papel, estado e presença pedidos por quem gere a campanha.
async function applyManagerChanges(registration, campaign, body, transaction) {
  if (body.role !== undefined) {
    const r = parseCode(body.role)
    if (r !== 0 && r !== 1) {
      throw validationError(["Invalid request"])
    }
    registration.role = r
  }

  if (body.status !== undefined) {
    const s = parseCode(body.status)
    if (s !== 0 && s !== 1 && s !== 2) {
      throw validationError(["Invalid request"])
    }
    // Voltar a aceitar uma inscrição cancelada ocupa uma vaga.
    if (registration.status === 2 && s !== 2) {
      await assertHasVacancy(campaign, transaction)
    }
    registration.status = s
  }

  if (body.attendance !== undefined) {
    if (body.attendance !== null && typeof body.attendance !== "boolean") {
      throw validationError(["Invalid request"])
    }
    // Uma inscrição cancelada não conta para a limpeza: marcar a presença só parecia ter resultado.
    if (body.attendance === true && registration.status === 2) {
      throw createError({
        status: 409,
        description: "Esta inscrição foi cancelada.",
        errors: { code: ["registration_cancelled"] }
      })
    }
    registration.attendance = body.attendance
  }
}

// Actualizar papel, estado ou presença de uma inscrição consoante as permissões do pedido.
export async function updateRegistration(registrationId, requesterId, body) {
  if (!isUuidParam(registrationId)) {
    throw validationError(["Invalid id"])
  }

  const target = await Registration.findByPk(registrationId, { attributes: ["campaignId"] })
  if (!target) {
    throw notFoundError("Registration")
  }

  const { campaign, volunteerUserId, becameCancelled } = await sequelize.transaction(
    async (transaction) => {
      const campaign = await lockCampaign(target.campaignId, transaction)
      const registration = await Registration.findByPk(registrationId, { transaction })
      if (!registration) {
        throw notFoundError("Registration")
      }
      const wasCancelled = registration.status === 2

      // Organizador da campanha ou admin podem gerir qualquer inscrição; voluntário só a própria.
      const isOrgOrAdmin =
        campaign.organizerId === requesterId ||
        (await User.findByPk(requesterId, { attributes: ["isAdmin"], transaction }))?.isAdmin

      if (isOrgOrAdmin) {
        await applyManagerChanges(registration, campaign, body, transaction)
      } else {
        // Voluntário só pode cancelar a própria inscrição (estado=2).
        if (registration.userId !== requesterId || Number(body?.status) !== 2) {
          throw createError(403, "Forbidden")
        }
        // Cancelar uma limpeza já concluída apagava-a do impacto da pessoa.
        if (campaign.status === 4) {
          throw createError({
            status: 409,
            description: "Esta limpeza já foi concluída. Já não podes cancelar a inscrição.",
            errors: { code: ["campaign_completed"] }
          })
        }
        registration.status = 2
      }
      await registration.save({ transaction })

      return {
        campaign,
        volunteerUserId: registration.userId,
        becameCancelled: registration.status === 2 && !wasCancelled
      }
    }
  )

  if (becameCancelled) {
    dispatchRegistrationCancelledEmail({ campaign, volunteerUserId })
  }

  return loadRegistrationDto(registrationId)
}

// Confirmar que a inscrição pertence à campanha indicada no URL (sub-recurso aninhado).
async function assertRegistrationInCampaign(campaignId, registrationId) {
  if (!isUuidParam(campaignId) || !isUuidParam(registrationId)) {
    throw validationError(["Invalid id"])
  }
  const row = await Registration.findByPk(registrationId, { attributes: ["campaignId"] })
  if (!row || row.campaignId !== campaignId) {
    throw notFoundError("Registration")
  }
}

/**
 * Listar inscrições de uma campanha.
 * Método: GET
 * Rota: /campaigns/:id/registrations
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Organizador da campanha ou admin vê lista completa; filtro opcional de estado (0|1|2).
 * - Voluntário inscrito pode ver conforme hipermedia.permissions.
 *
 * Notas técnicas:
 * - Inscrição única por (campanha_id, utilizador_id); estado e presença em inscricao.
 */
export const getAllRegistrations = async (req, res, next) => {
  try {
    const actor = await loadActorContext(req.user.sub)
    const campaignId = req.params.id
    const base = `${CAMPAIGNS_BASE}/${campaignId}/registrations`
    const campaign = await Campaign.findByPk(campaignId, {
      attributes: ["id", "organizerId"]
    })
    if (!campaign) {
      return next(notFoundError("Campaign"))
    }
    let statusFilter = null
    const statusRaw = req.query?.status
    if (statusRaw != null && statusRaw !== "") {
      const s = Number(statusRaw)
      if (s !== 0 && s !== 1 && s !== 2) {
        return next(validationError(["Invalid request"]))
      }
      statusFilter = s
    }
    const data = await listRegistrationsForCampaign(
      campaignId,
      req.user.sub,
      parsePaginationQuery(req.query ?? {}),
      { status: statusFilter }
    )
    res.json(
      paginatedList(base, data, {
        query: req.query,
        // Hipermedia: inscrição via POST na campanha, não na coleção de listagem; omitCreate evita ligação create enganador.
        omitCreate: true,
        mapItem: (item) =>
          withRegistrationResourceLinks(
            campaignId,
            { ...item, userId: item.user?.id },
            registrationItemActions(actor, { ...item, userId: item.user?.id }, campaign)
          )
      })
    )
  } catch (error) {
    passControllerError(error, next, "Error fetching registrations")
  }
}

/**
 * Auto-inscrição do utilizador autenticado na campanha.
 * Método: POST
 * Rota: /campaigns/:id/registrations
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Campanha em estado aberta_inscricoes, por começar e com vagas; idade mínima 16 (birthDate).
 * - Reactivar inscrição cancelada em vez de duplicar; papel voluntário por defeito.
 *
 * Notas técnicas:
 * - evaluateRegistrationCollectionCreate valida elegibilidade antes de criar.
 */
export const createRegistrationHandler = async (req, res, next) => {
  try {
    const actor = await loadActorContext(req.user.sub)
    const campaignId = req.params.id
    const base = `${CAMPAIGNS_BASE}/${campaignId}/registrations`
    const campaign = await Campaign.findByPk(campaignId, {
      attributes: ["id", "organizerId"]
    })
    if (!campaign) {
      return next(notFoundError("Campaign"))
    }
    // Validar elegibilidade (estado da campanha, perfil, inscrição existente) antes de criar.
    const enrollCheck = await evaluateRegistrationCollectionCreate(actor, campaignId)
    if (!enrollCheck.allowed) {
      return next(registrationEnrollForbiddenError(enrollCheck.reason))
    }
    const data = await createSelfRegistration(campaignId, req.user.sub)
    const actions = registrationItemActions(
      actor,
      { ...data, userId: req.user.sub },
      campaign
    )
    const response = withRegistrationResourceLinks(campaignId, data, actions)
    res.status(201).location(`${base}/${data.id}`).json(response)

    const campaignForEmail = await Campaign.findByPk(campaignId, {
      attributes: ["id", "title", "startDate", "meetingLocation", "organizerId"]
    })
    if (campaignForEmail) {
      dispatchRegistrationEmails({
        campaign: campaignForEmail,
        volunteerUserId: req.user.sub,
        volunteerName: data.user?.name ?? "Voluntário"
      })
    }
  } catch (error) {
    passControllerError(error, next, "Error creating registration")
  }
}

/**
 * Actualizar inscrição (estado, função, presença).
 * Método: PATCH
 * Rota: /campaigns/:id/registrations/:registrationId
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Organizador/admin: confirmar, cancelar, marcar presença, alterar função.
 * - Voluntário: cancelar apenas a própria inscrição (estado=2).
 *
 * Notas técnicas:
 * - estado: 0 pendente, 1 confirmada, 2 cancelada; presenca booleana opcional.
 */
export const updateRegistrationHandler = async (req, res, next) => {
  try {
    const actor = await loadActorContext(req.user.sub)
    const campaignId = req.params.id
    await assertRegistrationInCampaign(campaignId, req.params.registrationId)
    const campaign = await Campaign.findByPk(campaignId, {
      attributes: ["id", "organizerId"]
    })
    if (!campaign) {
      return next(notFoundError("Campaign"))
    }
    const data = await updateRegistration(
      req.params.registrationId,
      req.user.sub,
      req.body ?? {}
    )
    const regRow = await Registration.findByPk(req.params.registrationId, {
      attributes: ["userId", "status"]
    })
    const actions = registrationItemActions(
      actor,
      { id: data.id, userId: regRow?.userId, status: data.status },
      campaign
    )
    res.json(withRegistrationResourceLinks(campaignId, data, actions))
  } catch (error) {
    passControllerError(error, next, "Error updating registration")
  }
}

