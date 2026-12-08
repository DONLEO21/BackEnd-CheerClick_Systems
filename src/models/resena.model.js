import { Schema, model } from "mongoose";
import { pluginCodigo } from "../helpers/consecutivo.helpers.js";

const resenaSchema = new Schema(
  {
    estrella: {
      type: Number,
      required: [true, "La calificación es obligatoria"],
      min: [1, "La calificación mínima es 1"],
      max: [5, "La calificación máxima es 5"],
    },
    comentario: {
      type: String,
      trim: true,
      maxlength: [300, "El comentario no puede superar los 300 caracteres"],
      default: null,
    },
    solicitud: {
      type: Schema.Types.ObjectId,
      ref: "solicitud",
      required: [true, "La solicitud es obligatoria"],
    },
    // producto que se califica (las reseñas antiguas no lo tienen, eran de todo el pedido)
    implemento: {
      type: Schema.Types.ObjectId,
      ref: "implemento",
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// una reseña por producto de cada pedido
resenaSchema.index({ solicitud: 1, implemento: 1 }, { unique: true });

// Código visible consecutivo RS001, RS002… (el _id interno se conserva para las relaciones)
resenaSchema.plugin(pluginCodigo, 'RS');

const ResenaModel = model("resena", resenaSchema);

export default ResenaModel;