import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StatusBadge from './StatusBadge.jsx';
import TypeBadge from './TypeBadge.jsx';
import Pagination from './Pagination.jsx';
import Layout from './Layout.jsx';

describe('StatusBadge', () => {
  it.each([
    ['pending', 'Queued'],
    ['processing', 'Processing'],
    ['completed', 'Ready'],
    ['failed', 'Failed'],
  ])('shows %s as %s', (status, label) => {
    render(<StatusBadge status={status} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('shows an unknown status as it is instead of crashing', () => {
    render(<StatusBadge status="archived" />);
    expect(screen.getByText('archived')).toBeInTheDocument();
  });
});

describe('TypeBadge', () => {
  it('names the two kinds of item', () => {
    const { rerender } = render(<TypeBadge type="note" />);
    expect(screen.getByText('Note')).toBeInTheDocument();
    rerender(<TypeBadge type="url" />);
    expect(screen.getByText('Web page')).toBeInTheDocument();
  });
});

describe('Pagination', () => {
  it('renders nothing when everything fits on one page', () => {
    const { container } = render(<Pagination total={10} limit={10} offset={0} onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('moves a page at a time and disables the ends', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<Pagination total={25} limit={10} offset={10} onChange={onChange} />);

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(onChange).toHaveBeenLastCalledWith(20);
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(onChange).toHaveBeenLastCalledWith(0);

    rerender(<Pagination total={25} limit={10} offset={20} onChange={onChange} />);
    expect(screen.getByText('Showing 21–25 of 25')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });
});

describe('Layout', () => {
  it('links to every screen', () => {
    render(<Layout active="dashboard">x</Layout>);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect([...nav.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Dashboard', '#/'],
      ['Add knowledge', '#/add'],
      ['Library', '#/library'],
      ['AI Assistant', '#/assistant'],
    ]);
  });

  it('marks the current section, and counts an item page as the library', () => {
    const { rerender } = render(<Layout active="add">x</Layout>);
    expect(screen.getByRole('link', { name: 'Add knowledge' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Library' })).not.toHaveAttribute('aria-current');

    rerender(<Layout active="item">x</Layout>);
    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('aria-current', 'page');
  });
});
