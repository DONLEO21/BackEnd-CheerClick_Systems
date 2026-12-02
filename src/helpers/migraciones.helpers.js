import metodoPagoModel from "../models/metodoPago.model.js";

/**
 * Métodos de pago (idempotente): garantiza que exista "Efectivo" (sin comprobante ni QR) y que todos los métodos
 * tengan `requiereComprobante` (digitales = true). El pedido y la mensualidad en efectivo dependen de este registro.
 */
export const asegurarMetodosPago = async () => {
    const reEfectivo = /^\s*efectivo\s*$/i;
    let creado = false;
    if (!(await metodoPagoModel.findOne({ nombre: reEfectivo }).lean())) {
        await metodoPagoModel.create({ nombre: 'Efectivo', requiereComprobante: false });
        creado = true;
    }
    await metodoPagoModel.updateMany({ nombre: reEfectivo }, { requiereComprobante: false, qr: '' });
    await metodoPagoModel.updateMany({ nombre: { $not: reEfectivo }, requiereComprobante: { $exists: false } }, { requiereComprobante: true });
    return { efectivoCreado: creado };
};
