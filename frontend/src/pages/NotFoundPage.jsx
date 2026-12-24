import { paths } from '../utils/routes.js';
import EmptyState from '../components/EmptyState.jsx';
import LinkButton from '../components/LinkButton.jsx';

export default function NotFoundPage() {
  return (
    <EmptyState title="Page not found" action={<LinkButton href={paths.dashboard}>Go to the dashboard</LinkButton>}>
      That address does not lead anywhere.
    </EmptyState>
  );
}
