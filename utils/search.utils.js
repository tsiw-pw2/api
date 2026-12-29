// Pesquisa de texto sem distinguir maiúsculas nem acentos ("leca" encontra "Leça"), em MySQL e em Postgres.
import { Op } from "sequelize"
import { isPostgres, sequelize } from "../models/sequelize.js"

const ACCENTED = "áàâãäéèêëíìîïóòôõöúùûüçñ"
const PLAIN = "aaaaaeeeeiiiiooooouuuucn"

const escapeLikePattern = (raw) => raw.replace(/[\\%_]/g, "\\$&")
const plain = (text) => [...text.toLowerCase()].map((c) => PLAIN[ACCENTED.indexOf(c)] ?? c).join("")

function plainColumn(model, field) {
  const column = sequelize.col(`${model.name}.${model.rawAttributes[field].field}`)
  return sequelize.fn("translate", sequelize.fn("lower", column), ACCENTED, PLAIN)
}

// `model.field` é igual a `text`: "Vidro" e "vidro" são o mesmo nome.
export function sameText(model, field, text) {
  return isPostgres ? sequelize.where(plainColumn(model, field), plain(text)) : { [field]: text }
}

// `model.field` contém `text`. No MySQL, a collation da base já ignora maiúsculas e acentos.
export function contains(model, field, text) {
  if (!isPostgres) return { [field]: { [Op.like]: `%${escapeLikePattern(text)}%` } }
  return sequelize.where(plainColumn(model, field), { [Op.like]: `%${escapeLikePattern(plain(text))}%` })
}
