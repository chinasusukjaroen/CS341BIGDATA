export class ApiError extends Error {
  constructor(statusCode, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof ApiError) {
    return res.status(error.statusCode).json({
      status: 'error',
      message: error.message,
      ...error.details,
    });
  }

  if (error.status >= 400 && error.status < 500) {
    const messages = {
      400: 'Invalid request.',
      413: 'Request body is too large.',
      415: 'Unsupported request format.',
    };
    return res.status(error.status).json({
      status: 'error',
      message: messages[error.status] ?? 'Request rejected.',
    });
  }

  return res.status(500).json({ status: 'error', message: 'Internal server error.' });
}
