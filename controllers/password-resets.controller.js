// Recuperar a palavra-passe com um código de 6 dígitos enviado por email.
import crypto from "crypto"
import bcrypt from "bcryptjs"
import { sequelize, PasswordReset, User } from "../models/db.config.js"
import { notifyPasswordChanged, sendPasswordResetCode } from "../services/email/transactional.js"
import { bumpUserTokenVersion, hashRefreshToken } from "../utils/auth.js"
import { BCRYPT_ROUNDS } from "../utils/domain.utils.js"
import { createError, passControllerError, validationError } from "../utils/error.utils.js"

const CODE_TTL_MS = 60 * 60 * 1000
const RESEND_AFTER_MS = 60 * 1000
const MAX_ATTEMPTS = 5

const hashCode = (userId, code) => hashRefreshToken(`password-reset:${userId}:${code}`)
const text = (value) => (typeof value === "string" ? value : "")

function findUser(email, transaction) {
  return User.findOne({
    where: sequelize.and(sequelize.where(sequelize.fn("LOWER", sequelize.col("email")), email), { isBlocked: false, deletedAt: null }),
    transaction
  })
}

/** POST /password-resets — responde sempre o mesmo, para não revelar que emails têm conta. */
export const createPasswordReset = async (req, res, next) => {
  try {
    const email = text(req.body?.email).trim().toLowerCase()
    if (!/^\S+@\S+\.\S+$/.test(email)) throw validationError({ email: ["Invalid email"] })
    const user = await findUser(email)
    if (user) {
      const previous = await PasswordReset.findByPk(user.id)
      // Pedidos seguidos não enchem a caixa de correio de ninguém.
      if (!previous || Date.now() - previous.createdAt.getTime() >= RESEND_AFTER_MS) {
        const code = String(crypto.randomInt(1_000_000)).padStart(6, "0")
        const now = new Date()
        await PasswordReset.upsert({
          userId: user.id, codeHash: hashCode(user.id, code), attempts: 0, expiresAt: new Date(now.getTime() + CODE_TTL_MS), createdAt: now
        })
        sendPasswordResetCode({ to: user.email, userName: user.name, code })
      }
    }
    res.status(202).json({ message: "Se existir uma conta com este email, enviámos um código." })
  } catch (error) {
    passControllerError(error, next, "Error requesting password reset")
  }
}

/** PATCH /password-resets — troca o código por uma palavra-passe nova e termina as outras sessões. */
export const confirmPasswordReset = async (req, res, next) => {
  try {
    const email = text(req.body?.email).trim().toLowerCase()
    const code = text(req.body?.code).trim()
    const newPassword = text(req.body?.newPassword)
    if (newPassword.length < 8) throw validationError({ newPassword: ["Invalid password"] })

    // A tentativa falhada tem de ficar gravada, por isso o erro só é lançado depois da transação.
    const user = await sequelize.transaction(async (transaction) => {
      const found = await findUser(email, transaction)
      const reset = found && (await PasswordReset.findByPk(found.id, { transaction, lock: transaction.LOCK.UPDATE }))
      if (!reset || reset.attempts >= MAX_ATTEMPTS || reset.expiresAt.getTime() <= Date.now()) return null
      if (!crypto.timingSafeEqual(Buffer.from(reset.codeHash), Buffer.from(hashCode(found.id, code)))) {
        await reset.increment("attempts", { transaction })
        return null
      }
      await found.update({ passwordHash: await bcrypt.hash(newPassword, BCRYPT_ROUNDS) }, { transaction })
      await reset.destroy({ transaction })
      return found
    })
    if (!user) {
      throw createError({ status: 400, description: "O código não está certo ou já expirou.", errors: { code: ["invalid_code"] } })
    }
    await bumpUserTokenVersion(user)
    notifyPasswordChanged({ userId: user.id, userName: user.name })
    res.status(204).end()
  } catch (error) {
    passControllerError(error, next, "Error resetting password")
  }
}
