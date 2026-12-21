import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001',
  timeout: 15000,
});

export const getHealth = () => api.get('/health').then((res) => res.data);

export default api;
