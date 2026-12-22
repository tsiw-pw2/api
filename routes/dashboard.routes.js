import express from "express"
import { getAttention, getDashboard } from "../controllers/dashboard.controller.js"
import { requireRole, verifyToken } from "../middlewares/auth.middlewares.js"

const router = express.Router()

// Montagem: verifyToken em todas as rotas; capability dashboard validada no controlador.
// GET /overview (canónico) e GET / (alias) devolvem o mesmo recurso.

router.use(verifyToken)
router.get("/overview", getDashboard)
router.get("/attention", requireRole("admin"), getAttention)
router.get("/", getDashboard)

export default router
