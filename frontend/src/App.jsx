import { useEffect, useState } from 'react';
import { getHealth } from './services/api';

function App() {
  const [backend, setBackend] = useState('checking');

  useEffect(() => {
    getHealth()
      .then(() => setBackend('connected'))
      .catch(() => setBackend('unreachable'));
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="bg-white rounded-xl shadow p-8 max-w-md w-full text-center">
        <h1 className="text-2xl font-semibold text-slate-900">KnowledgeAI</h1>
        <p className="mt-2 text-slate-600">Your personal AI knowledge inbox.</p>
        <p className="mt-6 text-sm">
          Backend: <span className="font-medium">{backend}</span>
        </p>
      </div>
    </div>
  );
}

export default App;
