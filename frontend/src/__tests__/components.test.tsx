import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { StatusBadge, Switch, EmptyState, Progress } from '@/components/ui';
import { SecurityFlags } from '@/components/trace';

describe('UI components', () => {
  it('StatusBadge shows human labels', () => {
    render(<StatusBadge status="waiting_approval" />);
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
  });
  it('Switch is accessible and toggles', () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} label="Enable tool" />);
    const sw = screen.getByRole('switch', { name: 'Enable tool' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
  it('EmptyState renders title and action', () => {
    render(<EmptyState title="No agents yet" action={<button>Create</button>} />);
    expect(screen.getByText('No agents yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument();
  });
  it('SecurityFlags maps flags to readable labels', () => {
    render(<SecurityFlags flags={['unauthorized_tool_blocked', 'input_override_instructions']} />);
    expect(screen.getByText('Unauthorized tool blocked')).toBeInTheDocument();
    expect(screen.getByText('Prompt injection in input')).toBeInTheDocument();
  });
  it('Progress caps at 100%', () => {
    const { container } = render(<Progress value={140} />);
    expect((container.querySelector('[style]') as HTMLElement).style.width).toBe('100%');
  });
});
