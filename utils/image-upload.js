// Receber imagens por multipart: em memória, até 2 MB, e só JPEG, PNG ou WebP.
import multer from "multer"
import { validationError } from "./error.utils.js"

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    const ok = ["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)
    cb(ok ? null : validationError(["Invalid avatar file type"]), ok)
  }
})

// Confirma a assinatura do ficheiro, porque o tipo enviado pelo cliente pode não ser verdade.
export function hasImageSignature(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
  const png = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const webp = buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP"
  return jpeg || png || webp
}
