import { useHashRoute } from './hooks/useHashRoute.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Layout from './components/Layout.jsx';
import AssistantPage from './pages/AssistantPage.jsx';
import AddKnowledgePage from './pages/AddKnowledgePage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import ItemDetailPage from './pages/ItemDetailPage.jsx';
import LibraryPage from './pages/LibraryPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

function Screen({ route }) {
  switch (route.name) {
    case 'dashboard':
      return <DashboardPage />;
    case 'add':
      return <AddKnowledgePage />;
    case 'library':
      return <LibraryPage />;
    case 'assistant':
      return <AssistantPage />;
    case 'item':
      return <ItemDetailPage id={route.id} />;
    default:
      return <NotFoundPage />;
  }
}

export default function App() {
  const route = useHashRoute();

  return (
    <Layout active={route.name}>
      {/* The key resets a crashed screen as soon as you navigate somewhere else. */}
      <ErrorBoundary key={`${route.name}:${route.id ?? ''}`}>
        <Screen route={route} />
      </ErrorBoundary>
    </Layout>
  );
}
