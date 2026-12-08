import mongoose from "mongoose";
import AsistenciaModel, { TIPOS_NOVEDAD } from "../models/asistencia.model.js";
import JustificacionModel from "../models/justificacion.model.js";
import HorarioModel from "../models/horario.model.js";
import PlantillaHorarioModel from "../models/plantilla_horario.model.js";
import RendimientoModel from "../models/rendimiento.models.js";
import usuarioModel from "../models/usuarios.model.js";
import { validarAccesoNivel } from "../helpers/acceso.helpers.js";
import { errorHttp } from "../helpers/errores.helpers.js";
import { esFechaISO, hoyISO } from "../helpers/fecha.helpers.js";
import { diaDeLaSemana } from "../helpers/sesiones.helpers.js";
import { registrarAuditoria } from "../helpers/auditoria.helpers.js";

// Atletas activos de un nivel. Se consulta directo al modelo de usuarios
// para no depender de funciones en usuarios.services.js
const dbGetAtletas = async (nivel) => {
    return await usuarioModel
        .find({ rol: 'Atleta', nivel, status: true, estadoSolicitud: 'Aprobada' })
        .select('nombre apellido codigo nivel')
        .sort({ apellido: 1, nombre: 1 })
        .lean();
};

// guarda en auditoria quien cambio el estado
const auditarCambio = (actor, asistencia, anterior) => registrarAuditoria({
    actor,
    accion: 'modificar-asistencia',
    entidad: 'asistencia',
    entidadId: asistencia._id,
    cambios: [{ campo: 'tipoNovedad', anterior, nuevo: asistencia.tipoNovedad }],
});

// Mantiene coherente la justificación con la novedad de la asistencia
const sincronizarJustificacion = async (asistencia, nuevoTipo, { motivo, revisorId } = {}) => {
    const existente = await JustificacionModel.findOne({
        $or: [{ asistencia: asistencia._id }, { usuario: asistencia.usuario, fechaAusencia: asistencia.fecha }],
    });

    // el atleta aviso antes: se une el aviso con la asistencia de ese dia
    if (existente && String(existente.asistencia) !== String(asistencia._id)) {
        existente.asistencia = asistencia._id;
        await existente.save();
    }

    if (nuevoTipo === 'Justificado') {
        if (!existente) {
            const texto = motivo?.trim();
            const motivoFinal = !texto
                ? 'Justificado por el entrenador'
                : texto.length >= 10 ? texto : `Justificado por el entrenador: ${texto}`;

            await JustificacionModel.create({
                asistencia: asistencia._id,
                motivo: motivoFinal.slice(0, 250),
                estado: 'Aprobada',
                revisor: revisorId,
                fechaRevision: new Date(),
            });
        } else if (existente.estado !== 'Aprobada') {
            existente.estado = 'Aprobada';
            existente.revisor = revisorId;
            existente.fechaRevision = new Date();
            await existente.save();
        }
        return;
    }

    // Si dejó de estar justificada, la justificación aprobada ya no aplica
    if (existente && existente.estado === 'Aprobada') {
        existente.estado = 'Rechazada';
        existente.observaciones = 'Se cambió el estado de la asistencia';
        existente.revisor = revisorId;
        existente.fechaRevision = new Date();
        await existente.save();
    }

    // si al final asistio, la solicitud pendiente se cierra
    if (existente && existente.estado === 'Pendiente' && ['Presente', 'Tarde'].includes(nuevoTipo)) {
        existente.estado = 'Rechazada';
        existente.observaciones = 'El atleta asistió a la sesión';
        existente.revisor = revisorId;
        existente.fechaRevision = new Date();
        await existente.save();
    }
};

const adjuntarJustificacion = async (asistencias) => {
    const justificaciones = await JustificacionModel
        .find({ asistencia: { $in: asistencias.map((a) => a._id) } })
        .select('asistencia estado motivo observaciones archivoNombre fechaRevision')
        .lean();
    const mapa = new Map(justificaciones.map((j) => [String(j.asistencia), j]));
    return asistencias.map((a) => ({ ...a, justificacion: mapa.get(String(a._id)) ?? null }));
};

//PENDIENTE POR CONECTAR CON EL MODELO DE HORARIO Y NIVEL
// Mientras esos modelos no estén registrados en mongoose, estas funciones no fallan:
// buscarHorario devuelve null y validarNivelActivo solo devuelve el id.
// Sesión (Horario) activa del nivel en ese día. Horario.fecha es Date, así que se busca en todo el día UTC
const buscarHorario = async (nivel, fecha) => {
    const HorarioModel = mongoose.models.horario ?? mongoose.models.Horario;
    if (!HorarioModel) return null;

    const inicio = new Date(`${fecha}T00:00:00.000Z`);
    const fin = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
    return await HorarioModel
        .findOne({ nivel, estado: 'Activa', fecha: { $gte: inicio, $lt: fin } })
        .sort({ franjaInicio: 1 })
        .lean();
};

// Por que no se puede tomar la lista ese dia (null si se puede)
const motivoSinSesion = async (nivel, fecha) => {
    const plantillas = await PlantillaHorarioModel.find({ nivel }).select('dia').lean();
    if (plantillas.length === 0) return 'Este nivel no tiene un horario de entrenamiento asignado';
    const dia = diaDeLaSemana(fecha);
    if (!plantillas.some((p) => p.dia === dia)) return `Este nivel no tiene entrenamiento el ${dia.toLowerCase()}`;

    // si se cancelo despues de tomar la lista, se deja corregir
    if (await AsistenciaModel.exists({ nivel, fecha })) return null;

    const inicio = new Date(`${fecha}T00:00:00.000Z`);
    const fin = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
    const sesiones = await HorarioModel.find({ nivel, fecha: { $gte: inicio, $lt: fin } }).select('estado').lean();
    if (sesiones.length > 0 && !sesiones.some((s) => s.estado === 'Activa')) {
        return `La sesión de ese día está ${sesiones[0].estado.toLowerCase()}`;
    }
    return null;
};

const validarSesion = async (nivel, fecha) => {
    const motivo = await motivoSinSesion(nivel, fecha);
    if (motivo) throw errorHttp(400, motivo);
};

const validarNivelActivo = async (nivelId) => {
    const NivelModel = mongoose.models.Nivel;
    if (!NivelModel) return { _id: nivelId };

    const nivel = await NivelModel.findById(nivelId).lean();
    if (!nivel) throw errorHttp(404, 'El nivel no existe');
    if (nivel.estado !== 'Activo') throw errorHttp(400, 'El nivel está inactivo');
    return nivel;
};

const dbGetAsistencia = async (query = {}, restriccion = {}) => {
    const filtro = {};
    if (query.usuario) filtro.usuario = query.usuario;
    if (query.nivel) filtro.nivel = query.nivel;
    if (query.fecha) filtro.fecha = query.fecha;
    if (query.desde || query.hasta) {
        filtro.fecha = {
            ...(query.desde && { $gte: query.desde }),
            ...(query.hasta && { $lte: query.hasta }),
        };
    }

    let consulta = AsistenciaModel.find({ ...filtro, ...restriccion })
        .populate('usuario', 'nombre apellido')
        .populate('registradoPor', 'nombre apellido')
        .populate('modificadoPor', 'nombre apellido');

    // Solo se hace populate de los modelos que ya existen
    if (mongoose.models.Nivel) consulta = consulta.populate('nivel', 'nombre imagenEntre estado');
    if (mongoose.models.Horario) consulta = consulta.populate('horario', 'enfoque lugar tipo franjaInicio franjaFin');

    const asistencias = await consulta.sort({ fecha: -1 }).lean();

    return await adjuntarJustificacion(asistencias);
};

// Atletas del nivel con la asistencia del día (pantalla "Tomar asistencia")
const dbGetPlanilla = async (usuarioSesion, nivel, fecha) => {
    if (!nivel || !esFechaISO(fecha)) throw errorHttp(400, 'Se requiere nivel y fecha (AAAA-MM-DD)');
    await validarAccesoNivel(usuarioSesion, nivel);
    const nivelDoc = await validarNivelActivo(nivel);

    const [atletas, registros, horario, bloqueo] = await Promise.all([
        dbGetAtletas(nivel),
        AsistenciaModel.find({ nivel, fecha }).lean(),
        buscarHorario(nivel, fecha),
        motivoSinSesion(nivel, fecha),
    ]);
    const avisos = await JustificacionModel
        .find({ usuario: { $in: atletas.map((a) => a._id) }, fechaAusencia: fecha })
        .select('usuario estado motivo')
        .lean();
    const avisoDe = new Map(avisos.map((j) => [String(j.usuario), j]));
    const porUsuario = new Map(registros.map((r) => [String(r.usuario), r]));

    return {
        nivel: nivelDoc,
        fecha,
        horario,   // null si ese día no hay sesión programada
        bloqueo,
        atletas: atletas.map((a) => ({ usuario: a, asistencia: porUsuario.get(String(a._id)) ?? null, aviso: avisoDe.get(String(a._id)) ?? null })),
    };
};

// Guarda el día completo de un nivel. Los atletas no enviados quedan como Inasistencia
// (o Justificado si ya tenian el aviso aprobado). En dias anteriores solo se guardan los enviados
const dbGuardarAsistenciaDia = async (usuarioSesion, { nivel, fecha, registros } = {}) => {
    if (!nivel) throw errorHttp(400, 'El nivel es obligatorio');
    if (!esFechaISO(fecha)) throw errorHttp(400, 'La fecha debe tener formato AAAA-MM-DD');
    if (fecha > hoyISO()) throw errorHttp(400, 'No se puede registrar asistencia de una fecha futura');
    if (!Array.isArray(registros) || registros.length === 0) throw errorHttp(400, 'Debe enviar al menos un registro');

    await validarAccesoNivel(usuarioSesion, nivel);
    await validarNivelActivo(nivel);
    await validarSesion(nivel, fecha);

    const atletas = await dbGetAtletas(nivel);
    const idsNivel = new Set(atletas.map((a) => String(a._id)));

    const porUsuario = new Map();
    for (const r of registros) {
        if (!mongoose.isValidObjectId(r.usuario)) throw errorHttp(400, 'Hay un usuario con ID inválido');
        if (!TIPOS_NOVEDAD.includes(r.tipoNovedad)) throw errorHttp(400, `Tipo de novedad inválido: ${r.tipoNovedad}`);
        if (idsNivel.size > 0 && !idsNivel.has(String(r.usuario))) {
            throw errorHttp(400, 'Hay un atleta que no pertenece a este nivel');
        }
        porUsuario.set(String(r.usuario), r);
    }
    const previas = await AsistenciaModel.find({ fecha, usuario: { $in: [...idsNivel, ...porUsuario.keys()] } }).lean();
    const previaDe = new Map(previas.map((a) => [String(a.usuario), a]));

    if (fecha === hoyISO()) {
        const avisados = new Set((await JustificacionModel.distinct('usuario', { fechaAusencia: fecha, estado: 'Aprobada' })).map(String));
        for (const id of idsNivel) {
            if (porUsuario.has(id) || previaDe.has(id)) continue;
            porUsuario.set(id, { usuario: id, tipoNovedad: avisados.has(id) ? 'Justificado' : 'Inasistencia' });
        }
    }

    const advertencias = [];
    // un atleta que cambio de nivel ya puede tener la asistencia de ese dia en el otro
    const enOtroNivel = [...porUsuario.keys()].filter((id) => previaDe.has(id) && String(previaDe.get(id).nivel) !== String(nivel));
    enOtroNivel.forEach((id) => porUsuario.delete(id));
    if (enOtroNivel.length > 0) advertencias.push(`${enOtroNivel.length} atleta(s) ya tenían la asistencia de ese día en otro nivel y no se modificaron.`);

    const horario = await buscarHorario(nivel, fecha);   // PENDIENTE
    const lista = [...porUsuario.values()];
    const porGuardar = lista.filter((r) => previaDe.get(String(r.usuario))?.tipoNovedad !== r.tipoNovedad);

    if (porGuardar.length > 0) {
        await AsistenciaModel.bulkWrite(porGuardar.map((r) => ({
            updateOne: {
                filter: { usuario: r.usuario, nivel, fecha },
                update: {
                    $set: {
                        tipoNovedad: r.tipoNovedad,
                        horario: horario?._id ?? null,
                        ...(previaDe.has(String(r.usuario)) && { modificadoPor: usuarioSesion._id }),
                    },
                    ...(!previaDe.has(String(r.usuario)) && { $setOnInsert: { registradoPor: usuarioSesion._id } }),
                },
                upsert: true,
            },
        })));
    }

    // La asistencia YA quedó guardada (bulkWrite). Si falla la sincronización de una justificación no se
    // responde con error (el frontend mostraría "no se pudo guardar" aunque sí se guardó): se informa como advertencia.
    const guardadas = await AsistenciaModel.find({ nivel, fecha, usuario: { $in: lista.map((r) => r.usuario) } });
    for (const a of guardadas) {
        const previa = previaDe.get(String(a.usuario));
        if (previa && previa.tipoNovedad !== a.tipoNovedad) await auditarCambio(usuarioSesion, a, previa.tipoNovedad);
        try {
            await sincronizarJustificacion(a, a.tipoNovedad, {
                motivo: porUsuario.get(String(a.usuario))?.motivo,
                revisorId: usuarioSesion._id,
            });
        } catch (error) {
            console.error('No se pudo sincronizar la justificación de', String(a._id), error);
            advertencias.push(`No se pudo actualizar la justificación de un atleta (${error.message})`);
        }
    }

    return { registros: await dbGetAsistencia({ nivel, fecha }), advertencias };
};

const dbCreateAsistencia = async (usuarioSesion, { usuario, nivel, fecha, tipoNovedad, motivo } = {}) => {
    if (!nivel) throw errorHttp(400, 'El nivel es obligatorio');
    if (!esFechaISO(fecha)) throw errorHttp(400, 'La fecha debe tener formato AAAA-MM-DD');
    if (fecha > hoyISO()) throw errorHttp(400, 'No se puede registrar asistencia de una fecha futura');
    await validarAccesoNivel(usuarioSesion, nivel);
    await validarNivelActivo(nivel);
    await validarSesion(nivel, fecha);

    const horario = await buscarHorario(nivel, fecha);
    const asistencia = await AsistenciaModel.create({ usuario, nivel, fecha, tipoNovedad, horario: horario?._id ?? null, registradoPor: usuarioSesion._id });
    await sincronizarJustificacion(asistencia, asistencia.tipoNovedad, { motivo, revisorId: usuarioSesion._id });
    return asistencia;
};

const dbUpdateAsistencia = async (usuarioSesion, id, { tipoNovedad, motivo } = {}) => {
    if (!TIPOS_NOVEDAD.includes(tipoNovedad)) {
        throw errorHttp(400, `El tipo de novedad debe ser: ${TIPOS_NOVEDAD.join(', ')}`);
    }
    const asistencia = await AsistenciaModel.findById(id);
    if (!asistencia) return null;

    await validarAccesoNivel(usuarioSesion, asistencia.nivel);

    const anterior = asistencia.tipoNovedad;
    asistencia.tipoNovedad = tipoNovedad;   // solo se permite cambiar la novedad
    if (anterior !== tipoNovedad) asistencia.modificadoPor = usuarioSesion._id;
    await asistencia.save();
    if (anterior !== tipoNovedad) await auditarCambio(usuarioSesion, asistencia, anterior);
    await sincronizarJustificacion(asistencia, tipoNovedad, { motivo, revisorId: usuarioSesion._id });
    return asistencia;
};

const dbDeleteAsistencia = async (usuarioSesion, id) => {
    const asistencia = await AsistenciaModel.findById(id);
    if (!asistencia) return null;

    await validarAccesoNivel(usuarioSesion, asistencia.nivel);

    await asistencia.deleteOne();
    await JustificacionModel.deleteMany({ asistencia: id });
    await RendimientoModel.deleteMany({ asistencia: id });
    return asistencia;
};

export {
    dbCreateAsistencia,
    dbGetAsistencia,
    dbGetPlanilla,
    dbGuardarAsistenciaDia,
    dbDeleteAsistencia,
    dbUpdateAsistencia,
    auditarCambio
}