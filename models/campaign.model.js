// Tabela campanha (eliminação lógica). Organizador (Utilizador); relação N:M com Praia via campanha_praia.
import { DataTypes, Model } from "sequelize"
import { sequelize } from "./sequelize.js"
import { Beach } from "./beach.model.js"
import { CampaignBeach } from "./campaign_beach.model.js"
import { User } from "./user.model.js"

export class Campaign extends Model {}

Campaign.init(
  {
    id: {
      type: DataTypes.CHAR(36),
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    title: {
      type: DataTypes.STRING(255),
      allowNull: false,
      field: "titulo"
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "descricao"
    },
    meetingLocation: {
      type: DataTypes.STRING(255),
      allowNull: false,
      field: "local_encontro"
    },
    meetingTime: {
      type: DataTypes.TIME,
      allowNull: true,
      field: "hora_encontro"
    },
    endTime: {
      type: DataTypes.TIME,
      allowNull: true,
      field: "hora_fim"
    },
    whatToBring: {
      // Lista separada por vírgulas, na ordem em que o organizador a escolheu
      type: DataTypes.STRING(255),
      allowNull: true,
      field: "o_que_levar"
    },
    startDate: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      field: "data_inicio"
    },
    endDate: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      field: "data_fim"
    },
    status: {
      // Usar estes valores de estado: 0=planeada, 1=aberta inscrições, 2=encerrada, 3=em progresso, 4=concluída, 5=cancelada
      type: DataTypes.SMALLINT.UNSIGNED,
      allowNull: false,
      defaultValue: 0,
      field: "estado"
    },
    vacancies: {
      // Número máximo de inscritos; NULL = sem limite
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
      field: "vagas"
    },
    organizerId: {
      type: DataTypes.CHAR(36),
      allowNull: false,
      field: "organizador_id"
    },
    districtCode: {
      type: DataTypes.STRING(40),
      allowNull: false,
      field: "distrito_codigo"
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
    },
    deletedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      field: "deleted_at"
    }
  },
  {
    sequelize,
    modelName: "campaign",
    tableName: "campanha",
    timestamps: true,
    paranoid: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
    deletedAt: "deleted_at",
    underscored: true
  }
)

Campaign.belongsTo(User, {
  foreignKey: "organizerId",
  as: "organizer"
})
User.hasMany(Campaign, {
  foreignKey: "organizerId",
  as: "organizedCampaigns"
})

CampaignBeach.belongsTo(Campaign, {
  foreignKey: "campaignId",
  as: "campaign"
})
CampaignBeach.belongsTo(Beach, {
  foreignKey: "beachId",
  as: "beach"
})
Campaign.hasMany(CampaignBeach, {
  foreignKey: "campaignId",
  as: "campaignBeaches"
})
Beach.hasMany(CampaignBeach, {
  foreignKey: "beachId",
  as: "campaignBeaches"
})
Campaign.belongsToMany(Beach, {
  through: CampaignBeach,
  foreignKey: "campaignId",
  otherKey: "beachId",
  as: "beaches"
})
Beach.belongsToMany(Campaign, {
  through: CampaignBeach,
  foreignKey: "beachId",
  otherKey: "campaignId",
  as: "campaigns"
})

export default Campaign
