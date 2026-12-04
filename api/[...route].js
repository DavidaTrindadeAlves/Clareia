const { createServer, createTursoDatabase } = require('../src/server');

let serverPromise;

function getServer() {
  if (!serverPromise) {
    serverPromise = createTursoDatabase()
      .then((db) => createServer({
        db,
        requireAdminToken: true,
        serverless: true,
        aiEnabled: false,
      }))
      .catch((error) => {
        serverPromise = undefined;
        throw error;
      });
  }
  return serverPromise;
}

module.exports = async function handler(request, response) {
  try {
    const server = await getServer();
    await new Promise((resolve) => {
      response.once('finish', resolve);
      response.once('close', resolve);
      server.emit('request', request, response);
    });
  } catch (error) {
    console.error(error);
    if (!response.headersSent && !response.destroyed) {
      response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify({ error: 'Não foi possível iniciar a API. Confira as variáveis de ambiente da Vercel.' }));
    }
  }
};
