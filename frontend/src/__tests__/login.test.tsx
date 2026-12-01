import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const login = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ login, me: null }) }));

import LoginPage from '@/app/login/page';

describe('Login page', () => {
  it('validates input before calling the API', async () => {
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });
  it('fills demo credentials and submits', async () => {
    login.mockResolvedValueOnce(undefined);
    render(<LoginPage />);
    fireEvent.click(screen.getByText('operator@acme.test'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(login).toHaveBeenCalledWith('operator@acme.test', 'Password123!'));
  });
  it('shows API errors to the user', async () => {
    login.mockRejectedValueOnce(new Error('Invalid email or password'));
    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'x@y.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
  });
});
