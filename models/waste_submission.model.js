// Tabela envio_recolha: ids dos envios já somados. Um reenvio da app (resposta perdida, sem rede) não volta a somar.
import { DataTypes, Model } from "sequelize"
import { sequelize } from "./sequelize.js"

export class WasteSubmission extends Model {}

WasteSubmission.init(
  {
    // Gerado na app quando a recolha é guardada no telemóvel.
    id: {
      type: DataTypes.CHAR(36),
      primaryKey: true,
      allowNull: false
    },
    userId: {
      type: DataTypes.CHAR(36),
      allowNull: false,
      field: "utilizador_id"
    },
    collectionId: {
      type: DataTypes.CHAR(36),
      allowNull: false,
      field: "recolha_id"
    },
    createdAt: {
      type: DataTypes.DATE,
      allowNull: false,
      field: "created_at"
    }
  },
  {
    sequelize,
    modelName: "wasteSubmission",
    tableName: "envio_recolha",
    timestamps: false,
    underscored: true
  }
)

export default WasteSubmission
