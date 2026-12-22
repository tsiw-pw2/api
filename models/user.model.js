// Tabela utilizador (sem eliminação lógica). Papéis via is_admin/is_organizer; token_version invalida JWT.
import { DataTypes, Model } from "sequelize"
import { sequelize } from "./sequelize.js"

export class User extends Model {}

User.init(
  {
    id: {
      type: DataTypes.CHAR(36),
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    name: {
      type: DataTypes.STRING(150),
      allowNull: false,
      field: "nome"
    },
    email: {
      type: DataTypes.STRING(255),
      allowNull: false,
      unique: "uk_utilizador_email",
      validate: { isEmail: true, len: [3, 255] }
    },
    avatarUrl: {
      type: DataTypes.STRING(2048),
      allowNull: true,
      field: "avatar_url"
    },
    passwordHash: {
      type: DataTypes.STRING(255),
      allowNull: false,
      field: "palavra_passe"
    },
    birthDate: {
      type: DataTypes.DATEONLY,
      allowNull: true,
      field: "data_nascimento"
    },
    phone: {
      type: DataTypes.STRING(32),
      allowNull: true,
      field: "telefone"
    },
    // Dados públicos do grupo ou entidade de quem organiza.
    entityName: {
      type: DataTypes.STRING(150),
      allowNull: true,
      field: "entidade_nome"
    },
    entityMunicipality: {
      type: DataTypes.STRING(128),
      allowNull: true,
      field: "entidade_concelho"
    },
    entityEmail: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: "entidade_email"
    },
    isAdmin: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "is_admin"
    },
    isOrganizer: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "is_organizer"
    },
    isBlocked: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: "is_blocked"
    },
    blockedReason: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "blocked_reason"
    },
    blockedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "blocked_at"
    },
    tokenVersion: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 0,
      field: "token_version"
    },
    receiveEmailNotifications: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
      field: "receber_emails"
    },
    deletedAt: {
      // Conta eliminada pela própria pessoa: os dados pessoais são apagados e a linha fica para o histórico
      type: DataTypes.DATE,
      allowNull: true,
      field: "eliminada_em"
    },
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: "created_at"
    },
    updatedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "updated_at"
    }
  },
  {
    sequelize,
    modelName: "user",
    tableName: "utilizador",
    timestamps: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    underscored: true
  }
)

export default User
