import bcrypt from "bcryptjs"
import { hasImageSignature } from "../utils/image-upload.js"
import crypto from "node:crypto"
import { Op } from "sequelize"
import { sequelize, User, Registration, RefreshToken, OrganizerRequest, Campaign, CampaignBeach, Beach, Waste, WasteCollection, WasteType } from "../models/db.config.js"
import { attachAuthSession, buildSessionTokenResource, bumpUserTokenVersion, sessionResourceLinks, signAccessToken } from "../utils/auth.js"
import { notifyPasswordChanged, notifyWelcome } from "../services/email/transactional.js"
import { createError, passControllerError, notFoundError, validationError, isUuidParam } from "../utils/error.utils.js"
import { campaignStatusKey, computeWasteImpactTotals, hasCampaignStarted, parsePhoneField, parseProfileBirthDateField, toIsoDateOnly, BCRYPT_ROUNDS } from "../utils/domain.utils.js"
import { CAMPAIGNS_BASE, SESSIONS_BASE, USERS_BASE, USERS_ME_PATH, listResponse, parsePaginationQuery, userSubResourcePath, withCampaignResourceLinks, withEmbeddedCampaignLinks, withMeResourceLinks, withRegistrationResourceLinks, withResourceLinks } from "../utils/response.utils.js"
import { contains } from "../utils/search.utils.js"
import { adminUserItemActions } from "../utils/hypermedia.permissions.js"
import { deleteCloudinaryAvatar, isCloudinaryAvatarUrlForUser, isStoredCloudinaryAvatarUrl, uploadAvatarBuffer } from "../services/cloudinaryAvatar.service.js"
import { deleteLocalAvatar, isCloudinaryConfigured, isLocalAvatarForUser, saveLocalAvatar } from "../services/localAvatar.service.js"

// --- Avatar (Cloudinary + validação de ficheiro) ---

async function removeStoredAvatarAsset(userId, avatarUrl) {
  if (isLocalAvatarForUser(avatarUrl, userId)) return deleteLocalAvatar(avatarUrl)
  if (!avatarUrl || !isStoredCloudinaryAvatarUrl(avatarUrl)) return
  await deleteCloudinaryAvatar(userId)
}

const MAX_BLOCK_REASON_LENGTH = 2000
// Filtros da listagem de contas: um administrador que também organiza conta só como administrador.
const USER_GROUPS = {
  volunteer: { isAdmin: false, isOrganizer: false },
  organizer: { isAdmin: false, isOrganizer: true },
  admin: { isAdmin: true },
  blocked: { isBlocked: true }
}
const USER_ROLES = new Set(["volunteer", "organizer", "admin"])

// --- Papéis e formato da API de perfil ---

// Derivar papel REST a partir dos indicadores is_admin e is_organizador na BD.
function resolveUserRoleKey(user) {
  if (user.isAdmin) return "admin"
  if (user.isOrganizer) return "organizer"
  return "volunteer"
}

// Aplicar papel solicitado às colunas booleanas do modelo User.
function applyRoleToUser(user, role) {
  if (role === "admin") {
    user.isAdmin = true
    user.isOrganizer = false
    return
  }
  if (role === "organizer") {
    user.isAdmin = false
    user.isOrganizer = true
    return
  }
  user.isAdmin = false
  user.isOrganizer = false
}

const emailInUseError = () => validationError({ credentials: ["Unable to create account"], code: ["email_in_use"] })

/**
 * Registar conta de voluntário.
 * Método: POST
 * Rota: /users
 * Autenticação: não
 *
 * Regras de negócio:
 * - Criar utilizador com is_admin e is_organizer a false; exigir birthDate válida.
 * - Email único; palavra-passe com mínimo 8 caracteres.
 * - Iniciar sessão automaticamente após registo (JWT + cookie de token de actualização).
 *
 * Notas técnicas:
 * - Limite de pedidos de registo aplicado na rota (users.routes.js).
 * - Gravar palavra_passe com bcrypt; nunca devolver passwordHash.
 */
export const createUser = async (req, res, next) => {
  try {
    const body = req.body ?? {}
    const name = typeof body.name === "string" ? body.name.trim() : ""
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
    const password = typeof body.password === "string" ? body.password : ""

    if (!name || name.length > 150 || !email || password.length < 8) {
      return next(validationError({ credentials: ["Invalid name, email or password"] }))
    }

    // birthDate obrigatória no registo público (idade mínima validada em inscrições).
    let birthDate
    try {
      birthDate = parseProfileBirthDateField(body.birthDate)
    } catch (error) {
      return next(error)
    }

    // Verificar email duplicado; mensagem genérica para não revelar contas existentes.
    const existing = await User.findOne({ where: { email } })
    if (existing) {
      return next(emailInUseError())
    }

    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS)
    const now = new Date()
    const user = await User.create({
      name,
      email,
      birthDate,
      passwordHash: hash,
      isAdmin: false,
      isOrganizer: false,
      isBlocked: false,
      createdAt: now,
      updatedAt: now
    })

    // Iniciar sessão automaticamente após registo (mesmo fluxo que POST /sessions).
    await attachAuthSession(res, user)
    const token = signAccessToken(user)
    const resource = withMeResourceLinks(toProfileDto(user))
    resource.links.session = { href: SESSIONS_BASE, method: "POST" }
    resource.session = {
      id: "current",
      token,
      links: sessionResourceLinks()
    }
    res.status(201).location(`${USERS_BASE}/${user.id}`).json(resource)
    notifyWelcome({ userId: user.id, userName: user.name })
  } catch (error) {
    // Dois registos ao mesmo tempo passam ambos a verificação; a unicidade na BD trava o segundo.
    if (error?.name === "SequelizeUniqueConstraintError") return next(emailInUseError())
    passControllerError(error, next, "Error creating user")
  }
}

export async function prepareAvatarUpload(req, res, next) {
  try {
    const user = await User.findByPk(req.user.sub, { attributes: ["id", "avatarUrl"] })
    // Remover avatar Cloudinary anterior antes do novo upload (evitar ficheiros órfãos).
    if (user?.avatarUrl && isStoredCloudinaryAvatarUrl(user.avatarUrl)) {
      await removeStoredAvatarAsset(user.id, user.avatarUrl)
    }
    next()
  } catch (error) {
    passControllerError(error, next, "Error preparing avatar upload")
  }
}

// Mapear utilizador para formato da API de perfil (/users/me); nunca expor passwordHash.
function toProfileDto(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    avatarUrl: user.avatarUrl ?? null,
    birthDate: toIsoDateOnly(user.birthDate),
    entityName: user.entityName ?? null,
    entityMunicipality: user.entityMunicipality ?? null,
    entityEmail: user.entityEmail ?? null,
    role: resolveUserRoleKey(user),
    isAdmin: user.isAdmin,
    isOrganizer: user.isOrganizer,
    isBlocked: user.isBlocked,
    blockedReason: user.blockedReason ?? null,
    blockedAt: user.blockedAt ? user.blockedAt.toISOString() : null,
    receiveEmailNotifications: user.receiveEmailNotifications !== false,
    createdAt: user.createdAt ? user.createdAt.toISOString() : null
  }
}

// Mapear utilizador para linha da listagem admin (campos extra face ao público).
function toAdminUserRow(user) {
  return {
    ...toPublicUser(user),
    phone: user.phone ?? null,
    birthDate: toIsoDateOnly(user.birthDate),
    avatarUrl: user.avatarUrl ?? null,
    role: resolveUserRoleKey(user),
    createdAt: user.createdAt ? user.createdAt.toISOString() : null
  }
}

// Mapear utilizador para vista pública mínima (sem dados de perfil sensíveis).
function toPublicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isAdmin: user.isAdmin,
    isOrganizer: user.isOrganizer,
    isBlocked: user.isBlocked,
    blockedReason: user.blockedReason,
    blockedAt: user.blockedAt ? user.blockedAt.toISOString() : null
  }
}

// --- Actualização de perfil e palavra-passe ---

async function getProfile(userId) {
  const user = await User.findByPk(userId, {
    attributes: { exclude: ["passwordHash"] }
  })
  if (!user) {
    throw notFoundError("User", userId)
  }
  return toProfileDto(user)
}

function isNonEmptyEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
}

function isValidAvatarUrlInput(raw, userId) {
  return isCloudinaryAvatarUrlForUser(raw, userId) || isLocalAvatarForUser(raw, userId)
}

// Validar assinatura do ficheiro e enviar buffer para Cloudinary; gravar URL segura em avatar_url. Sem Cloudinary, fica no disco.
async function validateAndApplyUploadedAvatarFile(userId, user, file) {
  const buffer = file.buffer
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw validationError(["Invalid avatar file"])
  }
  if (!hasImageSignature(buffer)) {
    throw validationError(["Invalid avatar file"])
  }
  if (!isCloudinaryConfigured()) {
    const previous = user.avatarUrl
    user.avatarUrl = await saveLocalAvatar(userId, file)
    await removeStoredAvatarAsset(userId, previous)
    return
  }
  try {
    const result = await uploadAvatarBuffer(userId, buffer)
    user.avatarUrl = result.secure_url
  } catch {
    throw validationError(["Invalid avatar file"])
  }
}

const ENTITY_LIMITS = { entityName: 150, entityMunicipality: 128, entityEmail: 255 }

// Dados do grupo ou entidade; texto vazio apaga. Só fazem sentido em quem organiza.
function applyEntityFields(user, body) {
  for (const [field, max] of Object.entries(ENTITY_LIMITS)) {
    if (body[field] === undefined) continue
    if (!user.isOrganizer && !user.isAdmin) throw createError(403, "Forbidden")
    const value = typeof body[field] === "string" ? body[field].trim() : body[field] === null ? "" : null
    if (value === null || value.length > max || (field === "entityEmail" && value && !isNonEmptyEmail(value))) {
      throw validationError({ [field]: ["Invalid value"] })
    }
    user[field] = value || null
  }
}

async function updateProfile(userId, body, uploadedFile = null) {
  const user = await User.findByPk(userId)
  if (!user) {
    throw notFoundError("User", userId)
  }
  if (user.isBlocked) {
    throw createError(403, "Forbidden")
  }

  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : ""
    if (name.length === 0 || name.length > 150) {
      throw validationError(["Invalid name"])
    }
    user.name = name
  }

  if (body.email !== undefined) {
    const raw = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
    if (!isNonEmptyEmail(raw)) {
      throw validationError(["Invalid email"])
    }
    // Garantir unicidade de email excluindo o próprio utilizador.
    const existing = await User.findOne({
      where: { email: raw, id: { [Op.ne]: userId } }
    })
    if (existing) {
      throw validationError(["Email already in use"])
    }
    user.email = raw
  }

  if (body.phone !== undefined) {
    user.phone = parsePhoneField(body.phone)
  }

  if (body.birthDate !== undefined) {
    user.birthDate = parseProfileBirthDateField(body.birthDate, { allowEmpty: true })
  }

  applyEntityFields(user, body)

  if (body.receiveEmailNotifications !== undefined) {
    user.receiveEmailNotifications = Boolean(body.receiveEmailNotifications)
  }

  if (uploadedFile != null) {
    // Carregamento multiparte: validar assinatura do ficheiro e enviar buffer para Cloudinary.
    await validateAndApplyUploadedAvatarFile(userId, user, uploadedFile)
  } else if (body.avatarUrl !== undefined) {
    if (body.avatarUrl === null || body.avatarUrl === "") {
      await removeStoredAvatarAsset(userId, user.avatarUrl)
      user.avatarUrl = null
    } else if (typeof body.avatarUrl === "string") {
      const raw = body.avatarUrl.trim()
      if (raw.length === 0) {
        await removeStoredAvatarAsset(userId, user.avatarUrl)
        user.avatarUrl = null
      } else if (!isValidAvatarUrlInput(raw, userId)) {
        throw validationError(["Invalid avatar URL"])
      } else {
        user.avatarUrl = raw
      }
    } else {
      throw validationError(["Invalid avatar URL"])
    }
  }

  await user.save()
  return getProfile(userId)
}

// Actualizar palavra-passe via PATCH /users/me (corpo JSON com currentPassword e newPassword).
async function applyPasswordChange(userId, body) {
  const currentPassword =
    typeof body?.currentPassword === "string" ? body.currentPassword : ""
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : ""
  if (!currentPassword || newPassword.length < 8) {
    throw validationError({ password: ["Invalid password"] })
  }
  const user = await User.findByPk(userId)
  if (!user) {
    throw createError(401, "Unauthorized")
  }
  if (user.isBlocked) {
    throw createError(403, "Forbidden")
  }
  // Confirmar palavra-passe actual antes de gravar o novo hash.
  const valid = await bcrypt.compare(currentPassword, user.passwordHash)
  if (!valid) {
    throw createError({
      status: 400,
      description: "A palavra-passe actual não está correcta.",
      errors: { currentPassword: ["Invalid current password"] }
    })
  }
  user.passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS)
  await user.save({ fields: ["passwordHash", "updatedAt"] })
  await bumpUserTokenVersion(user)
  return user
}

/**
 * Consultar perfil do utilizador autenticado.
 * Método: GET
 * Rota: /users/me
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Devolver formato da API de perfil sem dados sensíveis; admin recebe ligação allUsers.
 *
 * Notas técnicas:
 * - links.self canónico em /users/{id}; links.me em /users/me.
 */
export const getMe = async (req, res, next) => {
  try {
    const data = await getProfile(req.user.sub)
    const extraLinks =
      req.user.role === "admin"
        ? { allUsers: { href: USERS_BASE, method: "GET" } }
        : {}
    res.json(withMeResourceLinks(data, { extraLinks }))
  } catch (error) {
    passControllerError(error, next, "Error fetching profile")
  }
}

/**
 * Actualizar perfil do utilizador autenticado.
 * Método: PATCH
 * Rota: /users/me
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Permitir alterar nome, email, telefone; recusar contas bloqueadas.
 * - Email único entre utilizadores; telefone normalizado para dígitos.
 *
 * Notas técnicas:
 * - Palavra-passe e avatar têm rotas dedicadas (/me/password, /me/avatar).
 * - Corpo JSON apenas; multipart rejeitado neste rota.
 */
export const patchMe = async (req, res, next) => {
  try {
    const body = req.body ?? {}
    // Palavra-passe e avatar têm rotas dedicadas; rejeitar campos neste rota.
    if (body.currentPassword !== undefined || body.newPassword !== undefined) {
      throw validationError({
        password: ["Use PATCH /users/me/password to change password"]
      })
    }
    if ((req.headers["content-type"] || "").toLowerCase().includes("multipart/form-data")) {
      throw validationError({
        avatar: ["Use PATCH /users/me/avatar to upload an avatar file"]
      })
    }
    const data = await updateProfile(req.user.sub, body, null)
    const extraLinks =
      req.user.role === "admin"
        ? { allUsers: { href: USERS_BASE, method: "GET" } }
        : {}
    res.json(withMeResourceLinks(data, { extraLinks }))
  } catch (error) {
    passControllerError(error, next, "Error updating profile")
  }
}

// --- Histórico e impacto próprios ---

/**
 * Impacto do utilizador autenticado.
 * Método: GET
 * Rota: /users/me/impact
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Só contam campanhas com presença confirmada, já começadas e não canceladas.
 * - Os resíduos são os totais dessas campanhas: as recolhas não são registadas por pessoa.
 * - Com ?year=AAAA contam só as campanhas começadas nesse ano.
 */
export const getMyImpact = async (req, res, next) => {
  try {
    const year = req.query?.year
    if (year !== undefined && !/^\d{4}$/.test(String(year))) throw validationError({ year: ["Invalid year"] })
    const rows = await Registration.findAll({
      where: { userId: req.user.sub, status: 1, attendance: true },
      attributes: ["id"],
      include: [
        {
          model: Campaign,
          as: "campaign",
          required: true,
          where: {
            status: { [Op.ne]: 5 },
            ...(year ? { startDate: { [Op.between]: [`${year}-01-01`, `${year}-12-31`] } } : {})
          },
          attributes: ["id", "startDate", "meetingTime"]
        }
      ]
    })
    const campaignId = rows.map((row) => row.campaign).filter((c) => hasCampaignStarted(c)).map((c) => c.id)
    const [beachesCount, collections] = await Promise.all([
      CampaignBeach.count({ where: { campaignId }, distinct: true, col: "beachId" }),
      WasteCollection.findAll({
        where: { campaignId },
        attributes: ["unitQuantity", "actualWeightKg"],
        include: [
          {
            model: Waste,
            as: "waste",
            attributes: ["id", "averageWeightGrams"],
            required: false,
            include: [{ model: WasteType, as: "wasteType", attributes: ["id", "name"], required: false }]
          }
        ]
      })
    ])
    const { totalImpactWeightKg, wasteByType } = computeWasteImpactTotals(collections)
    res.json({
      campaignsCount: campaignId.length,
      beachesCount,
      totalImpactWeightKg,
      wasteByType,
      links: { self: { href: `${USERS_ME_PATH}/impact`, method: "GET" } }
    })
  } catch (error) {
    passControllerError(error, next, "Error fetching impact")
  }
}

/**
 * Histórico de inscrições do utilizador autenticado, da campanha mais recente para a mais antiga.
 * Método: GET
 * Rota: /users/me/registrations
 * Autenticação: sim (Bearer JWT)
 */
export const getMyRegistrations = async (req, res, next) => {
  try {
    const { offset, limit, page, pageSize } = parsePaginationQuery(req.query ?? {})
    const { count: total, rows } = await Registration.findAndCountAll({
      where: { userId: req.user.sub },
      include: [
        {
          model: Campaign,
          as: "campaign",
          required: true,
          attributes: ["id", "title", "startDate", "endDate", "status"]
        }
      ],
      order: [
        [{ model: Campaign, as: "campaign" }, "startDate", "DESC"],
        ["id", "ASC"]
      ],
      limit,
      offset
    })
    res.json(
      listResponse(`${USERS_ME_PATH}/registrations`, rows, { page, pageSize, total }, {
        omitCreate: true,
        query: req.query,
        mapItem: (row) => {
          const dto = toUserRegistrationListItem(row)
          dto.campaign.statusKey = campaignStatusKey(row.campaign.status)
          return withRegistrationResourceLinks(row.campaign.id, dto, { self: true })
        }
      })
    )
  } catch (error) {
    passControllerError(error, next, "Error fetching registrations")
  }
}

/**
 * Alterar palavra-passe do utilizador autenticado.
 * Método: PATCH
 * Rota: /users/me/password
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Exigir currentPassword correcta e newPassword com mínimo 8 caracteres.
 * - Recusar contas bloqueadas.
 *
 * Notas técnicas:
 * - Após alteração, renovar sessão (novo JWT + token de actualização) via attachAuthSession.
 * - Limite de pedidos aplicado na rota.
 */
export const patchMePassword = async (req, res, next) => {
  try {
    const user = await applyPasswordChange(req.user.sub, req.body ?? {})
    // Renovar sessão após alteração de palavra-passe (novo JWT + token de actualização).
    await attachAuthSession(res, user)
    const token = signAccessToken(user)
    notifyPasswordChanged({ userId: user.id, userName: user.name })
    res.json(buildSessionTokenResource(token))
  } catch (error) {
    passControllerError(error, next, "Error updating password")
  }
}

/**
 * Eliminar a própria conta.
 * Método: DELETE
 * Rota: /users/me
 * Autenticação: sim (Bearer JWT), com a palavra-passe no corpo
 *
 * Regras de negócio:
 * - Quem tem campanhas por terminar tem de as terminar ou eliminar primeiro; o último administrador não sai.
 * - As inscrições em campanhas por começar são canceladas e libertam a vaga.
 * - Os dados pessoais são apagados; presenças e recolhas ficam nos totais das campanhas, sem nome.
 */
export const deleteMe = async (req, res, next) => {
  try {
    const password = typeof req.body?.password === "string" ? req.body.password : ""
    const previousAvatar = await sequelize.transaction(async (transaction) => {
      // Todos os administradores ficam bloqueados: dois não podem sair ao mesmo tempo.
      const admins = await User.findAll({
        where: { isAdmin: true, isBlocked: false, deletedAt: null }, attributes: ["id"], transaction, lock: transaction.LOCK.UPDATE
      })
      const user = await User.findByPk(req.user.sub, { transaction, lock: transaction.LOCK.UPDATE })
      if (!user || !password || !(await bcrypt.compare(password, user.passwordHash))) {
        throw createError({ status: 400, description: "A palavra-passe não está certa.", errors: { password: ["Invalid password"] } })
      }
      if (await Campaign.count({ where: { organizerId: user.id, status: { [Op.lt]: 4 } }, transaction })) {
        throw createError({
          status: 409,
          description: "Tens limpezas por terminar. Termina-as ou elimina-as antes de saíres.",
          errors: { code: ["has_open_campaigns"] }
        })
      }
      if (user.isAdmin && admins.every((admin) => admin.id === user.id)) {
        throw createError({ status: 409, description: "És a única pessoa a administrar. Escolhe outra antes de saíres.", errors: { code: ["last_admin"] } })
      }

      const registrations = await Registration.findAll({
        where: { userId: user.id, status: [0, 1] },
        include: [{ model: Campaign, as: "campaign", required: true, attributes: ["id", "startDate", "meetingTime"] }],
        transaction
      })
      const upcoming = registrations.filter((row) => !hasCampaignStarted(row.campaign)).map((row) => row.id)
      await Registration.update({ status: 2 }, { where: { id: upcoming }, transaction })
      await OrganizerRequest.destroy({ where: { userId: user.id }, transaction })
      await RefreshToken.destroy({ where: { userId: user.id }, transaction })

      const { avatarUrl } = user
      await user.update({
        name: "Conta eliminada",
        email: `eliminado-${user.id}@mariva.invalid`,
        phone: null,
        birthDate: null,
        avatarUrl: null,
        entityName: null,
        entityMunicipality: null,
        entityEmail: null,
        blockedReason: null,
        passwordHash: await bcrypt.hash(crypto.randomBytes(32).toString("hex"), BCRYPT_ROUNDS),
        isAdmin: false,
        isOrganizer: false,
        isBlocked: false,
        blockedAt: null,
        receiveEmailNotifications: false,
        tokenVersion: Number(user.tokenVersion ?? 0) + 1,
        deletedAt: new Date()
      }, { transaction })
      return avatarUrl
    })
    // A fotografia está fora da base de dados: se falhar, a conta já foi eliminada na mesma.
    await removeStoredAvatarAsset(req.user.sub, previousAvatar).catch((error) => console.error("Error removing avatar", error))
    res.status(204).send()
  } catch (error) {
    passControllerError(error, next, "Error deleting account")
  }
}

/**
 * Actualizar avatar por carregamento multiparte ou URL Cloudinary.
 * Método: PATCH
 * Rota: /users/me/avatar
 * Autenticação: sim (Bearer JWT)
 *
 * Regras de negócio:
 * - Ficheiro jpeg/png/webp até 2 MB; validar assinatura do ficheiro no servidor.
 * - URL externa só aceite se pertencer ao utilizador no Cloudinary.
 *
 * Notas técnicas:
 * - prepareAvatarUpload remove avatar Cloudinary anterior antes do carregamento.
 * - Pode combinar campos de perfil (nome, email, telefone) no mesmo pedido.
 */
export const patchMeAvatar = async (req, res, next) => {
  try {
    const body = {
      name: req.body?.name,
      email: req.body?.email,
      phone: req.body?.phone,
      avatarUrl: req.body?.avatarUrl
    }
    const data = await updateProfile(req.user.sub, body, req.file ?? null)
    const extraLinks =
      req.user.role === "admin"
        ? { allUsers: { href: USERS_BASE, method: "GET" } }
        : {}
    res.json(withMeResourceLinks(data, { extraLinks }))
  } catch (error) {
    passControllerError(error, next, "Error updating avatar")
  }
}

/**
 * Listar utilizadores (vista administrador).
 * Método: GET
 * Rota: /users
 * Autenticação: sim (Bearer JWT, papel admin)
 *
 * Regras de negócio:
 * - Paginação padrão; filtro opcional papel=volunteer (utilizadores com inscrições).
 * - Opcionais: q (nome ou email) e group=volunteer|organizer|admin|blocked (cargo ou bloqueio actual).
 *
 * Notas técnicas:
 * - Listagem sem ligações de criação (create); cada item expõe acções admin via hipermedia.
 */
export const getAllUsers = async (req, res, next) => {
  try {
    const { offset, limit, page, pageSize } = parsePaginationQuery(req.query ?? {})
    const roleRaw = req.query?.role
    if (roleRaw != null && roleRaw !== "") {
      if (typeof roleRaw !== "string" || roleRaw.trim().toLowerCase() !== "volunteer") {
        return next(validationError({ role: ["Invalid role filter"] }))
      }
    }
    const volunteerOnly = typeof roleRaw === "string" && roleRaw.trim().toLowerCase() === "volunteer"

    const where = { deletedAt: null }
    const group = req.query?.group
    if (group != null && group !== "") {
      if (!Object.hasOwn(USER_GROUPS, group)) return next(validationError({ group: ["Invalid group"] }))
      Object.assign(where, USER_GROUPS[group])
    }
    const q = typeof req.query?.q === "string" ? req.query.q.trim().slice(0, 100) : ""
    if (q) {
      where[Op.or] = [contains(User, "name", q), contains(User, "email", q)]
    }
    if (volunteerOnly) {
      // Filtrar apenas utilizadores com pelo menos uma inscrição em campanha.
      const registrationRows = await Registration.findAll({
        attributes: ["userId"],
        group: ["userId"],
        raw: true
      })
      const userIds = registrationRows.map((row) => row.userId).filter(Boolean)
      if (userIds.length === 0) {
        res.json(
          listResponse(USERS_BASE, [], { page, pageSize, total: 0 }, {
            updateMethod: "PATCH",
            query: req.query,
            omitCreate: true
          })
        )
        return
      }
      where.id = { [Op.in]: userIds }
    }

    const { count, rows } = await User.findAndCountAll({
      where,
      attributes: { exclude: ["passwordHash"] },
      // O id desempata contas criadas no mesmo segundo, para não se repetirem entre páginas.
      order: [["createdAt", "DESC"], ["id", "ASC"]],
      limit,
      offset
    })
    const activity = await listActivity(rows.map((u) => u.id))
    const items = rows.map((u) => ({ ...toAdminUserRow(u), ...activity(u.id) }))
    res.json(
      listResponse(USERS_BASE, items, { page, pageSize, total: count }, {
        updateMethod: "PATCH",
        query: req.query,
        omitCreate: true,
        mapItem: (item) =>
          withResourceLinks(USERS_BASE, item, {
            actions: adminUserItemActions(),
            collection: "allUsers"
          })
      })
    )
  } catch (error) {
    passControllerError(error, next, "Error fetching users")
  }
}

/**
 * Gerir utilizador por identificador (admin).
 * Método: PATCH
 * Rota: /users/:id
 * Autenticação: sim (Bearer JWT, papel admin)
 *
 * Regras de negócio:
 * - Alterar papel (volunteer | organizer | admin) ou isBlocked com blockedReason obrigatório.
 * - Impedir auto-bloqueio e auto-rebaixamento de admin.
 *
 * Notas técnicas:
 * - bumpUserTokenVersion invalida JWT e tokens de actualização após mudança de papel ou bloqueio.
 */
export const patchUserById = async (req, res, next) => {
  try {
    const targetId = req.params.id
    if (!isUuidParam(targetId)) {
      return next(validationError({ id: ["Invalid user id"] }))
    }
    // Impedir que o admin se auto-bloqueie.
    if (req.user.sub === targetId && req.body?.isBlocked !== undefined) {
      return next(createError(403, "Forbidden"))
    }
    const user = await User.findByPk(targetId)
    if (!user) {
      return next(notFoundError("user", targetId))
    }
    if (req.body?.role !== undefined) {
      const role = typeof req.body.role === "string" ? req.body.role.trim() : ""
      if (!USER_ROLES.has(role)) {
        return next(validationError({ role: ["Invalid role"] }))
      }
      // Impedir auto-rebaixamento de administrador.
      if (req.user.sub === targetId && role !== "admin" && user.isAdmin) {
        return next(createError(403, "Forbidden"))
      }
      applyRoleToUser(user, role)
    }
    if (req.body?.isBlocked === true) {
      // Bloqueio exige motivo; desbloqueio limpa blockedReason e blockedAt.
      const reason =
        typeof req.body.blockedReason === "string" ? req.body.blockedReason.trim() : ""
      if (!reason || reason.length > MAX_BLOCK_REASON_LENGTH) {
        return next(validationError({ blockedReason: ["Invalid blocked reason"] }))
      }
      user.isBlocked = true
      user.blockedReason = reason
      user.blockedAt = new Date()
    } else if (req.body?.isBlocked === false) {
      user.isBlocked = false
      user.blockedReason = null
      user.blockedAt = null
    }

    if (req.body?.role !== undefined || req.body?.isBlocked !== undefined) {
      await user.save()
      // Invalidar JWT e tokens de actualização após mudança de papel ou bloqueio.
      await bumpUserTokenVersion(user)
    }
    await user.reload()
    const resource = toAdminUserRow(user)
    res.json(
      withResourceLinks(USERS_BASE, resource, { updateMethod: "PATCH", collection: "allUsers" })
    )
  } catch (error) {
    passControllerError(error, next, "Error updating user")
  }
}

// --- Vista admin: detalhe, inscrições e campanhas organizadas ---

// Agrupar estado numérico da campanha em 3 fases (igual ao detalhe em campaigns.controller).
function campaignStatusPhase(dbStatus) {
  const db = Number(dbStatus)
  if (db === 4) return 2
  if (db === 1 || db === 2 || db === 3) return 1
  return 0
}

async function findAdminUserById(userId) {
  const user = await User.findByPk(userId, {
    attributes: { exclude: ["passwordHash"] }
  })
  if (!user) {
    throw notFoundError("User", userId)
  }
  return user
}

// Presenças confirmadas e pedido para organizar por decidir, de todas as contas de uma página da listagem.
async function listActivity(userId) {
  const [attendances, requests] = await Promise.all([
    Registration.findAll({
      where: { userId, status: 1, attendance: true },
      attributes: ["userId", [sequelize.fn("COUNT", sequelize.col("id")), "total"]],
      group: ["userId"],
      raw: true
    }),
    OrganizerRequest.findAll({ where: { userId, status: 0 }, attributes: ["userId"], raw: true })
  ])
  const attended = new Map(attendances.map((row) => [row.userId, Number(row.total)]))
  const pending = new Set(requests.map((row) => row.userId))
  return (id) => ({ attendedCount: attended.get(id) ?? 0, hasPendingRequest: pending.has(id) })
}

// Praias diferentes em que a pessoa teve presença confirmada.
async function countAttendedBeaches(userId) {
  const rows = await Registration.findAll({ where: { userId, status: 1, attendance: true }, attributes: ["campaignId"], raw: true })
  return CampaignBeach.count({ where: { campaignId: rows.map((row) => row.campaignId) }, distinct: true, col: "beachId" })
}

// Agregar métricas de actividade do utilizador para a vista admin.
async function userActivityMetrics(userId) {
  const [registrationsCount, organizedCampaignsCount, wasteCollectionsCount, beachesCreatedCount, attendedCount, missedCount, attendedBeachesCount] =
    await Promise.all([
      Registration.count({ where: { userId } }),
      Campaign.count({ where: { organizerId: userId } }),
      WasteCollection.count({ where: { recordedByUserId: userId } }),
      Beach.count({ where: { createdByUserId: userId } }),
      Registration.count({ where: { userId, status: 1, attendance: true } }),
      Registration.count({ where: { userId, status: 1, attendance: false } }),
      countAttendedBeaches(userId)
    ])
  return {
    registrationsCount,
    organizedCampaignsCount,
    wasteCollectionsCount,
    beachesCreatedCount,
    attendedCount,
    missedCount,
    attendedBeachesCount
  }
}

function toAdminUserDetail(user, metrics) {
  return {
    ...toAdminUserRow(user),
    metrics
  }
}

function toUserRegistrationListItem(row) {
  const campaign = row.campaign
  const campaignDto = campaign
    ? withEmbeddedCampaignLinks({
        id: campaign.id,
        title: campaign.title,
        startDate: toIsoDateOnly(campaign.startDate),
        endDate: toIsoDateOnly(campaign.endDate),
        status: campaignStatusPhase(campaign.status)
      })
    : null
  return {
    id: row.id,
    role: row.role,
    status: row.status,
    attendance: row.attendance,
    createdAt: row.createdAt.toISOString(),
    campaign: campaignDto
  }
}

// Links hipermedia para sub-recursos só-leitura do utilizador (vista admin).
function userAdminDetailLinks(userId) {
  return {
    registrations: {
      href: userSubResourcePath(userId, "registrations"),
      method: "GET"
    },
    organizedCampaigns: {
      href: userSubResourcePath(userId, "organized-campaigns"),
      method: "GET"
    }
  }
}

function toUserOrganizedCampaignItem(campaign) {
  return {
    id: campaign.id,
    title: campaign.title,
    startDate: toIsoDateOnly(campaign.startDate),
    endDate: toIsoDateOnly(campaign.endDate),
    status: campaignStatusPhase(campaign.status),
    districtCode: campaign.districtCode ?? null
  }
}

/**
 * Detalhe de utilizador com métricas de actividade (admin).
 * Método: GET
 * Rota: /users/:id
 * Autenticação: sim (Bearer JWT, papel admin)
 *
 * Regras de negócio:
 * - Incluir contagens de inscrições, campanhas organizadas, recolhas e praias criadas.
 *
 * Notas técnicas:
 * - Links para sub-recursos registrations e organized-campaigns (somente leitura).
 */
export const getUserById = async (req, res, next) => {
  try {
    const userId = req.params.id
    if (!isUuidParam(userId)) {
      return next(validationError({ id: ["Invalid user id"] }))
    }
    const user = await findAdminUserById(userId)
    // Métricas paralelas: inscrições, campanhas organizadas, recolhas e praias criadas.
    const metrics = await userActivityMetrics(userId)
    const resource = toAdminUserDetail(user, metrics)
    res.json(
      withResourceLinks(USERS_BASE, resource, {
        updateMethod: "PATCH",
        collection: "allUsers",
        extraLinks: userAdminDetailLinks(userId)
      })
    )
  } catch (error) {
    passControllerError(error, next, "Error fetching user")
  }
}

/**
 * Histórico de inscrições de um utilizador (admin).
 * Método: GET
 * Rota: /users/:id/registrations
 * Autenticação: sim (Bearer JWT, papel admin)
 *
 * Regras de negócio:
 * - Listar inscrições paginadas com campanha associada e estado/presença.
 *
 * Notas técnicas:
 * - Coleção só leitura (omitCreate); links para campanha canónica em /campaigns/{id}.
 */
export const getUserRegistrations = async (req, res, next) => {
  try {
    const userId = req.params.id
    if (!isUuidParam(userId)) {
      return next(validationError({ id: ["Invalid user id"] }))
    }
    await findAdminUserById(userId)
    const { offset, limit, page, pageSize } = parsePaginationQuery(req.query ?? {})
    const where = { userId }
    const total = await Registration.count({ where })
    const rows = await Registration.findAll({
      where,
      include: [
        {
          model: Campaign,
          as: "campaign",
          attributes: ["id", "title", "startDate", "endDate", "status"]
        }
      ],
      order: [["createdAt", "DESC"]],
      limit,
      offset
    })
    const collectionPath = userSubResourcePath(userId, "registrations")
    res.json(
      listResponse(collectionPath, rows, { page, pageSize, total }, {
        omitCreate: true,
        query: req.query,
        collectionLinks: {
          user: { href: `${USERS_BASE}/${userId}`, method: "GET" }
        },
        mapItem: (row) => {
          const dto = toUserRegistrationListItem(row)
          const campaignId = row.campaign?.id
          if (!campaignId) {
            return { ...dto, links: { self: { href: collectionPath, method: "GET" } } }
          }
          return withRegistrationResourceLinks(
            campaignId,
            dto,
            { self: true },
            {
              user: { href: `${USERS_BASE}/${userId}`, method: "GET" },
              campaign: { href: `${CAMPAIGNS_BASE}/${campaignId}`, method: "GET" }
            }
          )
        }
      })
    )
  } catch (error) {
    passControllerError(error, next, "Error fetching user registrations")
  }
}

/**
 * Campanhas organizadas por um utilizador (admin).
 * Método: GET
 * Rota: /users/:id/organized-campaigns
 * Autenticação: sim (Bearer JWT, papel admin)
 *
 * Regras de negócio:
 * - Listar campanhas onde organizador_id corresponde ao utilizador.
 *
 * Notas técnicas:
 * - Coleção só leitura; cada item com ligações hipermedia de campanha.
 */
export const getUserOrganizedCampaigns = async (req, res, next) => {
  try {
    const userId = req.params.id
    if (!isUuidParam(userId)) {
      return next(validationError({ id: ["Invalid user id"] }))
    }
    await findAdminUserById(userId)
    const { offset, limit, page, pageSize } = parsePaginationQuery(req.query ?? {})
    const where = { organizerId: userId }
    const total = await Campaign.count({ where })
    const rows = await Campaign.findAll({
      where,
      attributes: ["id", "title", "startDate", "endDate", "status", "districtCode"],
      order: [["startDate", "DESC"]],
      limit,
      offset
    })
    const collectionPath = userSubResourcePath(userId, "organized-campaigns")
    res.json(
      listResponse(collectionPath, rows, { page, pageSize, total }, {
        omitCreate: true,
        query: req.query,
        collectionLinks: {
          user: { href: `${USERS_BASE}/${userId}`, method: "GET" },
          allCampaigns: { href: CAMPAIGNS_BASE, method: "GET" }
        },
        mapItem: (row) => withCampaignResourceLinks(toUserOrganizedCampaignItem(row))
      })
    )
  } catch (error) {
    passControllerError(error, next, "Error fetching user campaigns")
  }
}
