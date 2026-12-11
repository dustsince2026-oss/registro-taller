// Función serverless de Vercel para /api/*.
// Reutiliza el manejador de server.js. Vercel conserva la URL original
// en req.url cuando la reescritura apunta a una función en api/.
const handleRequest = require('../server.js');

module.exports = (req, res) => handleRequest(req, res);
