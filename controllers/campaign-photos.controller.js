// Fotografias da limpeza: quem a organiza junta e apaga; vê quem pode ver as recolhas.
import crypto from "node:crypto"
import { sequelize, Campaign, CampaignPhoto } from "../models/db.config.js"
import { deleteCampaignPhotoFile, saveCampaignPhotoFile } from "../services/localAvatar.service.js"
import { actorHasCampaignManagementPrivilege, assertCanAccessCampaignWasteData, hasCampaignStarted } from "../utils/domain.utils.js"
import { createError, isUuidParam, notFoundError, passControllerError, validationError } from "../utils/error.utils.js"
import { hasImageSignature } from "../utils/image-upload.js"

const MAX_PHOTOS = 12

const toPhotoDto = (row) => ({ id: row.id, url: row.url, createdAt: row.createdAt.toISOString() })

async function assertManager(req, transaction) {
  if (!isUuidParam(req.params.id)) throw validationError({ id: ["Invalid campaign id"] })
  const campaign = await Campaign.findByPk(req.params.id, transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {})
  if (!campaign) throw notFoundError("Campaign", req.params.id)
  if (!(await actorHasCampaignManagementPrivilege(req.user.sub, campaign))) throw createError(403, "Forbidden")
  return campaign
}

/** GET /campaigns/:id/photos */
export const getCampaignPhotos = async (req, res, next) => {
  try {
    if (!isUuidParam(req.params.id)) throw validationError({ id: ["Invalid campaign id"] })
    await assertCanAccessCampaignWasteData(req.user.sub, req.params.id)
    const rows = await CampaignPhoto.findAll({ where: { campaignId: req.params.id }, order: [["createdAt", "DESC"], ["id", "ASC"]] })
    res.json({ items: rows.map(toPhotoDto) })
  } catch (error) {
    passControllerError(error, next, "Error fetching campaign photos")
  }
}

/** Corre antes de receber o ficheiro, para não o carregar de quem não pode. */
export const requireCampaignManager = async (req, res, next) => {
  try {
    await assertManager(req)
    next()
  } catch (error) {
    passControllerError(error, next, "Error checking campaign")
  }
}

/** POST /campaigns/:id/photos — multipart, campo `photo`; só depois de a limpeza começar. */
export const createCampaignPhoto = async (req, res, next) => {
  let url = null
  try {
    if (!hasImageSignature(req.file?.buffer)) throw validationError({ photo: ["Invalid photo"] })
    const row = await sequelize.transaction(async (transaction) => {
      const campaign = await assertManager(req, transaction)
      if (!hasCampaignStarted(campaign)) {
        throw createError({ status: 400, description: "Só podes juntar fotografias depois de a limpeza começar.", errors: { code: ["campaign_not_started"] } })
      }
      if ((await CampaignPhoto.count({ where: { campaignId: campaign.id }, transaction })) >= MAX_PHOTOS) {
        throw createError({ status: 409, description: `Cada limpeza pode ter até ${MAX_PHOTOS} fotografias.`, errors: { code: ["too_many_photos"] } })
      }
      const id = crypto.randomUUID()
      url = await saveCampaignPhotoFile(id, req.file)
      return CampaignPhoto.create({ id, campaignId: campaign.id, userId: req.user.sub, url, createdAt: new Date() }, { transaction })
    })
    res.status(201).json(toPhotoDto(row))
  } catch (error) {
    if (url) await deleteCampaignPhotoFile(url).catch(() => {})
    passControllerError(error, next, "Error saving campaign photo")
  }
}

/** DELETE /campaigns/:id/photos/:photoId */
export const deleteCampaignPhoto = async (req, res, next) => {
  try {
    await assertManager(req)
    if (!isUuidParam(req.params.photoId)) throw validationError({ photoId: ["Invalid photo id"] })
    const row = await CampaignPhoto.findOne({ where: { id: req.params.photoId, campaignId: req.params.id } })
    if (!row) throw notFoundError("Photo", req.params.photoId)
    await row.destroy()
    await deleteCampaignPhotoFile(row.url).catch((error) => console.error("Error removing photo", error))
    res.status(204).end()
  } catch (error) {
    passControllerError(error, next, "Error deleting campaign photo")
  }
}
