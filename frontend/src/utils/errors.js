// Turns whatever went wrong with a request into { message, code, status, details }
// that the screens can show. Uses the backend's own message when it sent one.
export function describeError(err) {
  const apiError = err?.response?.data?.error;
  if (apiError?.message) {
    return {
      message: apiError.message,
      code: apiError.code ?? null,
      status: err.response.status,
      details: apiError.details ?? null,
    };
  }

  if (err?.code === 'ECONNABORTED' || err?.code === 'ETIMEDOUT') {
    return { message: 'The request took too long. Please try again.', code: 'TIMEOUT', status: null, details: null };
  }

  if (err?.request || err?.code === 'ERR_NETWORK') {
    return {
      message: 'Cannot reach the backend. Check that it is running (npm run dev in the backend folder).',
      code: 'NETWORK',
      status: null,
      details: null,
    };
  }

  return { message: 'Something went wrong. Please try again.', code: null, status: err?.response?.status ?? null, details: null };
}
