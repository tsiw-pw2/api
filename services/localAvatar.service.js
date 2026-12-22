// Fotografias de perfil em disco, para quando o Cloudinary não está configurado.
import { mkdir, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const UPLOADS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "uploads")
const AVATARS_PATH = "/uploads/avatars/"
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }

export function isCloudinaryConfigured() {
  return ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"].every((key) => process.env[key]?.trim())
}

// Só aceitar caminhos que esta API gerou para este utilizador.
export function isLocalAvatarForUser(url, userId) {
  if (typeof url !== "string" || !url.startsWith(`${AVATARS_PATH}${userId}-`)) return false
  return /^\d+\.(jpg|png|webp)$/.test(url.slice(AVATARS_PATH.length + userId.length + 1))
}

// O nome muda em cada envio, para os telemóveis não mostrarem a fotografia antiga guardada.
export async function saveLocalAvatar(userId, { buffer, mimetype }) {
  const name = `${userId}-${Date.now()}.${EXTENSIONS[mimetype]}`
  await mkdir(path.join(UPLOADS_DIR, "avatars"), { recursive: true })
  await writeFile(path.join(UPLOADS_DIR, "avatars", name), buffer)
  return `${AVATARS_PATH}${name}`
}

export async function deleteLocalAvatar(url) {
  await unlink(path.join(UPLOADS_DIR, "avatars", path.basename(url))).catch((error) => {
    if (error.code !== "ENOENT") throw error
  })
}
