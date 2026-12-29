// Tabela pedido_organizador. Um voluntário pede para organizar limpezas; um administrador decide.
import { DataTypes, Model } from "sequelize"
import { sequelize } from "./sequelize.js"
import { User } from "./user.model.js"

// estado: 0=pendente, 1=aprovado, 2=recusado
export class OrganizerRequest extends Model {}

OrganizerRequest.init(
  {
    id: { type: DataTypes.CHAR(36), primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    userId: { type: DataTypes.CHAR(36), allowNull: false, field: "utilizador_id" },
    groupName: { type: DataTypes.STRING(150), allowNull: false, field: "grupo" },
    municipality: { type: DataTypes.STRING(128), allowNull: false, field: "concelho" },
    reason: { type: DataTypes.STRING(1000), allowNull: false, field: "motivo" },
    status: { type: DataTypes.SMALLINT.UNSIGNED, allowNull: false, defaultValue: 0, field: "estado" },
    decidedByUserId: { type: DataTypes.CHAR(36), allowNull: true, field: "decidido_por_id" },
    decidedAt: { type: DataTypes.DATE, allowNull: true, field: "decidido_em" },
    createdAt: { type: DataTypes.DATE, allowNull: false, field: "created_at" }
  },
  {
    sequelize,
    modelName: "organizerRequest",
    tableName: "pedido_organizador",
    timestamps: false,
    indexes: [{ name: "ix_pedido_organizador_estado", fields: ["estado", "created_at"] }]
  }
)

OrganizerRequest.belongsTo(User, { foreignKey: "userId", as: "user" })
User.hasMany(OrganizerRequest, { foreignKey: "userId", as: "organizerRequests" })

export default OrganizerRequest
