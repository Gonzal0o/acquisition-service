const DAY_MS = 24 * 60 * 60 * 1000;

// Calcula el rango de fechas que hay que pedir a KUNNA.
// Si son las 23:00 o más tarde, predecimos mañana; si no, predecimos hoy.
// Pedimos los tres días anteriores a la fecha objetivo.
function getTimeRange(now = new Date()) {
  // Fecha objetivo a las 00:00 (UTC)
  let predictionDate = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  ));

  if (now.getHours() >= 23) {
    predictionDate = new Date(predictionDate.getTime() + DAY_MS);
  }

  // Final (exclusivo): la propia fecha objetivo. Incluye hasta el día anterior.
  const end = new Date(predictionDate.getTime());

  // Inicio: tres días antes del final
  const start = new Date(end.getTime() - 3 * DAY_MS);

  return { start, end, predictionDate };
}

// Crea un error con un código para que el controlador elija el estado HTTP
function kunnaError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// TODO 1: Llamar a la API de agregación de KUNNA
async function fetchKunna(timeStart, timeEnd) {
  const headers = {
    "Content-Type": "application/json",
    "x-token-open-api": process.env.TOKEN
  };

  const body = {
    time_range: {
      start: timeStart.toISOString(),
      end: timeEnd.toISOString()
    },
    aggregation: {
      operations: "sum",
      interval_minutes: 1440,
      group_by: "device_id"
    },
    filters: [
      { field: "device_id", values: [process.env.KUNNA_ALIAS] },
      { field: "magnitude", values: ["electricityfacility"] }
    ],
    export_format: "json"
  };

  // Tiempo máximo de espera a KUNNA (por defecto, 10 segundos)
  const timeoutMs = Number(process.env.KUNNA_TIMEOUT_MS) || 10000;

  let response;
  try {
    response = await fetch(process.env.KUNNA_URL, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    // KUNNA no ha respondido a tiempo -> 504
    if (err.name === "TimeoutError") {
      throw kunnaError("KUNNA no responde a tiempo", "KUNNA_TIMEOUT");
    }
    // No se ha podido conectar con KUNNA (red, certificado...) -> 502
    throw kunnaError(`No se puede conectar con KUNNA: ${err.message}`, "KUNNA_BAD_GATEWAY");
  }

  // KUNNA ha respondido con un código de error -> 502
  if (!response.ok) {
    throw kunnaError(`KUNNA_BAD_STATUS:${response.status}`, "KUNNA_BAD_GATEWAY");
  }

  return response.json();
}

// TODO 2: Procesar los datos recibidos
function processMeasurements(data) {
  // Extraer los registros de la respuesta
  const records = data && data.data && data.data.records;
  if (!Array.isArray(records)) {
    throw kunnaError("KUNNA_INVALID_RESULT", "KUNNA_BAD_GATEWAY");
  }

  // Transformar los registros: solo fecha y consumo
  const measurements = [];
  for (const record of records) {
    measurements.push({
      timestamp: new Date(record.timestamp),
      consumption: Number(record.value)
    });
  }

  // Ordenar cronológicamente, del más reciente al más antiguo
  measurements.sort((a, b) => b.timestamp - a.timestamp);

  // Validar que tenemos los tres días necesarios
  if (measurements.length < 3) {
    throw kunnaError(`KUNNA_NOT_ENOUGH_DATA:${measurements.length}`, "KUNNA_BAD_GATEWAY");
  }

  // Devolver las tres medidas más recientes
  return measurements.slice(0, 3);
}

// TODO 3: Construir el vector de siete features
function buildFeatures(measurements, predictionDate) {
  const consumo_t = measurements[0].consumption;
  const consumo_t_1 = measurements[1].consumption;
  const consumo_t_2 = measurements[2].consumption;

  // Datos de la fecha objetivo, con la numeración de Python/Pandas
  const hora = predictionDate.getUTCHours();               // 0-23
  const dia_semana = (predictionDate.getUTCDay() + 6) % 7; // JS: domingo=0 -> Pandas: lunes=0
  const mes = predictionDate.getUTCMonth() + 1;            // JS: 0-11 -> 1-12
  const dia_mes = predictionDate.getUTCDate();             // 1-31

  return [consumo_t, consumo_t_1, consumo_t_2, hora, dia_semana, mes, dia_mes];
}

// Adquiere y prepara una muestra completa
async function acquireSample() {
  const timeRange = getTimeRange();
  console.log("Rango pedido a KUNNA:", timeRange);

  // TODO 1: Obtener los datos desde KUNNA
  const data = await fetchKunna(timeRange.start, timeRange.end);

  // TODO 2: Procesar los datos recibidos
  const measurements = processMeasurements(data);
  console.log("Medidas procesadas:", measurements);

  // TODO 3: Construir el vector de siete features
  const features = buildFeatures(measurements, timeRange.predictionDate);
  console.log("Features:", features);

  // TODO 4: Devolver la muestra completa
  return {
    source: "KUNNA",
    deviceId: process.env.KUNNA_ALIAS,
    magnitude: "electricityfacility",
    metric: "kWh",
    timeStart: timeRange.start,
    timeEnd: timeRange.end,
    predictionDate: timeRange.predictionDate,
    measurements: measurements,
    features: features,
    featureCount: features.length
  };
}

module.exports = {
  getTimeRange,
  processMeasurements,
  buildFeatures,
  acquireSample
};
