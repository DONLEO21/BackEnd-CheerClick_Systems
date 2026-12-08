import { Schema, model } from "mongoose";
import { pluginCodigo } from "../helpers/consecutivo.helpers.js";

const justificacionSchema = new Schema(
  {
    estado: {
      type: String,
      enum: {
        values: ["Pendiente", "Aprobada", "Rechazada"],
        message: "El estado debe ser: Pendiente, Aprobada o Rechazada",
      },
      default: "Pendiente",
    },
    fecha: {
      type: Date,
      default: Date.now,
      required: [true, "La fecha es obligatoria"],
    },
    motivo: {
      type: String,
      required: [true, "El motivo es obligatorio"],
      trim: true,
      minlength: [10, "El motivo debe tener al menos 10 caracteres"],
      maxlength: [250, "El motivo no puede superar los 250 caracteres"],
    },
    archivo: { 
      type: String, 
      trim: true, 
      default: null 
    },          // ruta pública del soporte
    archivoNombre: { 
      type: String, 
      trim: true, 
      default: null 
    },      // nombre original del soporte
    archivoTamano: { 
      type: String, 
      trim: true, 
      default: null 
    },    // tamaño legible del soporte
    observaciones: {
      type: String,
      trim: true,
      maxlength: [250, "Las observaciones no pueden superar los 250 caracteres"],
      default: null,
    },
    fechaRevision: { 
      type: Date, 
      default: null 
    },
    // Una justificación por asistencia
    asistencia: {
      type: Schema.Types.ObjectId,
      ref: "asistencia",
      required: [true, "La asistencia es obligatoria"],
      unique: true,
    },
    // solo se llenan cuando el atleta avisa antes de la sesion (todavia no hay asistencia)
    usuario: {
      type: Schema.Types.ObjectId,
      ref: "usuario",
    },
    nivel: {
      type: Schema.Types.ObjectId,
      ref: "Nivel",
    },
    fechaAusencia: {
      type: String,
      match: [/^\d{4}-\d{2}-\d{2}$/, "La fecha debe tener formato AAAA-MM-DD"],
    },
    // Quien revisa la justificación (entrenador/administrador). Requiere el modelo 'usuario'
    revisor: {
      type: Schema.Types.ObjectId,
      ref: "usuario",
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// un solo aviso por atleta y dia
justificacionSchema.index(
  { usuario: 1, fechaAusencia: 1 },
  { unique: true, partialFilterExpression: { fechaAusencia: { $type: "string" } } },
);

// Código visible consecutivo JU001, JU002… (el _id interno se conserva para las relaciones)
justificacionSchema.plugin(pluginCodigo, 'JU');

const JustificacionModel = model("justificacion", justificacionSchema);

export default JustificacionModel;
