const vercelHandler = require('../src/server');

function restoreRequestUrl(requestUrl) {
  const url = new URL(requestUrl, 'http://localhost');
  const apiPath = url.searchParams.get('__apiPath');
  if (apiPath === null) return requestUrl;

  url.searchParams.delete('__apiPath');
  const query = url.searchParams.toString();
  return `/api/${apiPath}${query ? `?${query}` : ''}`;
}

function apiHandler(request, response) {
  request.url = restoreRequestUrl(request.url);
  return vercelHandler(request, response);
}

module.exports = Object.assign(apiHandler, { restoreRequestUrl });
