import express from "express"
import { confirmPasswordReset, createPasswordReset } from "../controllers/password-resets.controller.js"
import { createRateLimiter } from "../utils/rate-limit.js"

const router = express.Router()
const limiter = () => createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 })

router.post("/", limiter(), createPasswordReset)
router.patch("/", limiter(), confirmPasswordReset)

export default router
