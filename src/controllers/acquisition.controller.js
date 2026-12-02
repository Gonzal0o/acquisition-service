const kunnaService = require(
    '../services/kunna.service'
);

const sampleService = require(
    '../services/sample.service'
);

function health(req, res) {

    res.status(200).json({
        status: 'ok',
        service: 'acquisition-service'
    });
}

async function createSample(req, res) {

    try {

        // Adquirir y preparar la muestra
        const sampleData = await kunnaService.acquireSample();

        // Almacenar la muestra
        const sample = await sampleService.saveSample(sampleData);

        // Construir la respuesta según el contrato
        res.status(201).json({
            dataId: sample._id,
            features: sample.features,
            featureCount: sample.featureCount,
            createdAt: sample.createdAt
        });

    } catch (error) {

        if (error.code === 'NOT_IMPLEMENTED') {
            return res.status(501).json({
                message: error.message
            });
        }

        console.error(error);

        // 504: la API externa (KUNNA) no responde a tiempo
        if (error.code === 'KUNNA_TIMEOUT') {
            return res.status(504).json({
                message: error.message
            });
        }

        // 502: error en la API externa (respuesta inválida o sin conexión)
        if (error.code === 'KUNNA_BAD_GATEWAY') {
            return res.status(502).json({
                message: error.message
            });
        }

        res.status(500).json({
            message: 'Internal server error'
        });
    }
}

module.exports = {
    health,
    createSample
};