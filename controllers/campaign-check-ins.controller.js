// Confirmar a própria presença pela localização. É uma alternativa ao QR: quem organiza pode sempre corrigir.
import { Beach, Campaign, Registration } from "../models/db.config.js"
import { distanceInMeters, isWithinCheckInHours } from "../utils/domain.utils.js"
import { createError, isUuidParam, notFoundError, passControllerError, validationError } from "../utils/error.utils.js"

// As coordenadas são as da praia, não as do ponto de encontro, por isso a margem é larga.
export const CHECK_IN_RADIUS_METERS = 500
const MAX_ACCURACY_METERS = 200

const coordinate = (value, max) => (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= max ? value : null)
const refuse = (code, description) => createError({ status: 409, description, errors: { code: [code] } })

/** POST /campaigns/:id/check-ins — { latitude, longitude, accuracy }. A posição não é guardada. */
export const createCheckIn = async (req, res, next) => {
  try {
    if (!isUuidParam(req.params.id)) throw validationError({ id: ["Invalid campaign id"] })
    const latitude = coordinate(req.body?.latitude, 90)
    const longitude = coordinate(req.body?.longitude, 180)
    const accuracy = coordinate(req.body?.accuracy, 100_000)
    if (latitude == null || longitude == null || accuracy == null) throw validationError({ location: ["Invalid location"] })

    const campaign = await Campaign.findByPk(req.params.id, {
      include: [{ model: Beach, as: "beaches", attributes: ["id", "latitude", "longitude"], through: { attributes: [] } }]
    })
    if (!campaign) throw notFoundError("Campaign", req.params.id)
    const registration = await Registration.findOne({ where: { campaignId: campaign.id, userId: req.user.sub } })
    if (!registration || registration.status !== 1) throw refuse("not_enrolled", "Precisas de uma inscrição confirmada nesta limpeza.")
    if (registration.attendance === true) return res.json({ attendance: true })
    // Se quem organiza marcou a falta, só essa pessoa a pode mudar.
    if (registration.attendance === false) throw refuse("marked_absent", "Fala com quem organiza para confirmar a tua presença.")
    if (![0, 1, 2, 3].includes(campaign.status) || !isWithinCheckInHours(campaign)) {
      throw refuse("outside_hours", "Só podes confirmar a presença à hora da limpeza.")
    }
    if (accuracy > MAX_ACCURACY_METERS) throw refuse("low_accuracy", "O sinal de localização está fraco. Tenta outra vez ou mostra o QR.")
    const nearest = Math.min(...campaign.beaches.map((beach) => distanceInMeters({ latitude, longitude }, beach)))
    if (!(nearest <= CHECK_IN_RADIUS_METERS)) throw refuse("too_far", "Ainda não estás na praia. Aproxima-te ou mostra o QR.")

    await registration.update({ attendance: true })
    res.json({ attendance: true })
  } catch (error) {
    passControllerError(error, next, "Error checking in")
  }
}
