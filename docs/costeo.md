# Costeo real NexxusTech (conversión de `Costeo_real_NexxusTech-1.xlsx`)

Conversión fiel del Excel a Markdown. El archivo no traía valores calculados guardados (solo fórmulas), así que los resultados de abajo se recalcularon con esas mismas fórmulas. Los comentarios sobre si cada costo corresponde al stack real están en `docs/plan.md`, sección "Unit economics".

## Supuestos (hoja "Supuestos")

| Variable | Valor | Unidad | Origen / comentario |
|---|---|---|---|
| Clientes activos facturados por mes | 75 | clientes/mes | Del lote de 75 del archivo original; confirmar que sean clientes y no unidades. |
| Transacciones por cliente al mes | 1 | transacciones | Para repartir la comisión de pasarela. |
| Costo API IA mensual | 300 | MXN/mes | 5,000,000 tokens × $60 por millón, según el archivo. |
| Tokens estimados por cliente | 66,667 | tokens/cliente | 5 M / 75 clientes. |
| Costo por transacción | 8.50 | MXN/transacción | Original: 50 transacciones × $8.50 = $425. |
| Horas paquete corto | 3 | horas | Definición comercial. |
| Horas paquete largo | 6 | horas | Definición comercial. |
| Tarifa docente por hora | 87.50 | MXN/hora | $700 por jornada de 8 h; validar si es costo real de impartición. |
| Meses de amortización del desarrollo | 24 | meses | |
| Costo de desarrollo inicial | 7,900 | MXN | $7,500 mano de obra + $400 renders 3D. |
| Valor del equipo a amortizar | 18,000 | MXN | Implícito: $500/mes × 36 meses. |
| Valor residual del equipo | 0 | MXN | |
| Vida útil del equipo | 36 | meses | |
| Margen bruto objetivo | 20 % | sobre precio | |
| Recargo sobre costo de referencia | 20 % | sobre costo | Para comparar con el original. |

## Costos mensuales (hoja "Costos mensuales")

| Concepto | Clasificación | MXN/mes | Notas |
|---|---|---|---|
| Servidor VPS | Fijo | 450.00 | Archivo original |
| Hosting y SSL | Fijo | 350.00 | Archivo original |
| Dominio web | Fijo | 30.00 | $360 / 12 meses |
| Base de datos PostgreSQL | Fijo | 300.00 | Archivo original |
| Almacenamiento nube/CDN | Fijo | 250.00 | Archivo original |
| Motor de simulación / APIs matemáticas | Fijo | 500.00 | Archivo original |
| Licencia de ecuaciones/gráficas | Fijo | 50.00 | $600 / 12 meses |
| Supabase / autenticación | Fijo | 500.00 | Archivo original |
| Electricidad | Fijo | 80.00 | 32 kWh × $2.50 |
| Internet empresarial | Fijo | 650.00 | Archivo original |
| Agua y sanitarios | Fijo | 57.60 | 320 L × $180/1,000 L |
| Software de diseño/colaboración | Fijo | 420.00 | Archivo original |
| Papelería y consumibles | Fijo | 150.00 | Revisar si aplica a operación web |
| Amortización del equipo | Fijo | 500.00 | $18,000 / 36 |
| Amortización del desarrollo | Fijo | 329.17 | $7,900 / 24 |
| API IA (tutor socrático) | Variable | 300.00 | Según tokens del archivo |
| Comisiones de pasarela | Variable | 637.50 | 75 × 1 × $8.50 |
| Renders/modelado 3D inicial | No recurrente | (400) | Ya incluido en los $7,900 de desarrollo |
| **Total fijo mensual** | | **4,616.77** | |
| **Total variable mensual** | | **937.50** | |
| **Costo recurrente mensual total** | | **5,554.27** | |
| Costo fijo por cliente | | 61.56 | ÷ 75 |
| Costo variable por cliente | | 12.50 | ÷ 75 |

## Paquetes de asesoría (hoja "Paquetes 3 y 6 h")

| Concepto | 3 horas | 6 horas |
|---|---|---|
| Costo fijo asignado por cliente | 61.56 | 61.56 |
| Costo variable IA por cliente | 4.00 | 4.00 |
| Comisión de cobro por cliente | 8.50 | 8.50 |
| Costo de asesoría docente | 262.50 | 525.00 |
| **Costo total por paquete** | **336.56** | **599.06** |
| Precio con margen bruto del 20 % | 420.70 | 748.82 |
| Precio con recargo del 20 % sobre costo | 403.87 | 718.87 |

Nota del Excel: modelo provisional; supone que los 75 clientes compran un paquete al mes, con una transacción cada uno y docente a $87.50/h.

## Amortización del equipo

Costo $18,000, residual $0, vida útil 36 meses → **$500/mes**, $6,000/año (línea recta). El original traía $500/mes sin sustento; es supuesto, no dato verificado.

## Resumen del Excel

| Indicador | Resultado |
|---|---|
| Clientes activos al mes | 75 |
| Costos fijos mensuales | $4,616.77 |
| Costos variables mensuales | $937.50 |
| Costo operativo mensual | $5,554.27 |
| Fijo por cliente | $61.56 |
| Variable por cliente | $12.50 |
| Paquete 3 h: costo / precio sugerido | $336.56 / $420.70 |
| Paquete 6 h: costo / precio sugerido | $599.06 / $748.82 |

## Hallazgos de la revisión que ya traía el Excel (hoja "Auditoría original")

1. La fórmula original de materia prima omitía API IA, Supabase y comisiones. Se separaron en fijos y variables.
2. El lote de 75 no define si son clientes, usuarios o servicios. Se conserva como 75 clientes/mes, editable.
3. Se mezclaban costos mensuales, por transacción, por tokens y de desarrollo. Se separaron.
4. La mano de obra de desarrollo es costo del producto, no de cada asesoría. Se capitalizó en $7,500 a 24 meses.
5. Renders 3D de $400 sin periodicidad. Se trataron como inversión inicial.
6. Depreciación de $500/mes sin sustento. Se modeló como $18,000 / 36 meses.
7. El docente a $700 por 8 h parece creación de contenido, no asesoría en vivo.
8. El 20 % original era recargo, no margen. Se muestran ambos.
9. Faltan marketing, soporte, administración, contabilidad, impuestos, devoluciones y mantenimiento/ciberseguridad.
10. Agua y papelería pueden no corresponder a un servicio web remoto.
