// Tabela recuperacao_palavra_passe. Um código por conta: pedir outro substitui o anterior.
import { DataTypes, Model } from "sequelize"
import { sequelize } from "./sequelize.js"
import { User } from "./user.model.js"

export class PasswordReset extends Model {}

PasswordReset.init(
  {
    userId: { type: DataTypes.CHAR(36), primaryKey: true, allowNull: false, field: "utilizador_id" },
    // Só o HMAC do código é guardado; o código segue por email.
    codeHash: { type: DataTypes.CHAR(64), allowNull: false, field: "codigo_hash" },
    attempts: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 0, field: "tentativas" },
    expiresAt: { type: DataTypes.DATE, allowNull: false, field: "expira_em" },
    createdAt: { type: DataTypes.DATE, allowNull: false, field: "created_at" }
  },
  { sequelize, modelName: "passwordReset", tableName: "recuperacao_palavra_passe", timestamps: false }
)

PasswordReset.belongsTo(User, { foreignKey: "userId", as: "user", onDelete: "CASCADE" })

export default PasswordReset
