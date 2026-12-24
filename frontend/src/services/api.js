import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001',
  timeout: 15000,
});

// Every backend response is { data, meta? }. These helpers return what the screens need.

export const getHealth = () => api.get('/health').then((res) => res.data.data);
export const getAiHealth = () => api.get('/health/ai').then((res) => res.data.data);
export const getStats = () => api.get('/stats').then((res) => res.data.data);

// Returns { data: items[], meta: { total, limit, offset } }.
export const listItems = (params) => api.get('/items', { params }).then((res) => res.data);
export const getItem = (id) => api.get(`/items/${id}`).then((res) => res.data.data);
export const deleteItem = (id) => api.delete(`/items/${id}`).then(() => undefined);
export const retryItem = (id) => api.post(`/items/${id}/retry`).then((res) => res.data.data);

// Saving returns 202 Accepted: the item exists but is still being processed.
export const saveNote = ({ title, content }) =>
  api.post('/ingest', { type: 'note', ...(title ? { title } : {}), content }).then((res) => res.data.data);

// Fetching a page can take up to 15 seconds on the server, so allow more time here.
export const saveUrl = ({ url, title }) =>
  api
    .post('/ingest', { type: 'url', url, ...(title ? { title } : {}) }, { timeout: 30000 })
    .then((res) => res.data.data);

// Answering runs the local chat model on the CPU, which can take a minute or more, so this
// call waits much longer than the others. `signal` lets the screen cancel a question.
// Returns { data: { answer, answered, sources[] }, meta: { question, model, minScore } }.
export const askQuestion = (question, { signal } = {}) =>
  api.post('/query', { question }, { timeout: 300000, signal }).then((res) => res.data);

export default api;
