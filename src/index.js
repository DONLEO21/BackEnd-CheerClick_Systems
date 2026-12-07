// const express = require('express'); //CommonJS
import express from 'express';//EsModule
import cors from 'cors';

import usuariosRoute from './routes/usuarios.routes.js'; //EsModule_
import contactoEmergenciaRoute from './routes/contactoEmergencia.routes.js'
import perfilUsuarioRoute from './routes/perfilUsuario.routes.js'
import authRoute from './routes/auth.routes.js'
import notificacionesRoute from './routes/notificaciones.routes.js'
import path from 'node:path';

// catalogos que necesitan el registro y las cuentas
import nivelesRoute from './routes/niveles.routes.js'
import plantilla_horariosRoute from './routes/plantilla_horarios.routes.js'
import horariosRoute from './routes/horarios.routes.js';
import PlanAsociadoRouter from './routes/planAsociado.routes.js';
import MetodoPagoRouter from './routes/metodosPago.routes.js';

//Modulo Rendimiento
import rendimientoRoute from './routes/rendimiento.routes.js';
import asistenciaRoute from './routes/asistencia.routes.js';
import justificacionRoute from './routes/justificacion.routes.js';
import habilidadRoute from './routes/habilidades.routes.js';
import tipoHabilidadRoute from './routes/tipoHabilidad.routes.js';


import conexion from './config/mongo.config.js' //Conexion a la base de datos
import { migrarIndicesAsistencia, asegurarMetodosPago } from './helpers/migraciones.helpers.js';
import { asegurarCarpetasDeArchivos } from './helpers/archivo.helpers.js';

//Iniciar servidor
const port= process.env.PORT || 3001;

const app = express();     //Instancia de express

// conexion a la bd y preparacion de carpetas, indices y metodos de pago
conexion().then(async () => {
    await asegurarCarpetasDeArchivos().catch((error) => console.error('[archivos] no se pudieron crear las carpetas de uploads', error));
    await migrarIndicesAsistencia().catch((error) => console.error('[migración] no se pudieron actualizar los índices de asistencia', error));
    await asegurarMetodosPago().catch((error) => console.error('[migración] no se pudieron preparar los métodos de pago', error));
});

// CORS: solo si se define CORS_ORIGIN (lista separada por comas, p. ej. https://app.midominio.com).
// En desarrollo no hace falta: el frontend usa el proxy de Vite (mismo origen).
const origenesPermitidos = (process.env.CORS_ORIGIN ?? '').split(',').map((o) => o.trim()).filter(Boolean);
if (origenesPermitidos.length > 0) {
    app.use(cors({ origin: origenesPermitidos, allowedHeaders: ['Content-Type', 'X-Token', 'X-Vista'], exposedHeaders: ['Content-Disposition'] }));
}

//Habilita a la aplicacion para intepretar JSON
// limite mas alto porque las imagenes llegan en base64
app.use(express.json({ limit: '8mb' }));

// Solo las fotos son públicas. Los certificados no se envian aqui
app.use('/uploads/fotos', express.static(path.resolve('uploads/fotos')));

//Definiendo el primer endpoint (Ruta de entrada)
app.get('/health', (req, res) => {
    res.status(200).json({msg : 'Servidor de CheerClick esta funcionando!'})

});

//Enlazar todas las rutas de la aplicacion
app.use( '/api/usuarios' , usuariosRoute );
app.use( '/api/contactoemergencia' , contactoEmergenciaRoute);
app.use( '/api/perfilusuario' , perfilUsuarioRoute) ;
app.use( '/api/auth' , authRoute)
app.use( '/api/notificaciones' , notificacionesRoute)

// catalogos
app.use( '/api/niveles', nivelesRoute );
app.use( '/api/plantilla_horario', plantilla_horariosRoute);
app.use( '/api/horarios', horariosRoute);
app.use( '/api/plan-asociado', PlanAsociadoRouter);
app.use( '/api/metodo-pago', MetodoPagoRouter);

//Modulo Rendimiento
app.use( '/api/rendimiento' , rendimientoRoute );
app.use( '/api/asistencia' , asistenciaRoute );
app.use( '/api/justificacion' , justificacionRoute );
app.use( '/api/habilidad', habilidadRoute);
app.use( '/api/tipo-habilidad', tipoHabilidadRoute);

// Errores del propio express / body-parser (JSON inválido, cuerpo demasiado grande): siempre JSON con mensaje claro
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.too.large' || err?.status === 413) {
        return res.status(413).json({ success: false, msg: 'El archivo o los datos enviados son demasiado grandes (máximo 5 MB por archivo)' });
    }
    if (err?.type === 'entity.parse.failed') {
        return res.status(400).json({ success: false, msg: 'El cuerpo de la petición no es un JSON válido' });
    }
    console.error(err);
    return res.status(err?.status || 500).json({ success: false, msg: err?.message || 'Error interno del servidor' });
});

app.listen(port, () => {
    console.log(`Servidor corriendo en http://localhost:${port}`);
});
