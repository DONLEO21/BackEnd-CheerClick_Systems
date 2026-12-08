import { Schema, model } from "mongoose";

// Parte 1: Definir la estructura de datos de mi Documento
const usuarioSchema = new Schema({

    nombre: {
        type: String,
        required: [true, 'El nombre es obligatorio'],
        trim: true
    },
    apellido: {
        type: String,
        required: [true, 'El apellido es obligatorio'],
        trim: true
    },
    nivel: {
        type: Schema.Types.ObjectId,
        ref: 'Nivel',
        required: [
            function () { return ['Atleta', 'Entrenador'].includes(this.rol); },
            'El nivel es obligatorio'
        ],
        default: null
    },
    planAsociado: {
        type: Schema.Types.ObjectId,
        ref: 'planAsociado',
        required: [
            function () { return this.rol === 'Atleta'; },
            'El plan es obligatorio'
        ],
        default: null
    },
    email: {
        type: String,
        required: [true, 'El correo es obligatorio'],
        trim: true,
        lowercase: true,
        unique: true
    },
    contrasena: {
        type: String,
        required: [true, 'La contraseña es obligatorio'],
        trim: true
    },
    rol: {
        type: String,
        enum: ['Administrador', 'Atleta', 'Entrenador'],
        default: 'Atleta'
    },
    // Roles ADICIONALES al principal (p. ej. un administrador que también entrena). Los asigna solo el administrador.
    rolesAdicionales: {
        type: [String],
        enum: ['Entrenador'],
        default: []
    },
    // Contraseña temporal: true cuando el administrador creó la cuenta con una contraseña asignada. Mientras sea true el usuario
    // solo puede cambiar la contraseña (ver authenticate.middlewares.js). Las cuentas existentes quedan en false.
    debeCambiarClave: {
        type: Boolean,
        default: false
    },
    // Cuándo se cambió la contraseña por última vez: los tokens emitidos ANTES de esa fecha dejan de valer.
    claveCambiadaEn: {
        type: Date,
        default: null
    },
    createdBy : {
        type : Schema.Types.ObjectId,
        ref : 'usuario',
        required: false
    },
    status : {
        type: Boolean,
        default: true,
        required: true
    },
    codigo: {
        type: String,
        unique: true,
        sparse: true          // Registros pendientes no tienen código
    },
    estadoSolicitud: {
        type: String,
        enum: ['Pendiente', 'Aprobada', 'Rechazada'],
        default: 'Aprobada'   // Los usuarios que ya existen quedan aprobados
    },
    // Contraseña creada por admin,
    // así que el usuario debe cambiarla antes de usar el sistema
    debeCambiarContrasena: {
        type: Boolean,
        default: false
    },
    // Cuenta nueva (aprobada o creada por el admin), solo puede usar su perfil
    // hasta completar todos los datos
    debeCompletarPerfil: {
        type: Boolean,
        default: false
    },
    // Preferencias de comunicación
    preferencias: {
        notificaciones: { type: Boolean, default: true },
        correos:        { type: Boolean, default: true }
    },
    // Recuperación de contraseña.
    resetCodeHash: {
        type: String,
        select: false
    },
    resetCodeExpires: {
        type: Date,
        select: false
    },
    resetAttempts: {
        type: Number,
        default: 0,
        select: false
    }
},
//Opciones del esquema
{
    timestamps: true,
    // Incluye los campos virtuales (iniciales) al responder
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
    id: false
});

// Iniciales para el cuando no hay foto de perfil (primera letra del nombre  y del apellido )
usuarioSchema.virtual('iniciales').get(function () {
    const n = this.nombre?.trim()[0] ?? '';
    const a = this.apellido?.trim()[0] ?? '';
    return (n + a).toUpperCase();
});

// Parte 2: Definir el modelo. Dicho modelo esta atado al nombre de documento
const usuarioModel = model(
    'usuario',    //nombre de la coleccion (pluraliza automaticamente)
    usuarioSchema);     //nombre del esquema que define la estructura de los datos

export default usuarioModel;