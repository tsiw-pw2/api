// Tabela fotografia_campanha. Fotografias do que foi recolhido; os ficheiros ficam em uploads/campaigns.
import { DataTypes, Model } from "sequelize"
import { sequelize } from "./sequelize.js"
import { Campaign } from "./campaign.model.js"
import { User } from "./user.model.js"

export class CampaignPhoto extends Model {}

CampaignPhoto.init(
  {
    id: { type: DataTypes.CHAR(36), primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
    campaignId: { type: DataTypes.CHAR(36), allowNull: false, field: "campanha_id" },
    userId: { type: DataTypes.CHAR(36), allowNull: false, field: "utilizador_id" },
    url: { type: DataTypes.STRING(255), allowNull: false, field: "url" },
    createdAt: { type: DataTypes.DATE, allowNull: false, field: "created_at" }
  },
  {
    sequelize,
    modelName: "campaignPhoto",
    tableName: "fotografia_campanha",
    timestamps: false,
    indexes: [{ name: "ix_fotografia_campanha", fields: ["campanha_id", "created_at"] }]
  }
)

CampaignPhoto.belongsTo(Campaign, { foreignKey: "campaignId", as: "campaign", onDelete: "CASCADE" })
CampaignPhoto.belongsTo(User, { foreignKey: "userId", as: "author" })

export default CampaignPhoto
