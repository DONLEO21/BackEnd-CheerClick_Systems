import mongoose from "mongoose";
import JustificacionModel from "../models/justificacion.model.js";
import AsistenciaModel from "../models/asistencia.model.js";
import { validarAccesoNivel } from "../helpers/acceso.helpers.js";
import { errorHttp } from "../helpers/errores.helpers.js";
import NivelModel from "../models/nivel.model.js";
import { notificar, notificarAdministradores } from "./notificaciones.services.js";
import { rutaFisicaDeSoporte } from "../helpers/archivo.helpers.js";
import { esFechaISO, hoyISO } from "../helpers/fecha.helpers.js";
import { esDiaDeSesion } from "../helpers/sesiones.helpers.js";
import { auditarCambio } from "./asistencia.services.js";

// hasta cuantos dias antes se puede avisar
const DIAS_ANTICIPACION = 60;

const rutaAsistencia = () => ({
    path: 'asistencia',
    select: 'usuario nivel horario fecha tipoNovedad',
    populate: [
        { path: 'usuario', select: 'nombre apellido' },
        { path: 'nivel', select: 'nombre imagenEntre estado' },
        { path: 'horario', select: 'franjaInicio franjaFin lugar' },
    ],
});

// fechaAusencia = día de la falta 
const formatear = (j) => ({
    ...j,
    anticipada: !!j.fechaAusencia,
    fechaAusencia: j.asistencia?.fecha ?? j.fechaAusencia ?? null,
    atleta: j.asistencia?.usuario ?? j.usuario ?? null,
    nivel: j.asistencia?.nivel ?? j.nivel ?? null,
    horaInicio: j.asistencia?.horario?.franjaInicio ?? null,
    horaFin: j.asistencia?.horario?.franjaFin ?? null,
});

const buscarFormateada = async (id) => {
    const j = await JustificacionModel.findById(id)
        .populate(rutaAsistencia())
        .populate('usuario nivel', 'nombre apellido')
        .populate('revisor', 'nombre apellido')
        .lean();
    return j ? formatear(j) : null;
};

const dbGetJustificacion = async (query = {}, restriccion = {}) => {
    const filtro = {};
    if (query.estado) filtro.estado = query.estado;

    const filtroAsistencia = { ...restriccion };
    if (query.nivel && !filtroAsistencia.nivel) filtroAsistencia.nivel = query.nivel;
    if (query.usuario && !filtroAsistencia.usuario) filtroAsistencia.usuario = query.usuario;
    if (Object.keys(filtroAsistencia).length > 0) {
        filtro.$or = [
            { asistencia: { $in: await AsistenciaModel.distinct('_id', filtroAsistencia) } },
            { ...filtroAsistencia, fechaAusencia: { $type: 'string' } },
        ];
    }

    const lista = await JustificacionModel.find(filtro)
        .populate(rutaAsistencia())
        .populate('usuario nivel', 'nombre apellido')
        .populate('revisor', 'nombre apellido')
        .sort({ createdAt: -1 })
        .lean();
    return lista.map(formatear);
};

// Avisa a los administradores y al entrenador del nivel (campanita)
const avisarNueva = async (usuarioSesion, nivelId, accion) => {
    const nivel = await NivelModel.findById(nivelId).select('nombre usuario').lean();
    const quien = `${usuarioSesion.nombre ?? ''} ${usuarioSesion.apellido ?? ''}`.trim() || 'Un atleta';
    const mensaje = `${quien} ${accion}${nivel ? ` (${nivel.nombre})` : ''}.`;
    await notificarAdministradores('justificacion', mensaje, { titulo: 'Nueva justificación', enlace: '/admin/asistencia' });
    if (nivel?.usuario) await notificar(nivel.usuario, 'justificacion', mensaje, { titulo: 'Nueva justificación', enlace: '/entrenador/asistencia' });
};

// el atleta avisa que no va a ir a una sesion de su horario
const crearAnticipada = async (usuarioSesion, fecha, datos) => {
    if (!esFechaISO(fecha)) throw errorHttp(400, 'La fecha debe tener formato AAAA-MM-DD');
    const hoy = hoyISO();
    if (fecha < hoy) throw errorHttp(400, 'No hay una inasistencia registrada para esa fecha');
    if (Date.parse(fecha) - Date.parse(hoy) > DIAS_ANTICIPACION * 86400000) {
        throw errorHttp(400, `Solo puedes avisar con máximo ${DIAS_ANTICIPACION} días de anticipación`);
    }
    if (!usuarioSesion.nivel) throw errorHttp(400, 'No tienes un nivel asignado');
    if (!(await esDiaDeSesion(usuarioSesion.nivel, fecha))) throw errorHttp(400, 'Ese día no tienes entrenamiento programado');
    if (await AsistenciaModel.exists({ usuario: usuarioSesion._id, fecha })) {
        throw errorHttp(409, 'La asistencia de ese día ya fue registrada. Actualiza la página');
    }
    if (await JustificacionModel.exists({ usuario: usuarioSesion._id, fechaAusencia: fecha })) {
        throw errorHttp(409, 'Ya existe una justificación para ese día');
    }

    const creada = await JustificacionModel.create({
        ...datos,
        // id provisional, se cambia por el real cuando se toma la lista
        asistencia: new mongoose.Types.ObjectId(),
        usuario: usuarioSesion._id,
        nivel: usuarioSesion.nivel,
        fechaAusencia: fecha,
    });
    await avisarNueva(usuarioSesion, usuarioSesion.nivel, `avisó que no asistirá el ${fecha}`);
    return await buscarFormateada(creada._id);
};

// Con `asistencia` justifica una falta; con `fecha` avisa antes de la sesion
const dbCreateJustificacion = async (usuarioSesion, { asistencia: asistenciaId, fecha, motivo } = {}, archivo = null) => {
    if (!asistenciaId && !fecha) throw errorHttp(400, 'La asistencia o la fecha es obligatoria');
    if ((motivo?.trim() ?? '').length < 10) throw errorHttp(400, 'El motivo debe tener al menos 10 caracteres');
    if (motivo.trim().length > 250) throw errorHttp(400, 'El motivo no puede superar los 250 caracteres');

    const datos = {
        motivo: motivo.trim(),
        ...(archivo && {
            archivo: archivo.ruta,
            archivoNombre: archivo.nombre,
            archivoTamano: archivo.tamano,
        }),
    };
    if (!asistenciaId) return await crearAnticipada(usuarioSesion, fecha, datos);

    const asistencia = await AsistenciaModel.findById(asistenciaId);
    if (!asistencia) throw errorHttp(404, 'La asistencia no existe');
    if (String(asistencia.usuario) !== String(usuarioSesion._id)) {
        throw errorHttp(403, 'Solo puedes justificar tus propias inasistencias');
    }
    if (asistencia.tipoNovedad !== 'Inasistencia') {
        throw errorHttp(400, 'Solo se pueden justificar inasistencias');
    }
    if (await JustificacionModel.exists({
        $or: [{ asistencia: asistencia._id }, { usuario: asistencia.usuario, fechaAusencia: asistencia.fecha }],
    })) {
        throw errorHttp(409, 'Ya existe una justificación para esta falta');
    }

    const creada = await JustificacionModel.create({ ...datos, asistencia: asistencia._id });
    await avisarNueva(usuarioSesion, asistencia.nivel, `envió una justificación para la falta del ${asistencia.fecha}`);

    return await buscarFormateada(creada._id);
};

// Soporte adjunto (archivo privado): lo ve el atleta dueño, el administrador y el entrenador del nivel
const dbGetArchivoJustificacion = async (usuarioSesion, id) => {
    const justificacion = await JustificacionModel.findById(id).populate('asistencia', 'usuario nivel').lean();
    if (!justificacion) throw errorHttp(404, 'No se encontró la justificación');
    if (!justificacion.archivo) throw errorHttp(404, 'Esta justificación no tiene archivo adjunto');

    const nivel = justificacion.asistencia?.nivel ?? justificacion.nivel;
    if (usuarioSesion.rol === 'Atleta') {
        if (String(justificacion.asistencia?.usuario ?? justificacion.usuario) !== String(usuarioSesion._id)) throw errorHttp(403, 'No tienes acceso a este archivo');
    } else if (nivel) {
        await validarAccesoNivel(usuarioSesion, nivel);
    }
    const rutaFisica = rutaFisicaDeSoporte(justificacion.archivo);
    if (!rutaFisica) throw errorHttp(404, 'El archivo ya no está disponible en el servidor');
    return { rutaFisica, nombre: justificacion.archivoNombre || 'soporte' };
};

// Revisión: solo Administrador o el Entrenador del nivel
const dbUpdateJustificacion = async (usuarioSesion, id, { estado, observaciones } = {}) => {
    if (!['Aprobada', 'Rechazada'].includes(estado)) {
        throw errorHttp(400, 'El estado debe ser Aprobada o Rechazada');
    }
    const justificacion = await JustificacionModel.findById(id).populate('asistencia');
    if (!justificacion) return null;

    // si fue un aviso y ya se tomo la lista, se busca la asistencia de ese dia
    const asistencia = justificacion.asistencia ?? (justificacion.fechaAusencia
        ? await AsistenciaModel.findOne({ usuario: justificacion.usuario, fecha: justificacion.fechaAusencia })
        : null);
    if (!asistencia && !justificacion.fechaAusencia) throw errorHttp(409, 'La asistencia de esta justificación ya no existe');

    await validarAccesoNivel(usuarioSesion, asistencia?.nivel ?? justificacion.nivel);
    if (estado === 'Aprobada' && ['Presente', 'Tarde'].includes(asistencia?.tipoNovedad)) {
        throw errorHttp(409, 'El atleta asistió ese día, la justificación solo se puede rechazar');
    }

    // Solo cambia si sigue Pendiente 
    const actualizada = await JustificacionModel.findOneAndUpdate(
        { _id: id, estado: 'Pendiente' },
        {
            estado,
            observaciones: observaciones?.trim() || null,
            revisor: usuarioSesion._id,
            fechaRevision: new Date(),
        },
        { new: true, runValidators: true }
    );
    if (!actualizada) throw errorHttp(409, 'Esta justificación ya fue revisada');

    if (estado === 'Aprobada' && asistencia && asistencia.tipoNovedad !== 'Justificado') {
        const anterior = asistencia.tipoNovedad;
        asistencia.tipoNovedad = 'Justificado';
        asistencia.modificadoPor = usuarioSesion._id;
        await asistencia.save({ validateModifiedOnly: true });
        await auditarCambio(usuarioSesion, asistencia, anterior);
    }

    // Avisa al atleta del resultado (campanita)
    const resultado = estado === 'Aprobada' ? 'aprobada' : 'rechazada';
    const detalle = observaciones?.trim() ? `: ${observaciones.trim()}` : '.';
    await notificar(asistencia?.usuario ?? justificacion.usuario, 'justificacion',
        `Tu justificación del ${asistencia?.fecha ?? justificacion.fechaAusencia} fue ${resultado}${detalle}`,
        { titulo: `Justificación ${resultado}`, enlace: '/atleta/rendimiento' });

    return await buscarFormateada(id);
};

const dbDeleteJustificacion = async (id) => {
    const justificacion = await JustificacionModel.findById(id);
    if (!justificacion) return null;

    // Si estaba aprobada, la asistencia vuelve a ser inasistencia
    if (justificacion.estado === 'Aprobada') {
        await AsistenciaModel.updateOne({ _id: justificacion.asistencia }, { tipoNovedad: 'Inasistencia' });
    }
    await justificacion.deleteOne();
    return justificacion;
};

export {
    dbGetArchivoJustificacion,
    dbCreateJustificacion,
    dbGetJustificacion,
    dbDeleteJustificacion,
    dbUpdateJustificacion
}