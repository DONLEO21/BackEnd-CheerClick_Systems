// Asigna el código (AT / EN / AD + número) a las cuentas APROBADAS que no lo tienen.
//   npm run migrar:codigos-usuarios                 solo muestra lo que haría
//   npm run migrar:codigos-usuarios -- --aplicar    lo guarda en la base
//
// Continúa la numeración desde el contador: nunca cambia un código existente ni reutiliza uno anterior.
import mongoose from "mongoose";
import usuarioModel from "../src/models/usuarios.model.js";
import contadorModel from "../src/models/contador.model.js";
import { PREFIJOS } from "../src/services/usuarios.services.js";
import { formatearCodigo, reservarCodigos } from "../src/helpers/consecutivo.helpers.js";

const aplicar = process.argv.includes("--aplicar");
const SIN_CODIGO = { codigo: { $in: [null, ""] } };

await mongoose.connect(process.env.URI_MONGO || "mongodb://localhost:27017/db-CheerClick");

let total = 0;
for (const [rol, prefijo] of Object.entries(PREFIJOS)) {
  const pendientes = await usuarioModel.find({ rol, estadoSolicitud: "Aprobada", ...SIN_CODIGO }).select("nombre apellido").sort({ createdAt: 1, _id: 1 }).lean();
  if (pendientes.length === 0) continue;
  total += pendientes.length;

  const actual = (await contadorModel.findById(prefijo).lean())?.seq ?? 0;
  const codigos = aplicar ? await reservarCodigos(prefijo, pendientes.length) : pendientes.map((_, i) => formatearCodigo(prefijo, actual + 1 + i));
  for (const [i, u] of pendientes.entries()) {
    if (aplicar) await usuarioModel.updateOne({ _id: u._id, ...SIN_CODIGO }, { $set: { codigo: codigos[i] } });
    console.log(`${codigos[i]}  ${u.nombre} ${u.apellido}`);
  }
}

if (total === 0) console.log("Todas las cuentas aprobadas ya tienen código.");
else console.log(aplicar ? `\n✔ ${total} códigos asignados.` : `\nSimulación: no se guardó nada. Para asignar estos ${total} códigos agrega  -- --aplicar`);
await mongoose.disconnect();
