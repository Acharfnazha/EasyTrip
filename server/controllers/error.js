export function apiNotFound(req, res) {
  res.status(404).json({ error: "This API route does not exist." });
}

export function pageNotFound(req, res) {
  res.status(404).send('<h1>Page not found</h1><p><a href="/">Back to EasyTrip</a></p>');
}

export function handleError(error, req, res, next) {
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: "The request could not be read." });
  }
  console.error(error);
  res.status(500).json({ error: "Something went wrong on the server. Please try again." });
}
