import express from "express"
import { createOrganizerRequest, decideOrganizerRequest, getMyOrganizerRequest, getOrganizerRequests } from "../controllers/organizer-requests.controller.js"
import { verifyToken, requireRole } from "../middlewares/auth.middlewares.js"

const router = express.Router()

router.use(verifyToken)
router.post("/", createOrganizerRequest)
router.get("/me", getMyOrganizerRequest)
router.get("/", requireRole("admin"), getOrganizerRequests)
router.patch("/:id", requireRole("admin"), decideOrganizerRequest)

export default router
